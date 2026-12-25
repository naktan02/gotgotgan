#!/usr/bin/env python3
"""Preserve verified Wikidata native entities in private CSV; do not select place facts."""

from __future__ import annotations

import argparse
from collections import Counter
import csv
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import uuid


sys.dont_write_bytecode = True
COLLECTOR_PATH = Path(__file__).with_name("download-korean-wikidata-data.py")
SPEC = importlib.util.spec_from_file_location("wikidata_native_collector", COLLECTOR_PATH)
collector = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(collector)
PARSER_VERSION = "korean-wikidata-native-prepare.v1"
NATIVE_SCHEMA = "wikidata-native-entity.v1"
VERIFICATION = {"generatorExhausted": True, "requestedInventoryExact": True,
                "nativeReplayComplete": True, "sourceAllFilesVerified": True,
                "completionHashesVerified": True, "globalAtomicSnapshot": False,
                "databaseWritten": False, "adoptedPlaceFactsDerived": False}
PARSER_SCRIPT_SHA256 = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
PRIVATE_ROOT = Path(__file__).resolve().parent.parent / ".runtime/korean-catalog/wikidata-native-prepared"
DEFAULT_CSV_FIELD_MAX_CHARACTERS = 1_000_000
HEADERS = (
    "WIKIDATA_NATIVE_SCHEMA", "ENTITY_ID", "NATIVE_ENTITY_JSON", "NATIVE_ENTITY_SHA256",
    "SOURCE_RESPONSE_REF", "SOURCE_RESPONSE_SHA256", "SOURCE_OBSERVED_AT",
    "REQUESTED_IDS", "REDIRECTS_JSON",
)


