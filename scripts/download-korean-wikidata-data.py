#!/usr/bin/env python3
"""Capture current native Wikidata claims for an existing, hash-bound QID cohort."""
import argparse
import csv
from contextlib import contextmanager
from datetime import datetime, timezone
import email.utils
import gzip
import hashlib
import http.client
import io
import json
import os
from pathlib import Path
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

VERSION = "korean-wikidata-native-download.v1"
API = "https://www.wikidata.org/w/api.php"
QID = re.compile(r"Q[1-9][0-9]*\Z")
PROP = re.compile(r"P[1-9][0-9]*\Z")
PRIVATE_ROOT = Path(__file__).resolve().parent.parent / ".runtime/korean-catalog/wikidata-native-downloads"
SCOPE = {"action": "wbgetentities", "props": "info|labels|aliases|claims",
         "languages": "ko|en", "redirects": "yes", "format": "json", "formatversion": "2", "maxlag": "5"}
POLICY = {"batchSize": 50, "minimumRequestGapSeconds": 6.1, "timeoutSeconds": 45,
          "maximumAttemptsPerBatchPerRun": 4, "maximumWireBytes": 32 * 1024 * 1024,
          "maximumDecodedBytes": 128 * 1024 * 1024, "maximumRetryWaitSeconds": 3600}
HEADER_NAMES = ("Date", "Content-Type", "Content-Encoding", "Content-Length", "Retry-After",
                "X-Database-Lag", "X-Request-Id", "ETag", "Last-Modified", "X-Squid-Error")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def utc(epoch=None):
    return datetime.fromtimestamp(time.time() if epoch is None else epoch, timezone.utc).isoformat()


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2, allow_nan=False) + "\n").encode("utf-8")


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON object key")
        result[key] = value
    return result


def loads(data):
    return json.loads(data, object_pairs_hook=unique_object,
                      parse_constant=lambda _: (_ for _ in ()).throw(ValueError("Non-finite JSON number")))


def write(path, data):
    # Same-directory hard-link publication is atomic and refuses an existing destination.
    temporary = path.with_name(path.name + ".tmp-" + uuid.uuid4().hex)
    try:
        with temporary.open("xb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.link(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def write_json(path, value):
    write(path, json_bytes(value))


def file_record(path, root):
    data = path.read_bytes()
    return {"path": path.relative_to(root).as_posix(), "bytes": len(data), "sha256": sha(data)}


def checked_file(root, record):
    path = (root / record["path"]).resolve()
    if not path.is_relative_to(root.resolve()) or path.is_symlink():
        raise ValueError("Artifact reference escapes its private snapshot")
    data = path.read_bytes()
    if len(data) != record["bytes"] or sha(data) != record["sha256"]:
        raise ValueError("Artifact checksum mismatch: " + record["path"])
    return data


def source_input(manifest_path, expected_manifest_sha):
    manifest_path = Path(manifest_path).resolve()
    data = manifest_path.read_bytes()
    if sha(data) != expected_manifest_sha:
        raise ValueError("Source manifest SHA-256 differs from the explicitly supplied binding")
    manifest = loads(data)
    if manifest.get("sourceKey") != "kr-wikidata" or manifest.get("status") != "complete-query-scoped-artifact":
        raise ValueError("Source is not a complete kr-wikidata candidate artifact")
    record = manifest["files"]["basic-facts.csv"]
    csv_path = manifest_path.parent / "basic-facts.csv"
    csv_bytes = csv_path.read_bytes()
    if sha(csv_bytes) != record["sha256"] or len(csv_bytes) != record["bytes"]:
        raise ValueError("Source candidate CSV differs from its original manifest")
    reader = csv.DictReader(io.StringIO(csv_bytes.decode("utf-8-sig"), newline=""))
    if not reader.fieldnames or len(set(reader.fieldnames)) != len(reader.fieldnames) or "ENTITY_ID" not in reader.fieldnames:
        raise ValueError("Source CSV has no unambiguous ENTITY_ID column")
    qids, rows = set(), 0
    for row in reader:
        qid = row.get("ENTITY_ID")
        if not isinstance(qid, str) or not QID.fullmatch(qid) or None in row or None in row.values():
            raise ValueError("Malformed source CSV row or entity ID")
        rows += 1
        qids.add(qid)
    counts = manifest["counts"]
    if rows != counts["candidateRows"] or len(qids) != counts["candidateQIDs"] or not qids:
        raise ValueError("Source manifest candidate counts do not match the CSV")
    return {"manifestPath": str(manifest_path), "manifestSha256": sha(data),
            "csvPath": str(csv_path), "csvSha256": sha(csv_bytes), "csvBytes": len(csv_bytes),
            "rows": rows, "qids": sorted(qids, key=lambda q: int(q[1:]))}


def output_path(path, private_root):
    path = Path(path)
    if not path.is_absolute():
        raise ValueError("Output must be an absolute private snapshot directory")
    resolved, root = path.resolve(), Path(private_root).resolve()
    if resolved == root or not resolved.is_relative_to(root):
        raise ValueError("Snapshots must stay under .runtime/korean-catalog/wikidata-native-downloads/")
    return resolved


@contextmanager
def exclusive_capture(root):
    lock = root / ".capture.lock"
    try:
        with lock.open("xb") as stream:
            stream.write(b"0")
    except FileExistsError:
        pass
    with lock.open("r+b") as stream:
        if os.name == "nt":
            import msvcrt
            stream.seek(0)
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            yield
        finally:
            stream.seek(0)
            if os.name == "nt":
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)


