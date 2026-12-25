#!/usr/bin/env python3
"""Offline protocol and immutable snapshot fixtures; never contact Wikidata."""
import copy
from datetime import datetime, timezone
import email.utils
import gzip
import http.client
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import urllib.error
import urllib.parse

SPEC = importlib.util.spec_from_file_location("wikidata_download", Path(__file__).with_name("download-korean-wikidata-data.py"))
W = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(W)
UA = "FixtureNativeCapture/1.0 (https://example.org/fixture; offline tests)"


def value_snak(prop, value, datatype="wikibase-item", value_type="wikibase-entityid"):
    return {"snaktype": "value", "property": prop, "datatype": datatype,
            "datavalue": {"value": value, "type": value_type}}


def item_value(qid):
    return {"entity-type": "item", "numeric-id": int(qid[1:]), "id": qid}


def native_entity(qid, revision=101):
    coordinate = value_snak("P625", {"latitude": 37.5, "longitude": 127.0, "precision": 0.0001,
                                         "globe": "http://www.wikidata.org/entity/Q2", "altitude": None},
                            "globe-coordinate", "globecoordinate")
    claims = {}
    for prop, snak in (("P31", value_snak("P31", item_value("Q11303"))),
                       ("P17", value_snak("P17", item_value("Q884")))):
        claims[prop] = [{"id": qid + "$" + prop, "type": "statement", "rank": "normal", "mainsnak": snak}]
    claims["P625"] = []
    for rank in ("preferred", "normal", "deprecated"):
        claims["P625"].append({"id": qid.lower() + "$coordinate-" + rank, "type": "statement", "rank": rank,
                                "mainsnak": copy.deepcopy(coordinate),
                                "qualifiers": {"P518": [value_snak("P518", item_value("Q1"))]},
                                "qualifiers-order": ["P518"],
                                "references": [{"hash": "fixture-reference", "snaks": {"P143": [value_snak("P143", item_value("Q328"))]},
                                                "snaks-order": ["P143"]}]})
    return {"pageid": int(qid[1:]), "ns": 0, "title": qid, "id": qid, "type": "item",
            "lastrevid": revision, "modified": "2026-09-30T10:00:00Z",
            "labels": {"en": {"language": "en", "value": "Place " + qid}},
            "aliases": {"en": [{"language": "en", "value": "Alias " + qid}]}, "claims": claims}


class Clock:
    def __init__(self, value=None):
        self.value = value if value is not None else datetime(2026, 10, 2, tzinfo=timezone.utc).timestamp()
        self.monotonic = 0.0
        self.sleeps = []

    def time(self):
        return self.value

    def mono(self):
        return self.monotonic

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.value += seconds
        self.monotonic += seconds


class Response:
    def __init__(self, body, status=200, headers=None, incomplete=None, close_error=False, interrupted=False):
        self.body = io.BytesIO(body)
        self.status = status
        self.headers = headers or {}
        self.incomplete = incomplete
        self.close_error = close_error
        self.interrupted = interrupted

    def read(self, size):
        if self.interrupted:
            raise KeyboardInterrupt()
        if self.incomplete is not None:
            partial = self.incomplete
            self.incomplete = None
            raise http.client.IncompleteRead(partial, 10)
        return self.body.read(size)

    def close(self):
        if self.close_error:
            raise OSError("Fixture cleanup failure")
        self.body.close()


class Transport:
    def __init__(self, clock, events=()):
        self.clock = clock
        self.events = list(events)
        self.requests = []

    def open(self, request, timeout):
        params = urllib.parse.parse_qs(urllib.parse.urlsplit(request.full_url).query)
        ids = params["ids"][0].split("|")
        self.requests.append({"ids": ids, "parameters": params, "started": self.clock.time(),
                              "monotonic": self.clock.mono(), "headers": dict(request.header_items()), "timeout": timeout})
        event = self.events.pop(0) if self.events else {}
        if isinstance(event, BaseException):
            raise event
        if callable(event):
            event = event(ids)
        body = event.get("body", {"entities": {qid: native_entity(qid) for qid in ids}, "success": 1})
        decoded = body if isinstance(body, bytes) else json.dumps(body, ensure_ascii=False, allow_nan=False).encode()
        wire = gzip.compress(decoded)
        headers = {"Date": email.utils.format_datetime(datetime.fromtimestamp(self.clock.time(), timezone.utc), usegmt=True),
                   "Content-Encoding": "gzip", "Content-Type": "application/json; charset=utf-8", "Content-Length": str(len(wire))}
        headers.update(event.get("headers", {}))
        return Response(wire, status=event.get("status", 200), headers=headers,
                        incomplete=event.get("incomplete"), close_error=event.get("close_error", False),
                        interrupted=event.get("interrupted", False))