def compact(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def now():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def digest_file(path):
    digest = hashlib.sha256()
    size = 0
    with path.open("rb") as stream:
        while block := stream.read(1024 * 1024):
            digest.update(block)
            size += len(block)
    return {"sha256": digest.hexdigest(), "bytes": size}


def private_output(value, private_root):
    path = Path(value)
    if not path.is_absolute() or not Path(private_root).is_absolute():
        raise ValueError("Output and its private root must be absolute")
    for parent in (path, *path.parents):
        if parent.exists() and (parent.is_symlink() or getattr(parent.stat(), "st_file_attributes", 0) & 0x400):
            raise ValueError("Output must not traverse a symlink or reparse point")
    resolved, root = path.resolve(), Path(private_root).resolve()
    if resolved == root or not resolved.is_relative_to(root):
        raise ValueError("Output must be a new child of wikidata-native-prepared")
    return resolved


def write_json_exclusive(path, value):
    with path.open("xb") as stream:
        stream.write((compact(value) + "\n").encode("utf-8"))
        stream.flush()
        os.fsync(stream.fileno())


def publish_exclusive(part, destination):
    # Same-directory hard linking publishes a complete file and refuses replacement.
    os.link(part, destination)
    part.unlink()


def entity_rows(batch, field_max_characters):
    """Group only the collector's verified resolution; preserve all native attributes."""
    groups = {}
    coverage = batch["coverage"]
    if [item["requestedId"] for item in coverage] != batch["requestedIDs"] \
            or len(set(batch["requestedIDs"])) != len(batch["requestedIDs"]):
        raise ValueError("Verified batch requested coverage is inconsistent")
    for item in coverage:
        groups.setdefault(item["resolvedId"], []).append(item["requestedId"])
    if set(groups) != set(batch["entities"]):
        raise ValueError("Verified batch contains unresolved or unexpected native entities")
    redirects_json = compact(batch["redirects"])
    for entity_id, native in batch["entities"].items():
        if not isinstance(native, dict) or native.get("id") != entity_id:
            raise ValueError("Verified batch native identity is inconsistent")
        native_json = compact(native)
        row = {
            "WIKIDATA_NATIVE_SCHEMA": NATIVE_SCHEMA,
            "ENTITY_ID": native["id"],
            "NATIVE_ENTITY_JSON": native_json,
            "NATIVE_ENTITY_SHA256": hashlib.sha256(native_json.encode("utf-8")).hexdigest(),
            "SOURCE_RESPONSE_REF": batch["responsePath"] + "#entities." + entity_id,
            "SOURCE_RESPONSE_SHA256": batch["responseSha256"],
            "SOURCE_OBSERVED_AT": batch["endedAt"],
            "REQUESTED_IDS": compact(groups[entity_id]),
            "REDIRECTS_JSON": redirects_json,
        }
        for field, value in row.items():
            if len(value.encode("utf-16-le")) // 2 > field_max_characters:
                raise ValueError(f"CSV field {field} exceeds {field_max_characters} UTF-16 code units; native source retained")
        yield row, native


def record_observation(counts, observations, batch, row, native, statuses):
    counts["csvRows"] += 1
    counts["requestedIds"] += len(json.loads(row["REQUESTED_IDS"]))
    counts[("available" if statuses[row["ENTITY_ID"]] == "available" else "unavailable")
           + "EntityObservations"] += 1
    observations.setdefault(row["ENTITY_ID"], []).append({
        "batch": batch["batch"], "csvRow": counts["csvRows"] + 1,
        "lastrevid": native.get("lastrevid"), "nativeEntitySha256": row["NATIVE_ENTITY_SHA256"],
        "sourceResponseRef": row["SOURCE_RESPONSE_REF"],
    })


def observation_summary(counts, observations):
    counts["uniqueResolvedEntities"] = len(observations)
    counts["duplicateResolvedEntityObservations"] = 0
    counts["duplicateResolvedEntityRevisionObservations"] = 0
    duplicate = {qid: records for qid, records in observations.items() if len(records) > 1}
    revision_duplicates, conflicts = {}, {}
    for qid, records in duplicate.items():
        counts["duplicateResolvedEntityObservations"] += len(records) - 1
        revisions = {}
        for record in records:
            revisions.setdefault(compact(record["lastrevid"]), []).append(record)
        for revision, repeated in revisions.items():
            if len(repeated) > 1:
                key = qid + "@" + revision
                revision_duplicates[key] = repeated
                counts["duplicateResolvedEntityRevisionObservations"] += len(repeated) - 1
                if len({item["nativeEntitySha256"] for item in repeated}) > 1:
                    conflicts[key] = repeated
    return {"counts": dict(counts), "duplicateResolvedEntities": duplicate,
            "duplicateResolvedEntityRevisions": revision_duplicates,
            "conflictingResolvedEntityRevisionObservations": conflicts}


def prepare_korean_wikidata_data(*, snapshot, expected_receipt_sha256, output=None,
                               csv_field_max_characters=DEFAULT_CSV_FIELD_MAX_CHARACTERS,
                               private_root=PRIVATE_ROOT, snapshot_private_root=collector.PRIVATE_ROOT):
    if not isinstance(expected_receipt_sha256, str) or not re.fullmatch(r"[a-f0-9]{64}", expected_receipt_sha256):
        raise ValueError("An explicit lowercase SHA256 of the completed source receipt is required")
    if isinstance(csv_field_max_characters, bool) or not isinstance(csv_field_max_characters, int) \
            or csv_field_max_characters < 1:
        raise ValueError("CSV field character limit must be a positive integer")
    snapshot_path = collector.output_path(snapshot, snapshot_private_root)
    source_receipt_path = snapshot_path / "manifest.json"
    source_bytes = source_receipt_path.read_bytes()
    if hashlib.sha256(source_bytes).hexdigest() != expected_receipt_sha256:
        raise ValueError("Source receipt SHA256 differs from the explicit expected value")
    source = collector.loads(source_bytes)
    if source.get("status") != "complete" or source.get("version") != collector.VERSION \
            or source.get("sourceKey") != "kr-wikidata":
        raise ValueError("A complete Wikidata native download receipt is required")
    collector_sha = digest_file(COLLECTOR_PATH)["sha256"]
    if collector_sha != source.get("scriptSha256"):
        raise ValueError("Collector script differs from the captured source parser")
    if digest_file(Path(__file__))["sha256"] != PARSER_SCRIPT_SHA256:
        raise ValueError("Preparation script changed after loading")
    output = output or Path(private_root) / (now().replace(":", "-") + "-" + str(uuid.uuid4()))
    directory = private_output(output, private_root)
    directory.mkdir(parents=True, exist_ok=False)
    receipt = {
        "schemaVersion": PARSER_VERSION, "status": "incomplete", "sourceKey": "kr-wikidata",
        "parserVersion": PARSER_VERSION, "parserScriptSha256": PARSER_SCRIPT_SHA256,
        "preparedAt": now(), "sourceReceiptPath": str(source_receipt_path),
        "sourceReceiptSha256": expected_receipt_sha256, "collectorScriptPath": str(COLLECTOR_PATH),
        "collectorScriptSha256": collector_sha, "sourceInputSha256": source["inputSha256"],
        "sourceScope": source["scope"], "nativeSchema": NATIVE_SCHEMA,
        "fieldNames": list(HEADERS), "csvFieldMaxCharacters": csv_field_max_characters,
        "csvFieldLengthUnit": "utf-16-code-units",
        "adoptedPlaceFactsDerived": False,
    }
    write_json_exclusive(directory / "incomplete.json", receipt)
    part = directory / "snapshot.csv.part"
    counts = Counter(csvRows=0, successfulBatches=0, requestedIds=0,
                     availableEntityObservations=0, unavailableEntityObservations=0)
    observations = {}
    phase = "verified-native-replay"
    try:
        with part.open("x", encoding="utf-8", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=HEADERS, lineterminator="\n")
            writer.writeheader()
            for batch in collector.verified_batches(snapshot_path, expected_receipt_sha256,
                                                    private_root=snapshot_private_root):
                statuses = {entry["resolvedId"]: entry["status"] for entry in batch["coverage"]}
                for row, native in entity_rows(batch, csv_field_max_characters):
                    writer.writerow(row)
                    record_observation(counts, observations, batch, row, native, statuses)
                counts["successfulBatches"] += 1
            # Exhaustion runs the collector's final receipt/source/script/all-file checks.
            stream.flush()
            os.fsync(stream.fileno())
        phase = "completion-boundaries"
        if counts["requestedIds"] != source["counts"]["requestedQids"] \
                or counts["successfulBatches"] != source["counts"]["successfulBatches"]:
            raise ValueError("Prepared coverage differs from the completed source receipt")
        if digest_file(source_receipt_path)["sha256"] != expected_receipt_sha256:
            raise ValueError("Source receipt changed during preparation")
        if digest_file(COLLECTOR_PATH)["sha256"] != collector_sha:
            raise ValueError("Collector script changed during preparation")
        if digest_file(Path(__file__))["sha256"] != PARSER_SCRIPT_SHA256:
            raise ValueError("Preparation script changed during preparation")
        summary = observation_summary(counts, observations)
        csv_digest = digest_file(part)
        receipt.update(
            status="complete", completedAt=now(), csvPath="snapshot.csv", csvRows=counts["csvRows"],
            csvBytes=csv_digest["bytes"], csvSha256=csv_digest["sha256"], **summary,
            verification=VERIFICATION,
        )
        phase = "exclusive-publication"
        write_json_exclusive(directory / "receipt.json.part", receipt)
        publish_exclusive(part, directory / "snapshot.csv")
        publish_exclusive(directory / "receipt.json.part", directory / "receipt.json")
        return {"directory": str(directory), "csvPath": str(directory / "snapshot.csv"),
                "receiptPath": str(directory / "receipt.json"),
                "receiptSha256": digest_file(directory / "receipt.json")["sha256"], "counts": dict(counts)}
    except (Exception, KeyboardInterrupt) as error:
        failure = dict(receipt, status="failed", failedAt=now(), phase=phase, counts=dict(counts),
                       errorType=type(error).__name__, errorMessage=str(error)[:2048], partialCsvPath=part.name,
                       sourceSnapshotRetained=True)
        write_json_exclusive(directory / "failed.json", failure)
        raise


def verify_prepared(receipt_path, expected_receipt_sha256, *, private_root=PRIVATE_ROOT,
                    snapshot_private_root=collector.PRIVATE_ROOT):
    """Read-only whole-CSV proof against the exhausted native snapshot verifier."""
    receipt_path = Path(receipt_path)
    directory = private_output(receipt_path.parent, private_root)
    if receipt_path.name != "receipt.json" or not receipt_path.is_file() or receipt_path.is_symlink() \
            or getattr(receipt_path.stat(), "st_file_attributes", 0) & 0x400:
        raise ValueError("A regular private completed receipt.json is required")
    initial = digest_file(receipt_path)
    if initial["sha256"] != expected_receipt_sha256:
        raise ValueError("Prepared receipt SHA256 differs from the expected value")
    receipt = collector.loads(receipt_path.read_bytes())
    if receipt.get("status") != "complete" or receipt.get("schemaVersion") != PARSER_VERSION \
            or receipt.get("parserVersion") != PARSER_VERSION or receipt.get("sourceKey") != "kr-wikidata" \
            or receipt.get("nativeSchema") != NATIVE_SCHEMA or receipt.get("fieldNames") != list(HEADERS) \
            or receipt.get("csvFieldLengthUnit") != "utf-16-code-units" \
            or receipt.get("csvPath") != "snapshot.csv" or receipt.get("adoptedPlaceFactsDerived") is not False \
            or receipt.get("verification") != VERIFICATION:
        raise ValueError("Prepared native receipt contract is invalid")
    limit = receipt.get("csvFieldMaxCharacters")
    if isinstance(limit, bool) or not isinstance(limit, int) or limit < 1:
        raise ValueError("Prepared CSV character limit is invalid")
    script_sha = digest_file(Path(__file__))["sha256"]
    collector_sha = digest_file(COLLECTOR_PATH)["sha256"]
    if receipt.get("parserScriptSha256") != script_sha or script_sha != PARSER_SCRIPT_SHA256 \
            or receipt.get("collectorScriptSha256") != collector_sha \
            or Path(receipt.get("collectorScriptPath", "")).resolve() != COLLECTOR_PATH.resolve():
        raise ValueError("Preparation or collector script changed from the observed parser")
    source_receipt_path = Path(receipt["sourceReceiptPath"])
    snapshot_path = collector.output_path(source_receipt_path.parent, snapshot_private_root)
    if source_receipt_path.name != "manifest.json" \
            or digest_file(source_receipt_path)["sha256"] != receipt["sourceReceiptSha256"]:
        raise ValueError("Prepared source receipt identity changed")
    source = collector.loads(source_receipt_path.read_bytes())
    if source.get("scope") != receipt["sourceScope"] or source.get("inputSha256") != receipt["sourceInputSha256"]:
        raise ValueError("Prepared source capture scope or input identity changed")
    csv_path = directory / "snapshot.csv"
    if not csv_path.is_file() or csv_path.is_symlink() or getattr(csv_path.stat(), "st_file_attributes", 0) & 0x400:
        raise ValueError("Prepared CSV must be a regular private file")
    csv_digest = digest_file(csv_path)
    if csv_digest != {"sha256": receipt["csvSha256"], "bytes": receipt["csvBytes"]}:
        raise ValueError("Prepared CSV SHA256 or size differs from the receipt")
    counts = Counter(csvRows=0, successfulBatches=0, requestedIds=0,
                     availableEntityObservations=0, unavailableEntityObservations=0)
    observations = {}
    old_limit = csv.field_size_limit()
    try:
        csv.field_size_limit(limit)
        with csv_path.open("r", encoding="utf-8", newline="") as stream:
            reader = csv.DictReader(stream, strict=True)
            if reader.fieldnames != list(HEADERS):
                raise ValueError("Prepared CSV must contain exactly the nine native fields")
            for batch in collector.verified_batches(snapshot_path, receipt["sourceReceiptSha256"],
                                                    private_root=snapshot_private_root):
                statuses = {entry["resolvedId"]: entry["status"] for entry in batch["coverage"]}
                for expected, native in entity_rows(batch, limit):
                    actual = next(reader, None)
                    if actual != expected:
                        raise ValueError("Prepared CSV row differs from the verified native response")
                    record_observation(counts, observations, batch, expected, native, statuses)
                counts["successfulBatches"] += 1
            if next(reader, None) is not None:
                raise ValueError("Prepared CSV contains unexpected extra rows")
    finally:
        csv.field_size_limit(old_limit)
    summary = observation_summary(counts, observations)
    if counts["requestedIds"] != source["counts"]["requestedQids"] \
            or counts["successfulBatches"] != source["counts"]["successfulBatches"] \
            or counts["csvRows"] != receipt["csvRows"] \
            or any(receipt.get(key) != value for key, value in summary.items()):
        raise ValueError("Prepared counts or repeated observations differ from the native replay")
    if digest_file(receipt_path) != initial or digest_file(csv_path) != csv_digest \
            or digest_file(source_receipt_path)["sha256"] != receipt["sourceReceiptSha256"] \
            or digest_file(Path(__file__))["sha256"] != script_sha \
            or digest_file(COLLECTOR_PATH)["sha256"] != collector_sha:
        raise ValueError("Prepared proof inputs changed during verification")
    return receipt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", required=True, help="Absolute completed private native download directory")
    parser.add_argument("--receipt-sha256", required=True, help="Explicit SHA256 of snapshot manifest.json")
    parser.add_argument("--output", help="New absolute child directory under private wikidata-native-prepared")
    parser.add_argument("--csv-field-max-characters", type=int, default=DEFAULT_CSV_FIELD_MAX_CHARACTERS,
                        help="CSV field UTF-16 code-unit cap, matching the Node CSV parser")
    arguments = parser.parse_args()
    try:
        result = prepare_korean_wikidata_data(snapshot=arguments.snapshot,
                                             expected_receipt_sha256=arguments.receipt_sha256,
                                             output=arguments.output,
                                             csv_field_max_characters=arguments.csv_field_max_characters)
    except (Exception, KeyboardInterrupt):
        print("Wikidata preparation failed; inspect the private failed receipt. No complete artifact is authorized.",
              file=sys.stderr)
        return 1
    print(compact(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