def snaks(value):
    if value == []:
        return {}
    if not isinstance(value, dict):
        raise ValueError("Native snak collection is not an object")
    for prop, items in value.items():
        if not PROP.fullmatch(prop) or not isinstance(items, list):
            raise ValueError("Malformed native snak collection")
        for snak in items:
            validate_snak(snak, prop)
    return value


def validate_snak(snak, prop):
    if not isinstance(snak, dict) or snak.get("property") != prop or snak.get("snaktype") not in ("value", "somevalue", "novalue"):
        raise ValueError("Malformed native snak identity")
    if snak["snaktype"] == "value" and not isinstance(snak.get("datavalue"), dict):
        raise ValueError("Native value snak has no datavalue")


def validate_entities(body, requested):
    if not isinstance(body, dict) or body.get("success") != 1 or body.get("error"):
        raise ValueError("Response is not a successful native entity result")
    if body.get("warnings"):
        raise ValueError("API warnings require review; response retained")
    entities = body.get("entities")
    if not isinstance(entities, dict):
        raise ValueError("Native entities must be a JSON object")
    redirects = body.get("redirects", [])
    if not isinstance(redirects, list):
        raise ValueError("Native redirect mapping is not a list")
    mapping = {}
    for entry in redirects:
        if not isinstance(entry, dict) or not QID.fullmatch(entry.get("from", "")) or not QID.fullmatch(entry.get("to", "")):
            raise ValueError("Malformed native redirect")
        if entry["from"] in mapping:
            raise ValueError("Duplicate native redirect source")
        mapping[entry["from"]] = entry["to"]
    coverage, reachable = [], set()
    used_redirects = set()
    for qid in requested:
        resolved, visited = qid, set()
        while resolved in mapping:
            if resolved in visited:
                raise ValueError("Native redirect cycle")
            visited.add(resolved)
            used_redirects.add(resolved)
            resolved = mapping[resolved]
        reachable.add(resolved)
        entity = entities.get(resolved)
        if not isinstance(entity, dict) or entity.get("id") != resolved or not QID.fullmatch(resolved):
            raise ValueError("Requested QID has no correctly identified resolved entity")
        unavailable = "missing" in entity or "suppressed" in entity or "error" in entity
        coverage.append({"requestedId": qid, "resolvedId": resolved,
                         "status": "unavailable" if unavailable else "available", "redirected": resolved != qid})
    if set(entities) != reachable or set(mapping) != used_redirects:
        raise ValueError("Unexpected entity or redirect is outside the requested cohort")
    stats = {"availableEntities": 0, "unavailableEntities": 0, "statements": 0,
             "P625Statements": 0, "P625WithQualifiers": 0, "P625WithReferences": 0}
    versions = []
    for qid, entity in entities.items():
        if "missing" in entity or "suppressed" in entity or "error" in entity:
            stats["unavailableEntities"] += 1
            continue
        revision, modified = entity.get("lastrevid"), entity.get("modified")
        if entity.get("type") != "item" or isinstance(revision, bool) or not isinstance(revision, int) or revision <= 0:
            raise ValueError("Available native entity has invalid type/revision")
        if not isinstance(modified, str) or not modified.endswith("Z"):
            raise ValueError("Available native entity has no UTC modification timestamp")
        datetime.fromisoformat(modified.replace("Z", "+00:00"))
        for field in ("labels", "aliases"):
            value = entity.get(field)
            if value == []:
                value = {}
            if not isinstance(value, dict) or set(value) - {"ko", "en"}:
                raise ValueError("Native labels/aliases differ from requested language scope")
            for language, terms in value.items():
                terms = terms if field == "aliases" else [terms]
                if not isinstance(terms, list):
                    raise ValueError("Malformed native alias collection")
                for term in terms:
                    if not isinstance(term, dict) or term.get("language") != language or not isinstance(term.get("value"), str):
                        raise ValueError("Malformed native term language/value")
        claims = entity.get("claims")
        if claims == []:
            claims = {}
        if not isinstance(claims, dict):
            raise ValueError("Available native entity has no claims collection")
        statement_ids = set()
        for prop, statements in claims.items():
            if not PROP.fullmatch(prop) or not isinstance(statements, list):
                raise ValueError("Malformed native claim property")
            for statement in statements:
                sid = statement.get("id") if isinstance(statement, dict) else None
                if not isinstance(sid, str) or not sid or sid in statement_ids:
                    raise ValueError("Duplicate or missing native statement identity")
                statement_ids.add(sid)
                if statement.get("type") != "statement" or statement.get("rank") not in ("normal", "preferred", "deprecated"):
                    raise ValueError("Malformed native statement rank/type")
                validate_snak(statement.get("mainsnak"), prop)
                qualifiers = snaks(statement.get("qualifiers", {}))
                references = statement.get("references", [])
                if not isinstance(references, list):
                    raise ValueError("Native references are not a list")
                for reference in references:
                    if not isinstance(reference, dict):
                        raise ValueError("Malformed native reference")
                    snaks(reference.get("snaks", {}))
                stats["statements"] += 1
                if prop == "P625":
                    stats["P625Statements"] += 1
                    stats["P625WithQualifiers"] += bool(qualifiers)
                    stats["P625WithReferences"] += bool(references)
        stats["availableEntities"] += 1
        versions.append({"id": qid, "lastrevid": revision, "modified": modified,
                         "nativeEntitySha256": sha(json_bytes(entity))})
    return {"coverage": coverage, "redirects": redirects, "counts": stats, "versions": versions}