class CaptureFixtures(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="wikidata-native-fixture-")
        self.addCleanup(self.temporary.cleanup)
        self.base = Path(self.temporary.name)
        self.private = self.base / "private"
        self.private.mkdir()
        self.source = self.base / "source"
        self.source.mkdir()
        self.output = self.private / "snapshot"
        self.clock = Clock()

    def source_manifest(self, count=2, duplicate=False):
        text = "ENTITY_ID,NAME_EN\n" + "".join(f"Q{i},Place {i}\n" for i in range(1, count + 1))
        if duplicate:
            text += "Q1,Same source point cohort\n"
        data = text.encode("utf-8-sig")
        (self.source / "basic-facts.csv").write_bytes(data)
        manifest = {"status": "complete-query-scoped-artifact", "sourceKey": "kr-wikidata",
                    "files": {"basic-facts.csv": {"bytes": len(data), "sha256": W.sha(data)}},
                    "counts": {"candidateRows": count + int(duplicate), "candidateQIDs": count}}
        path = self.source / "manifest.json"
        path.write_bytes(W.json_bytes(manifest))
        return path, W.sha(path.read_bytes())

    def run_capture(self, count=2, events=(), duplicate=False, resume=False, verify=False, source=None, clock=None):
        source = source or self.source_manifest(count, duplicate)
        clock = clock or self.clock
        transport = Transport(clock, events)
        runtime = W.Runtime(opener=transport.open, clock=clock.time, sleep=clock.sleep,
                            monotonic=clock.mono, progress=lambda *args, **kwargs: None)
        result = W.download(*source, self.output, UA, resume=resume, verify_only=verify,
                            runtime=runtime, private_root=self.private)
        return result, transport

    def results(self):
        return [W.loads(path.read_bytes()) for path in sorted(self.output.glob("raw/batch-*/attempt-*/result.json"))]

    def test_full_native_batches_and_verify_without_network(self):
        source = self.source_manifest(51, duplicate=True)
        result, transport = self.run_capture(source=source)
        self.assertEqual([len(r["ids"]) for r in transport.requests], [50, 1])
        self.assertGreaterEqual(transport.requests[1]["started"] - transport.requests[0]["started"], 6.1 - 0.0001)
        self.assertEqual(transport.requests[0]["parameters"]["formatversion"], ["2"])
        self.assertEqual(result["counts"]["requestedQids"], 51)
        self.assertEqual(result["counts"]["P625Statements"], 153)
        raw = W.loads((self.output / "raw/batch-0001/attempt-001/response.json").read_bytes())
        self.assertEqual([s["rank"] for s in raw["entities"]["Q1"]["claims"]["P625"]], ["preferred", "normal", "deprecated"])
        self.assertIn("references", raw["entities"]["Q1"]["claims"]["P625"][0])
        verified, network = self.run_capture(source=source, verify=True)
        self.assertEqual(verified["status"], "verified")
        self.assertEqual(network.requests, [])
        accepted = list(W.verified_batches(self.output, result["manifestSha256"], private_root=self.private))
        self.assertEqual([len(batch["requestedIDs"]) for batch in accepted], [50, 1])
        self.assertEqual(accepted[0]["entities"], raw["entities"])
        self.assertEqual(accepted[0]["responseSha256"], W.sha((self.output / accepted[0]["responsePath"]).read_bytes()))
        with self.assertRaisesRegex(ValueError, "receipt SHA"):
            list(W.verified_batches(self.output, "0" * 64, private_root=self.private))

    def test_redirect_missing_and_opaque_statement_identity_preserved(self):
        entity = native_entity("Q3")
        entity["claims"]["P625"][0]["id"] = "opaque statement id"
        body = {"success": 1, "redirects": [{"from": "Q1", "to": "Q3"}],
                "entities": {"Q3": entity, "Q2": {"id": "Q2", "missing": True}}}
        result, _ = self.run_capture(events=[{"body": body}])
        self.assertEqual(result["counts"]["unavailableEntities"], 1)
        receipt = W.loads((self.output / "manifest.json").read_bytes())
        self.assertEqual(receipt["redirectedRequestedIds"][0]["resolvedId"], "Q3")
        self.assertEqual(receipt["unavailableRequestedIds"][0]["requestedId"], "Q2")
        accepted = list(W.verified_batches(self.output, result["manifestSha256"], private_root=self.private))
        self.assertEqual(accepted[0]["coverage"], [{"requestedId": "Q1", "resolvedId": "Q3", "status": "available", "redirected": True},
                                                    {"requestedId": "Q2", "resolvedId": "Q2", "status": "unavailable", "redirected": False}])

    def test_cross_batch_redirect_version_conflict_is_preserved(self):
        def second(ids):
            return {"body": {"success": 1, "redirects": [{"from": "Q51", "to": "Q1"}],
                             "entities": {"Q1": native_entity("Q1", revision=202)}}}
        result, _ = self.run_capture(count=51, events=[{}, second])
        receipt = W.loads((self.output / "manifest.json").read_bytes())
        self.assertEqual(result["counts"]["requestedQids"], 51)
        self.assertEqual(len(receipt["conflictingResolvedEntityVersions"]["Q1"]), 2)

    def test_retry_after_delta_http_date_and_http200_maxlag(self):
        date = email.utils.format_datetime(datetime.fromtimestamp(self.clock.time() + 150, timezone.utc), usegmt=True)
        events = [{"status": 429, "headers": {"Retry-After": "60"}, "body": b"Too many requests"},
                  {"status": 503, "headers": {"Retry-After": date}, "body": b"Backend busy"},
                  {"body": {"error": {"code": "maxlag", "lag": 10}}, "headers": {"Retry-After": "15"}}, {}]
        _, transport = self.run_capture(events=events)
        times = [r["started"] for r in transport.requests]
        self.assertGreaterEqual(times[1] - times[0], 60)
        self.assertGreaterEqual(times[2], email.utils.parsedate_to_datetime(date).timestamp())
        self.assertGreaterEqual(times[3] - times[2], 20)  # bounded exponential backoff also applies.
        self.assertEqual([r["outcome"] for r in self.results()], ["retryable"] * 3 + ["success"])

    def test_partial_wire_and_network_error_are_retained_before_retry(self):
        source = self.source_manifest()
        result, transport = self.run_capture(source=source, events=[{"incomplete": b"partial-native-wire"}, urllib.error.URLError("fixture timeout"), {}])
        self.assertEqual(result["status"], "complete")
        self.assertEqual(len(transport.requests), 3)
        self.assertEqual((self.output / "raw/batch-0001/attempt-001/response.wire").read_bytes(), b"partial-native-wire")
        self.assertEqual(self.results()[0]["error"]["exceptionType"], "IncompleteRead")

    def test_resume_keeps_completed_batch_and_obeys_persisted_retry_after(self):
        source = self.source_manifest(51)
        with self.assertRaisesRegex(RuntimeError, "wait budget"):
            self.run_capture(source=source, events=[{}, {"status": 429, "headers": {"Retry-After": "7200"}, "body": b"Busy"}])
        original = (self.output / "raw/batch-0001/attempt-001/response.wire").read_bytes()
        clock = Clock(self.clock.time() + 100)
        with self.assertRaisesRegex(RuntimeError, "wait budget"):
            self.run_capture(source=source, resume=True, clock=clock)
        clock = Clock(self.clock.time() + 7300)
        result, network = self.run_capture(source=source, resume=True, clock=clock)
        self.assertEqual(network.requests[0]["ids"], ["Q51"])
        self.assertEqual(len(network.requests), 1)
        self.assertEqual(result["status"], "complete")
        self.assertEqual((self.output / "raw/batch-0001/attempt-001/response.wire").read_bytes(), original)

    def test_orphan_attempt_is_retried_and_header_cooldown_preserved(self):
        source = self.source_manifest()
        with self.assertRaisesRegex(RuntimeError, "wait budget"):
            self.run_capture(source=source, events=[{"status": 429, "headers": {"Retry-After": "7200"}, "body": b"Busy"}])
        (self.output / "raw/batch-0001/attempt-001/result.json").unlink()
        clock = Clock(self.clock.time() + 7190)
        result, network = self.run_capture(source=source, resume=True, clock=clock)
        self.assertEqual(result["status"], "complete")
        self.assertGreaterEqual(network.requests[0]["started"], self.clock.time() + 7200)
        self.assertTrue((self.output / "raw/batch-0001/attempt-002/result.json").exists())

    def test_terminal_http_error_has_raw_and_failure_receipt(self):
        source = self.source_manifest()
        with self.assertRaisesRegex(RuntimeError, "Terminal"):
            self.run_capture(source=source, events=[{"status": 403, "body": b"Forbidden"}])
        self.assertFalse((self.output / "manifest.json").exists())
        self.assertEqual((self.output / "raw/batch-0001/attempt-001/response.json").read_bytes(), b"Forbidden")
        self.assertEqual(self.results()[0]["status"], 403)
        self.assertEqual(len(list((self.output / "runs").glob("*.failed.json"))), 1)
        transport = Transport(self.clock)
        runtime = W.Runtime(opener=transport.open, clock=self.clock.time, sleep=self.clock.sleep,
                            monotonic=self.clock.mono, progress=lambda *args, **kwargs: None)
        with self.assertRaisesRegex(RuntimeError, "Previously terminal"):
            W.download(*source, self.output, UA, resume=True, runtime=runtime, private_root=self.private)
        self.assertEqual(transport.requests, [])
        self.assertFalse((self.output / "manifest.json").exists())

    def test_keyboard_interrupt_preserves_attempt_and_resumes(self):
        source = self.source_manifest()
        with self.assertRaises(KeyboardInterrupt):
            self.run_capture(source=source, events=[KeyboardInterrupt()])
        self.assertEqual(self.results()[0]["outcome"], "interrupted")
        result, network = self.run_capture(source=source, resume=True)
        self.assertEqual(result["status"], "complete")
        self.assertEqual(len(network.requests), 1)
        self.assertTrue((self.output / "raw/batch-0001/attempt-002/result.json").exists())

    def test_keyboard_interrupt_during429_stops_and_keeps_retry_after(self):
        source = self.source_manifest()
        with self.assertRaises(KeyboardInterrupt):
            self.run_capture(source=source, events=[{"status": 429, "headers": {"Retry-After": "60"}, "interrupted": True}])
        self.assertEqual(self.results()[0]["outcome"], "interrupted")
        result, network = self.run_capture(source=source, resume=True)
        self.assertEqual(result["status"], "complete")
        self.assertGreaterEqual(network.requests[0]["started"], self.results()[0]["retryNotBeforeEpoch"])

    def test_http_redirect_body_is_terminal_and_preserved(self):
        with self.assertRaisesRegex(RuntimeError, "Terminal"):
            self.run_capture(events=[{"status": 302, "body": b"Moved"}])
        self.assertEqual(self.results()[0]["status"], 302)
        self.assertFalse((self.output / "manifest.json").exists())

    def test_invalid_retry_after_stops_without_busy_loop(self):
        with self.assertRaisesRegex(RuntimeError, "Terminal"):
            self.run_capture(events=[{"status": 429, "headers": {"Retry-After": "nonsense"}, "body": b"Busy"}])
        self.assertEqual(self.results()[0]["outcome"], "failed")

    def test_retry_budget_never_publishes_incomplete_snapshot(self):
        with self.assertRaisesRegex(RuntimeError, "budget exhausted"):
            self.run_capture(events=[{"status": 503, "body": b"Busy"}] * 4)
        self.assertEqual(len(self.results()), 4)
        self.assertFalse((self.output / "manifest.json").exists())

    def test_exhausted_transient_budget_resumes_only_incomplete_batch(self):
        source = self.source_manifest(51)
        with self.assertRaisesRegex(RuntimeError, "budget exhausted"):
            self.run_capture(source=source, events=[{}] + [{"status": 503, "body": b"Busy"}] * 4)
        preserved = (self.output / "raw/batch-0001/attempt-001/response.wire").read_bytes()
        result, network = self.run_capture(source=source, resume=True)
        self.assertEqual([r["ids"] for r in network.requests], [["Q51"]])
        self.assertEqual(result["status"], "complete")
        self.assertTrue((self.output / "raw/batch-0002/attempt-005/result.json").exists())
        self.assertEqual((self.output / "raw/batch-0001/attempt-001/response.wire").read_bytes(), preserved)
        runs = [W.loads(path.read_bytes()) for path in (self.output / "runs").glob("*.result.json")]
        self.assertEqual(runs[-1]["attemptsThisRun"], 1)

    def test_interrupted_request_initialization_preserves_fragment_and_resumes(self):
        source = self.source_manifest(51)
        original_write = W.write_json
        def interrupted(path, value):
            if path.name == "request.json" and path.parent.parent.name == "batch-0002":
                (path.parent / ("request.json.tmp-" + "0" * 32)).write_bytes(b"partial metadata")
                raise OSError("Fixture interruption before request publication")
            return original_write(path, value)
        with patch.object(W, "write_json", interrupted):
            with self.assertRaisesRegex(OSError, "interruption"):
                self.run_capture(source=source)
        fragment = self.output / ("raw/batch-0002/attempt-001/request.json.tmp-" + "0" * 32)
        self.assertFalse(fragment.with_name("request.json").exists())
        result, network = self.run_capture(source=source, resume=True)
        self.assertEqual(result["status"], "complete")
        self.assertEqual([r["ids"] for r in network.requests], [["Q51"]])
        self.assertEqual(fragment.read_bytes(), b"partial metadata")
        self.assertTrue((self.output / "raw/batch-0002/attempt-002/result.json").exists())

    def test_missing_request_with_body_evidence_is_not_recovered(self):
        source = self.source_manifest()
        with self.assertRaisesRegex(RuntimeError, "wait budget"):
            self.run_capture(source=source, events=[{"status": 429, "headers": {"Retry-After": "7200"}, "body": b"Busy"}])
        (self.output / "raw/batch-0001/attempt-001/request.json").unlink()
        with self.assertRaisesRegex(ValueError, "request identity"):
            self.run_capture(source=source, resume=True)

    def test_duplicate_json_keys_fail_closed_with_original_bytes(self):
        duplicate = b'{"success":1,"entities":{},"entities":{}}'
        with self.assertRaisesRegex(RuntimeError, "Terminal"):
            self.run_capture(events=[{"body": duplicate}])
        self.assertEqual((self.output / "raw/batch-0001/attempt-001/response.json").read_bytes(), duplicate)

    def test_identity_coverage_warning_and_statement_conflicts_fail_closed(self):
        cases = []
        body = {"success": 1, "entities": {"Q1": native_entity("Q1"), "Q2": native_entity("Q2")}}
        wrong = copy.deepcopy(body); wrong["entities"]["Q1"]["id"] = "Q9"; cases.append(wrong)
        missing = copy.deepcopy(body); del missing["entities"]["Q2"]; cases.append(missing)
        extra = copy.deepcopy(body); extra["entities"]["Q3"] = native_entity("Q3"); cases.append(extra)
        warning = copy.deepcopy(body); warning["warnings"] = {"wbgetentities": {"*": "fixture"}}; cases.append(warning)
        duplicate = copy.deepcopy(body); duplicate["entities"]["Q1"]["claims"]["P625"][1]["id"] = duplicate["entities"]["Q1"]["claims"]["P625"][0]["id"]; cases.append(duplicate)
        revision = copy.deepcopy(body); revision["entities"]["Q1"]["lastrevid"] = True; cases.append(revision)
        timestamp = copy.deepcopy(body); timestamp["entities"]["Q1"]["modified"] = "not-a-dateZ"; cases.append(timestamp)
        language = copy.deepcopy(body); language["entities"]["Q1"]["labels"]["en"]["language"] = "ko"; cases.append(language)
        for candidate in cases:
            with self.subTest(keys=list(candidate)):
                with self.assertRaises((ValueError, TypeError)):
                    W.validate_entities(candidate, ["Q1", "Q2"])

    def test_redirect_cycles_duplicates_and_foreign_mapping_rejected(self):
        for redirects in ([{"from": "Q1", "to": "Q1"}],
                          [{"from": "Q1", "to": "Q3"}, {"from": "Q1", "to": "Q3"}],
                          [{"from": "Q9", "to": "Q3"}]):
            with self.subTest(redirects=redirects):
                with self.assertRaises(ValueError):
                    W.validate_entities({"success": 1, "redirects": redirects, "entities": {"Q1": native_entity("Q1")}}, ["Q1"])

    def test_somevalue_novalue_empty_collections_and_missing_are_preserved(self):
        entity = native_entity("Q1")
        entity["labels"], entity["aliases"] = {}, {}
        entity["claims"] = {"P625": [{"id": "unknown-coord", "type": "statement", "rank": "normal",
                                     "mainsnak": {"property": "P625", "snaktype": "somevalue", "datatype": "globe-coordinate"}},
                                    {"id": "no-coord", "type": "statement", "rank": "deprecated",
                                     "mainsnak": {"property": "P625", "snaktype": "novalue", "datatype": "globe-coordinate"}}]}
        result, _ = self.run_capture(count=1, events=[{"body": {"success": 1, "entities": {"Q1": entity}}}])
        self.assertEqual(result["counts"]["P625Statements"], 2)

    def test_complete_snapshot_hash_tamper_rejected_before_network(self):
        source = self.source_manifest()
        self.run_capture(source=source)
        path = self.output / "raw/batch-0001/attempt-001/response.json"
        path.write_bytes(path.read_bytes() + b" ")
        with self.assertRaisesRegex(ValueError, "checksum"):
            self.run_capture(source=source, resume=True)

    def test_generator_checks_all_hashes_again_at_exhaustion(self):
        result, _ = self.run_capture(count=51)
        stream = W.verified_batches(self.output, result["manifestSha256"], private_root=self.private)
        first = next(stream)
        self.assertEqual(first["batch"], 1)
        request = self.output / first["requestPath"]
        request.write_bytes(request.read_bytes() + b" ")
        self.assertEqual(next(stream)["batch"], 2)
        with self.assertRaisesRegex(ValueError, "checksum"):
            next(stream)

    def test_changed_source_manifest_csv_and_counts_are_rejected(self):
        source = self.source_manifest()
        (self.source / "basic-facts.csv").write_bytes(b"ENTITY_ID\nQ9\n")
        with self.assertRaisesRegex(ValueError, "CSV differs"):
            self.run_capture(source=source)
        source = self.source_manifest()
        with self.assertRaisesRegex(ValueError, "manifest SHA"):
            self.run_capture(source=(source[0], "0" * 64))
        manifest = W.loads(source[0].read_bytes()); manifest["counts"]["candidateQIDs"] = 9
        source[0].write_bytes(W.json_bytes(manifest))
        with self.assertRaisesRegex(ValueError, "counts"):
            self.run_capture(source=(source[0], W.sha(source[0].read_bytes())))

    def test_changed_resume_scope_and_script_identity_rejected(self):
        source = self.source_manifest()
        self.run_capture(source=source)
        path = self.output / "input.json"
        original = path.read_bytes()
        changed = W.loads(original); changed["scope"]["props"] = "info"
        path.write_bytes(W.json_bytes(changed))
        with self.assertRaisesRegex(ValueError, "scope"):
            self.run_capture(source=source, resume=True)
        changed = W.loads(original); changed["scriptSha256"] = "0" * 64
        path.write_bytes(W.json_bytes(changed))
        with self.assertRaisesRegex(ValueError, "parser"):
            self.run_capture(source=source, resume=True)

    def test_private_path_and_user_agent_boundaries(self):
        for path in (Path("relative"), self.base / "outside", self.private):
            with self.assertRaises(ValueError): W.output_path(path, self.private)
        source = self.source_manifest()
        with self.assertRaisesRegex(ValueError, "user-agent"):
            W.download(*source, self.output, "python", private_root=self.private)
        self.assertFalse(self.output.exists())

    def test_close_error_keeps_native_response_and_receipt(self):
        result, _ = self.run_capture(events=[{"close_error": True}])
        self.assertEqual(result["status"], "complete")
        self.assertEqual(self.results()[0]["cleanupError"], "OSError")

    def test_source_change_during_capture_has_failure_record(self):
        source = self.source_manifest()
        def changed(ids):
            csv_path = self.source / "basic-facts.csv"
            csv_path.write_bytes(csv_path.read_bytes() + b"Q3,Changed\n")
            return {}
        with self.assertRaisesRegex(ValueError, "CSV differs"):
            self.run_capture(source=source, events=[changed])
        self.assertFalse((self.output / "manifest.json").exists())
        self.assertTrue(list((self.output / "runs").glob("*.failed.json")))

    def test_capture_lock_blocks_concurrent_mutation(self):
        self.output.mkdir()
        with W.exclusive_capture(self.output):
            with self.assertRaises(OSError):
                with W.exclusive_capture(self.output): pass

    def test_no_overwrite_and_verify_incomplete(self):
        source = self.source_manifest()
        self.run_capture(source=source)
        with self.assertRaises(FileExistsError): self.run_capture(source=source)
        (self.output / "manifest.json").unlink()
        with self.assertRaisesRegex(ValueError, "no complete"):
            self.run_capture(source=source, verify=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