def retry_delay(headers, now, attempt):
    value = headers.get("Retry-After")
    fallback = max(5.0, 5.0 * 2 ** (attempt - 1))
    if value is None:
        return fallback
    try:
        if re.fullmatch(r"[0-9]+", value.strip()):
            return max(fallback, float(value))
        parsed = email.utils.parsedate_to_datetime(value)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return max(fallback, parsed.timestamp() - now)
    except (ValueError, TypeError, OverflowError):
        raise ValueError("Invalid Retry-After header; cannot safely schedule retry")


class NoHttpRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, new_url):
        raise urllib.error.HTTPError(request.full_url, code, "Unexpected HTTP redirect", headers, fp)


def official_open(request, timeout):
    return urllib.request.build_opener(NoHttpRedirect()).open(request, timeout=timeout)


class Runtime:
    def __init__(self, opener=official_open, clock=time.time, sleep=time.sleep, progress=print, monotonic=time.monotonic):
        self.opener, self.clock, self.sleep, self.progress = opener, clock, sleep, progress
        self.monotonic = monotonic
        self.last_start = None
        self.not_before = 0
        self.last_progress = 0

    def report(self, **status):
        now = self.clock()
        if now - self.last_progress >= 30:
            self.progress(json.dumps({"at": utc(now), **status}, sort_keys=True), flush=True)
            self.last_progress = now

    def wait(self, **status):
        while True:
            remaining = self.not_before - self.clock()
            if self.last_start is not None:
                remaining = max(remaining, POLICY["minimumRequestGapSeconds"] - (self.monotonic() - self.last_start))
            if remaining <= 0: break
            self.report(**status, waitingSeconds=round(remaining, 1))
            self.sleep(min(1.0, remaining))


def capture_attempt(root, batch_index, attempt, qids, user_agent, runtime):
    directory = root / "raw" / f"batch-{batch_index:04d}" / f"attempt-{attempt:03d}"
    directory.mkdir(parents=True, exist_ok=False)
    parameters = {**SCOPE, "ids": "|".join(qids)}
    url = API + "?" + urllib.parse.urlencode(sorted(parameters.items()))
    started = runtime.clock()
    runtime.last_start = runtime.monotonic()
    request = {"method": "GET", "url": url, "parameters": parameters, "ids": qids,
               "headers": {"User-Agent": user_agent, "Accept": "application/json", "Accept-Encoding": "gzip"},
               "startedAt": utc(started), "startedAtEpoch": started, "anonymous": True,
               "timeoutSeconds": POLICY["timeoutSeconds"]}
    write_json(directory / "request.json", request)
    runtime.not_before = started + POLICY["minimumRequestGapSeconds"]
    status, headers, wire, decoded, parsed, error = None, {}, b"", None, None, None
    response, cleanup_error = None, None
    try:
        try:
            response = runtime.opener(urllib.request.Request(url, headers=request["headers"]), timeout=POLICY["timeoutSeconds"])
        except urllib.error.HTTPError as exc:
            response = exc
        status = response.status if hasattr(response, "status") else response.code
        headers = {key: response.headers.get(key) for key in HEADER_NAMES if response.headers.get(key) is not None}
        write_json(directory / "http.json", {"status": status, "headers": headers, "receivedAt": utc(runtime.clock())})
        chunks, total = [], 0
        while True:
            try:
                chunk = response.read(1024 * 1024)
            except http.client.IncompleteRead as exc:
                chunks.append(exc.partial)
                raise
            if not chunk:
                break
            chunks.append(chunk)
            total += len(chunk)
            if total > POLICY["maximumWireBytes"]:
                raise ValueError("Response exceeds the configured wire byte bound")
            runtime.report(batch=batch_index, attempt=attempt, receivedBytes=total)
        wire = b"".join(chunks)
        declared = headers.get("Content-Length")
        if declared is not None and (not declared.isdigit() or int(declared) != len(wire)):
            raise http.client.IncompleteRead(wire)
        encoding = headers.get("Content-Encoding", "identity").lower().strip()
        if encoding not in ("gzip", "identity"):
            raise ValueError("Unexpected HTTP content encoding")
        if encoding == "gzip":
            with gzip.GzipFile(fileobj=io.BytesIO(wire)) as stream:
                decoded = stream.read(POLICY["maximumDecodedBytes"] + 1)
        else:
            decoded = wire
        if len(decoded) > POLICY["maximumDecodedBytes"]:
            raise ValueError("Response exceeds the configured decoded byte bound")
        try:
            parsed = loads(decoded)
        except (ValueError, UnicodeError) as exc:
            error = {"exceptionType": type(exc).__name__, "message": "Response JSON validation failed"}
    except (Exception, KeyboardInterrupt) as exc:
        if "chunks" in locals():
            wire = b"".join(chunks)
        error = {"exceptionType": type(exc).__name__, "message": "HTTP/body capture failed"}
    finally:
        if response is not None:
            try:
                response.close()
            except Exception as exc:
                cleanup_error = type(exc).__name__
    write(directory / "response.wire", wire)
    if decoded is not None:
        write(directory / "response.json", decoded)
    ended = runtime.clock()
    outcome, validation, retry_at = "failed", None, None
    api_error = parsed.get("error") if isinstance(parsed, dict) else None
    retryable = status in (429, 503) or (isinstance(api_error, dict) and api_error.get("code") in ("maxlag", "ratelimited"))
    retryable = retryable or (status is None and error and error["exceptionType"] in ("URLError", "TimeoutError", "OSError"))
    retryable = retryable or (error and error["exceptionType"] in ("IncompleteRead", "TimeoutError", "ConnectionResetError"))
    if error and error["exceptionType"] == "KeyboardInterrupt":
        outcome = "interrupted"
        if "Retry-After" in headers:
            try:
                retry_at = ended + retry_delay(headers, ended, attempt)
                runtime.not_before = max(runtime.not_before, retry_at)
            except ValueError as exc:
                outcome = "failed"
                error = {"exceptionType": "ValueError", "message": str(exc)}
    elif retryable:
        try:
            retry_at = ended + retry_delay(headers, ended, attempt)
            runtime.not_before = max(runtime.not_before, retry_at)
            outcome = "retryable"
        except ValueError as exc:
            error = {"exceptionType": "ValueError", "message": str(exc)}
    elif status == 200 and parsed is not None and error is None:
        try:
            validation = validate_entities(parsed, qids)
            outcome = "success"
        except (ValueError, TypeError, KeyError) as exc:
            error = {"exceptionType": type(exc).__name__, "message": str(exc)}
    if outcome != "success" and error is None:
        error = {"exceptionType": "HttpOrApiError", "message": "Non-success HTTP/API response retained"}
    result = {"outcome": outcome, "batch": batch_index, "attempt": attempt, "ids": qids,
              "startedAt": request["startedAt"], "endedAt": utc(ended), "status": status,
              "headers": headers, "apiErrorCode": api_error.get("code") if isinstance(api_error, dict) else None,
              "error": error, "cleanupError": cleanup_error, "retryNotBeforeEpoch": retry_at, "validation": validation,
              "files": [file_record(path, root) for path in sorted(directory.iterdir()) if path.is_file()]}
    write_json(directory / "result.json", result)
    return result


def replay_attempt(root, directory, index, attempt, qids, user_agent, runtime):
    request_path = directory / "request.json"
    if not request_path.exists():
        # HTTP starts only after atomic request publication. Preserve interrupted initial writes.
        if any(not path.is_file() or not re.fullmatch(r"request\.json\.tmp-[0-9a-f]{32}", path.name)
               for path in directory.iterdir()):
            raise ValueError("Capture has HTTP/body evidence but its request identity is missing")
        return {"outcome": "interrupted-before-request", "batch": index, "attempt": attempt, "validation": None}
    request = loads(request_path.read_bytes())
    if request.get("ids") != qids or request.get("parameters") != {**SCOPE, "ids": "|".join(qids)}:
        raise ValueError("Resumed request is bound to another QID batch or scope")
    if request.get("url") != API + "?" + urllib.parse.urlencode(sorted(request["parameters"].items())) or request.get("method") != "GET":
        raise ValueError("Resumed request endpoint/method mismatch")
    if request.get("headers") != {"User-Agent": user_agent, "Accept": "application/json", "Accept-Encoding": "gzip"} or request.get("anonymous") is not True:
        raise ValueError("Resumed request client identity differs")
    runtime.not_before = max(runtime.not_before, request["startedAtEpoch"] + POLICY["minimumRequestGapSeconds"])
    result_path = directory / "result.json"
    if not result_path.exists():
        if (directory / "http.json").exists():
            http = loads((directory / "http.json").read_bytes())
            if "Retry-After" in http.get("headers", {}):
                seen = datetime.fromisoformat(http["receivedAt"]).timestamp()
                runtime.not_before = max(runtime.not_before, seen + retry_delay(http["headers"], seen, attempt))
        return {"outcome": "interrupted", "batch": index, "attempt": attempt, "validation": None}
    result = loads(result_path.read_bytes())
    if result.get("batch") != index or result.get("attempt") != attempt or result.get("ids") != qids:
        raise ValueError("Resumed result identity differs from its batch")
    expected_files = {path.relative_to(root).as_posix() for path in directory.iterdir() if path.is_file() and path.name != "result.json"}
    if {record["path"] for record in result["files"]} != expected_files or len(result["files"]) != len(expected_files):
        raise ValueError("Resumed attempt file inventory differs")
    for record in result["files"]:
        checked_file(root, record)
    http_path = directory / "http.json"
    if http_path.exists():
        http = loads(http_path.read_bytes())
        if http["status"] != result["status"] or http["headers"] != result["headers"]:
            raise ValueError("Resumed HTTP metadata differs from the receipt")
    if result["startedAt"] != request["startedAt"]:
        raise ValueError("Resumed observation start differs from its request")
    ended = datetime.fromisoformat(result["endedAt"]).timestamp()
    if ended < request["startedAtEpoch"]:
        raise ValueError("Resumed observation window is reversed")
    if result["retryNotBeforeEpoch"] is not None:
        if result["retryNotBeforeEpoch"] < ended + retry_delay(result["headers"], ended, attempt) - 0.001:
            raise ValueError("Resumed Retry-After scheduling was shortened")
        runtime.not_before = max(runtime.not_before, result["retryNotBeforeEpoch"])
    if result["outcome"] == "success":
        wire = (directory / "response.wire").read_bytes()
        decoded = (directory / "response.json").read_bytes()
        if result["headers"].get("Content-Encoding", "identity").lower() == "gzip":
            if gzip.decompress(wire) != decoded:
                raise ValueError("Resumed wire/decoded bytes differ")
        elif wire != decoded:
            raise ValueError("Resumed wire/decoded bytes differ")
        validation = validate_entities(loads(decoded), qids)
        if validation != result["validation"] or result["status"] != 200 or result["error"] is not None:
            raise ValueError("Resumed successful receipt differs from native replay")
    elif result["outcome"] not in ("failed", "retryable", "interrupted"):
        raise ValueError("Unknown resumed attempt outcome")
    return result


def replay(root, input_data, runtime):
    batches = [input_data["source"]["qids"][i:i + 50] for i in range(0, len(input_data["source"]["qids"]), 50)]
    completed, attempts = {}, {}
    raw = root / "raw"
    if raw.exists():
        expected = {f"batch-{i:04d}" for i in range(1, len(batches) + 1)}
        if any(not path.is_dir() or path.name not in expected for path in raw.iterdir()):
            raise ValueError("Unexpected raw batch directory")
    previous_start = None
    for index, qids in enumerate(batches, 1):
        directory = raw / f"batch-{index:04d}"
        entries = sorted(directory.iterdir()) if directory.exists() else []
        if entries and any(prior not in completed for prior in range(1, index)):
            raise ValueError("Captured batch inventory contains a gap")
        results = []
        for number, entry in enumerate(entries, 1):
            if not entry.is_dir() or entry.name != f"attempt-{number:03d}":
                raise ValueError("Attempt inventory is not contiguous")
            result = replay_attempt(root, entry, index, number, qids, input_data["userAgent"], runtime)
            if (entry / "request.json").exists():
                request = loads((entry / "request.json").read_bytes())
                started = request["startedAtEpoch"]
                if previous_start is not None and started + 0.001 < previous_start + POLICY["minimumRequestGapSeconds"]:
                    raise ValueError("Recorded request start interval violates the capture policy")
                previous_start = started
            if results and results[-1]["outcome"] == "success":
                raise ValueError("An immutable successful batch was fetched again")
            results.append(result)
        attempts[index] = len(results)
        if results and results[-1]["outcome"] == "success":
            completed[index] = results[-1]
    return batches, completed, attempts


def final_manifest(root, input_data, completed):
    counts, versions = {}, {}
    requested, unavailable, redirected = [], [], []
    batches = []
    for index, result in sorted(completed.items()):
        validation = result["validation"]
        for field, count in validation["counts"].items():
            counts[field] = counts.get(field, 0) + count
        for item in validation["coverage"]:
            requested.append(item["requestedId"])
            if item["status"] == "unavailable": unavailable.append(item)
            if item["redirected"]: redirected.append(item)
        for version in validation["versions"]:
            versions.setdefault(version["id"], []).append({"batch": index, **version})
        batches.append({"batch": index, "attempt": result["attempt"], "ids": result["ids"],
                        "startedAt": result["startedAt"], "endedAt": result["endedAt"],
                        "resultPath": f"raw/batch-{index:04d}/attempt-{result['attempt']:03d}/result.json"})
    if requested != input_data["source"]["qids"]:
        raise ValueError("Final requested QID coverage is not exact")
    duplicate = {qid: entries for qid, entries in versions.items() if len(entries) > 1}
    conflicts = {qid: entries for qid, entries in duplicate.items()
                 if len({(v["lastrevid"], v["nativeEntitySha256"]) for v in entries}) > 1}
    return {"status": "complete", "version": VERSION, "completedAt": utc(),
            "sourceKey": "kr-wikidata", "inputSha256": sha((root / "input.json").read_bytes()),
            "scriptSha256": input_data["scriptSha256"], "source": input_data["source"],
            "scope": input_data["scope"], "policy": input_data["policy"], "batches": batches,
            "counts": {"requestedQids": len(requested), "successfulBatches": len(batches),
                       "uniqueAvailableResolvedQids": len(versions), **counts},
            "unavailableRequestedIds": unavailable, "redirectedRequestedIds": redirected,
            "duplicateResolvedEntities": duplicate, "conflictingResolvedEntityVersions": conflicts,
            "verification": {"requestedInventoryExact": True, "nativeReplayComplete": True,
                             "globalAtomicSnapshot": False, "restoresPriorSparqlRevision": False,
                             "qualifiersAndReferencesRetained": True, "databaseOrCsvWritten": False},
            "files": [file_record(path, root) for path in sorted(root.rglob("*"))
                      if path.is_file() and path.name not in (".capture.lock", "manifest.json")]}


def download(manifest_path, expected_sha, output, user_agent, resume=False, verify_only=False,
             runtime=None, private_root=PRIVATE_ROOT):
    if not isinstance(user_agent, str) or len(user_agent) > 512 or "\n" in user_agent or "\r" in user_agent or not re.search(r"https?://[^\s;)]+", user_agent):
        raise ValueError("Supply an honest descriptive --user-agent with a project/contact URL")
    source = source_input(manifest_path, expected_sha)
    root = output_path(output, private_root)
    script_sha = sha(Path(__file__).read_bytes())
    expected = {"version": VERSION, "scriptSha256": script_sha, "source": source,
                "scope": {"endpoint": API, **SCOPE, "nativeClaims": "all properties, ranks, qualifiers and references",
                          "omittedComponents": ["descriptions", "sitelinks"], "languageScope": ["ko", "en"],
                          "temporalScope": "current entity revision per response; non-atomic across batches"},
                "policy": POLICY, "userAgent": user_agent}
    runtime = runtime or Runtime()
    if resume or verify_only:
        stored = loads((root / "input.json").read_bytes())
        if stored != expected:
            raise ValueError("Resume source, parser, request scope or client identity changed")
    else:
        root.mkdir(parents=True, exist_ok=False)
        write_json(root / "input.json", expected)
    with exclusive_capture(root):
        batches, completed, attempts = replay(root, expected, runtime)
        if (root / "manifest.json").exists():
            receipt = loads((root / "manifest.json").read_bytes())
            if len(completed) != len(batches) or receipt["status"] != "complete" or receipt["inputSha256"] != sha((root / "input.json").read_bytes()):
                raise ValueError("Complete receipt does not match the captured cohort")
            actual_files = {path.relative_to(root).as_posix() for path in root.rglob("*")
                            if path.is_file() and path.name not in (".capture.lock", "manifest.json")}
            if {rec["path"] for rec in receipt["files"]} != actual_files or len(receipt["files"]) != len(actual_files):
                raise ValueError("Complete receipt file inventory differs")
            for record in receipt["files"]: checked_file(root, record)
            rebuilt = final_manifest(root, expected, completed)
            for key in ("source", "scope", "policy", "batches", "counts", "unavailableRequestedIds",
                        "redirectedRequestedIds", "duplicateResolvedEntities", "conflictingResolvedEntityVersions", "verification"):
                if receipt[key] != rebuilt[key]: raise ValueError("Complete receipt differs from native replay: " + key)
            return {"status": "verified", "directory": str(root), "manifestSha256": sha((root / "manifest.json").read_bytes()), "counts": receipt["counts"]}
        if verify_only:
            raise ValueError("Snapshot has no complete receipt")
        run_directory = root / "runs"
        run_directory.mkdir(exist_ok=True)
        run_id = uuid.uuid4().hex
        write_json(run_directory / (run_id + ".start.json"), {"startedAt": utc(runtime.clock()), "resume": resume,
                   "completedBatchesBefore": len(completed), "scriptSha256": script_sha,
                   "maximumAttemptsPerBatchThisRun": POLICY["maximumAttemptsPerBatchPerRun"]})
        invocation_attempts = 0
        try:
            for index, qids in enumerate(batches, 1):
                if index in completed: continue
                number = attempts[index]
                if number:
                    prior_result = root / "raw" / f"batch-{index:04d}" / f"attempt-{number:03d}" / "result.json"
                    if prior_result.exists() and loads(prior_result.read_bytes())["outcome"] == "failed":
                        raise RuntimeError("Previously terminal batch failure requires diagnosis and a new snapshot")
                for _ in range(POLICY["maximumAttemptsPerBatchPerRun"]):
                    if runtime.not_before - runtime.clock() > POLICY["maximumRetryWaitSeconds"]:
                        raise RuntimeError("Retry-After exceeds this run's wait budget; resume after the recorded time")
                    runtime.wait(completedBatches=len(completed), totalBatches=len(batches), nextBatch=index)
                    number += 1
                    attempts[index] = number
                    invocation_attempts += 1
                    result = capture_attempt(root, index, number, qids, user_agent, runtime)
                    if result["outcome"] == "success":
                        completed[index] = result
                        break
                    if result["outcome"] == "interrupted":
                        raise KeyboardInterrupt("Capture interrupted; original response retained")
                    if result["outcome"] != "retryable":
                        raise RuntimeError("Terminal batch failure; original response retained")
                if index not in completed:
                    raise RuntimeError("Batch attempt budget exhausted; preserved snapshot remains incomplete")
                runtime.report(completedBatches=len(completed), totalBatches=len(batches))
            if sha(Path(__file__).read_bytes()) != script_sha or source_input(manifest_path, expected_sha) != source:
                raise ValueError("Parser or bound source changed during capture")
            replayed_batches, replayed, _ = replay(root, expected, runtime)
            if len(replayed) != len(replayed_batches): raise ValueError("Final native replay is incomplete")
            write_json(run_directory / (run_id + ".result.json"), {"status": "complete", "endedAt": utc(runtime.clock()),
                       "successfulBatches": len(replayed), "totalAttempts": sum(attempts.values()),
                       "attemptsThisRun": invocation_attempts})
            receipt = final_manifest(root, expected, replayed)
            write_json(root / "manifest.json", receipt)
            return {"status": "complete", "directory": str(root), "manifestSha256": sha((root / "manifest.json").read_bytes()), "counts": receipt["counts"]}
        except (Exception, KeyboardInterrupt) as exc:
            write_json(run_directory / (run_id + ".failed.json"), {"status": "failed", "endedAt": utc(runtime.clock()),
                       "exceptionType": type(exc).__name__, "message": str(exc), "successfulBatches": len(completed),
                       "totalAttempts": sum(attempts.values()), "attemptsThisRun": invocation_attempts,
                       "retryNotBeforeEpoch": runtime.not_before})
            raise


def verified_batches(snapshot, expected_receipt_sha256, *, private_root=PRIVATE_ROOT):
    """Yield verified immutable native batches for downstream preparation; perform no HTTP writes."""
    root = output_path(snapshot, private_root)
    manifest_bytes = (root / "manifest.json").read_bytes()
    if sha(manifest_bytes) != expected_receipt_sha256:
        raise ValueError("Snapshot receipt SHA-256 differs from the supplied binding")
    receipt = loads(manifest_bytes)
    input_data = loads((root / "input.json").read_bytes())
    download(input_data["source"]["manifestPath"], input_data["source"]["manifestSha256"], root,
             input_data["userAgent"], verify_only=True, private_root=private_root)
    records = {record["path"]: record for record in receipt["files"]}
    requested = []
    for batch in receipt["batches"]:
        relative = str(Path(batch["resultPath"]).with_name("response.json")).replace("\\", "/")
        wire = str(Path(batch["resultPath"]).with_name("response.wire")).replace("\\", "/")
        request = str(Path(batch["resultPath"]).with_name("request.json")).replace("\\", "/")
        decoded = checked_file(root, records[relative])
        body = loads(decoded)
        result = loads(checked_file(root, records[batch["resultPath"]]))
        requested.extend(batch["ids"])
        # Coverage and redirect semantics were replayed above. Keep provider JSON untouched.
        yield {"batch": batch["batch"], "responsePath": relative,
               "responseSha256": records[relative]["sha256"], "wirePath": wire,
               "wireSha256": records[wire]["sha256"], "requestPath": request,
               "requestSha256": records[request]["sha256"], "startedAt": batch["startedAt"],
               "endedAt": batch["endedAt"], "requestedIDs": batch["ids"],
               "redirects": body.get("redirects", []), "coverage": result["validation"]["coverage"],
               "entities": body["entities"]}
    if requested != input_data["source"]["qids"] or sha((root / "manifest.json").read_bytes()) != expected_receipt_sha256:
        raise ValueError("Snapshot identity or requested coverage changed during iteration")
    if sha(Path(__file__).read_bytes()) != input_data["scriptSha256"] or source_input(input_data["source"]["manifestPath"], input_data["source"]["manifestSha256"]) != input_data["source"]:
        raise ValueError("Parser or source changed during verified iteration")
    for record in receipt["files"]:
        checked_file(root, record)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-manifest", required=True)
    parser.add_argument("--source-manifest-sha256", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--user-agent", required=True)
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    result = download(args.source_manifest, args.source_manifest_sha256, args.output, args.user_agent,
                      resume=args.resume, verify_only=args.verify_only)
    print(json.dumps(result, sort_keys=True), flush=True)


if __name__ == "__main__":
    main()
