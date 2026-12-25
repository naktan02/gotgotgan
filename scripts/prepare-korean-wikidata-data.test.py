#!/usr/bin/env python3
"""Offline native capture-to-CSV proof, including failures after partial output."""

import copy
import csv
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch


sys.dont_write_bytecode = True


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(filename))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


P = load("wikidata_prepare", "prepare-korean-wikidata-data.py")
F = load("wikidata_capture_fixtures", "download-korean-wikidata-data.test.py")


class PreparationFixtures(unittest.TestCase):
    def setUp(self):
        self.capture = F.CaptureFixtures()
        self.capture.setUp()
        self.addCleanup(self.capture.doCleanups)
        self.prepared_root = self.capture.base / "prepared"
        self.prepared_root.mkdir()
        self.output = self.prepared_root / "observation"

    def prepare(self, captured, **kwargs):
        return P.prepare_korean_wikidata_data(
            snapshot=self.capture.output, expected_receipt_sha256=captured["manifestSha256"],
            output=self.output, private_root=self.prepared_root,
            snapshot_private_root=self.capture.private, **kwargs,
        )

    def verify(self, prepared):
        return P.verify_prepared(prepared["receiptPath"], prepared["receiptSha256"],
                                 private_root=self.prepared_root, snapshot_private_root=self.capture.private)

    def rows(self):
        with (self.output / "snapshot.csv").open(encoding="utf-8", newline="") as stream:
            return list(csv.DictReader(stream))

    def assert_failed(self, rows=None):
        self.assertFalse((self.output / "receipt.json").exists())
        self.assertFalse((self.output / "snapshot.csv").exists())
        self.assertTrue((self.output / "snapshot.csv.part").is_file())
        failed = json.loads((self.output / "failed.json").read_text(encoding="utf-8"))
        self.assertEqual(failed["status"], "failed")
        self.assertTrue(failed["sourceSnapshotRetained"])
        if rows is not None:
            self.assertEqual(failed["counts"]["csvRows"], rows)

    def rewrite_prepared(self, rows=None, mutate_receipt=None):
        receipt_path = self.output / "receipt.json"
        receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
        if rows is not None:
            with (self.output / "snapshot.csv").open("w", encoding="utf-8", newline="") as stream:
                writer = csv.DictWriter(stream, fieldnames=P.HEADERS, lineterminator="\n")
                writer.writeheader()
                writer.writerows(rows)
            digest = P.digest_file(self.output / "snapshot.csv")
            receipt.update(csvSha256=digest["sha256"], csvBytes=digest["bytes"])
        if mutate_receipt:
            mutate_receipt(receipt)
        receipt_path.write_text(P.compact(receipt) + "\n", encoding="utf-8")
        return {"receiptPath": str(receipt_path), "receiptSha256": P.digest_file(receipt_path)["sha256"]}

    def test_full_claims_unknown_attributes_and_all_nine_fields_roundtrip(self):
        native = F.native_entity("Q1")
        native["labels"]["ko"] = {"language": "ko", "value": "전체 원문 시설"}
        native["claims"]["P969"] = [
            {"id": "opaque/address/$1", "type": "statement", "rank": "deprecated",
             "mainsnak": F.value_snak("P969", "오래된 주소", "string", "string"),
             "qualifiers": {"P518": [F.value_snak("P518", F.item_value("Q1"))]},
             "references": copy.deepcopy(native["claims"]["P625"][0]["references"])}]
        native["unknownNativeAttribute"] = {"opaque": [0, False, None, "keep verbatim values"]}
        captured, network = self.capture.run_capture(count=1, events=[{"body": {"success": 1, "entities": {"Q1": native}}}])
        prepared = self.prepare(captured)
        rows = self.rows()
        self.assertEqual(list(rows[0]), list(P.HEADERS))
        self.assertEqual(len(rows[0]), 9)
        self.assertEqual(json.loads(rows[0]["NATIVE_ENTITY_JSON"]), native)
        self.assertEqual(rows[0]["NATIVE_ENTITY_SHA256"], hashlib.sha256(rows[0]["NATIVE_ENTITY_JSON"].encode()).hexdigest())
        self.assertEqual(rows[0]["REQUESTED_IDS"], '["Q1"]')
        response = self.capture.output / "raw/batch-0001/attempt-001/response.json"
        self.assertEqual(rows[0]["SOURCE_RESPONSE_SHA256"], F.W.sha(response.read_bytes()))
        self.assertEqual(rows[0]["SOURCE_RESPONSE_REF"], "raw/batch-0001/attempt-001/response.json#entities.Q1")
        self.assertEqual(len(network.requests), 1)
        verified = self.verify(prepared)
        self.assertEqual(verified["csvRows"], 1)
        self.assertTrue(verified["verification"]["generatorExhausted"])
        self.assertFalse(verified["adoptedPlaceFactsDerived"])
        self.assertEqual(verified["sourceScope"]["languageScope"], ["ko", "en"])

    def test_same_batch_redirects_deduplicate_and_missing_native_entity_is_preserved(self):
        redirects = [{"from": "Q1", "to": "Q4"}, {"from": "Q2", "to": "Q4"}]
        missing = {"id": "Q3", "missing": True, "unknownFlag": "retained"}
        body = {"success": 1, "redirects": redirects, "entities": {"Q4": F.native_entity("Q4"), "Q3": missing}}
        captured, _ = self.capture.run_capture(count=3, events=[{"body": body}])
        prepared = self.prepare(captured)
        rows = {row["ENTITY_ID"]: row for row in self.rows()}
        self.assertEqual(len(rows), 2)
        self.assertEqual(json.loads(rows["Q4"]["REQUESTED_IDS"]), ["Q1", "Q2"])
        self.assertEqual(json.loads(rows["Q4"]["REDIRECTS_JSON"]), redirects)
        self.assertEqual(json.loads(rows["Q3"]["NATIVE_ENTITY_JSON"]), missing)
        receipt = self.verify(prepared)
        self.assertEqual(receipt["counts"]["requestedIds"], 3)
        self.assertEqual(receipt["counts"]["unavailableEntityObservations"], 1)

    def test_redirect_chain_and_legacy_empty_collections_remain_native(self):
        native = F.native_entity("Q4")
        native.update(labels=[], aliases=[], claims=[])
        redirects = [{"from": "Q1", "to": "Q3"}, {"from": "Q3", "to": "Q4"}]
        body = {"success": 1, "redirects": redirects, "entities": {"Q4": native}}
        captured, _ = self.capture.run_capture(count=1, events=[{"body": body}])
        prepared = self.prepare(captured)
        self.assertEqual(json.loads(self.rows()[0]["NATIVE_ENTITY_JSON"]), native)
        self.assertEqual(json.loads(self.rows()[0]["REDIRECTS_JSON"]), redirects)
        self.verify(prepared)

    def test_cross_batch_same_revision_is_a_separate_observation(self):
        second = {"body": {"success": 1, "redirects": [{"from": "Q51", "to": "Q1"}],
                           "entities": {"Q1": F.native_entity("Q1")}}}
        captured, _ = self.capture.run_capture(count=51, events=[{}, second])
        prepared = self.prepare(captured)
        rows = [row for row in self.rows() if row["ENTITY_ID"] == "Q1"]
        self.assertEqual(len(rows), 2)
        self.assertNotEqual(rows[0]["SOURCE_RESPONSE_REF"], rows[1]["SOURCE_RESPONSE_REF"])
        self.assertEqual(rows[0]["NATIVE_ENTITY_SHA256"], rows[1]["NATIVE_ENTITY_SHA256"])
        receipt = self.verify(prepared)
        self.assertEqual(receipt["counts"]["csvRows"], 51)
        self.assertEqual(receipt["counts"]["uniqueResolvedEntities"], 50)
        self.assertEqual(receipt["counts"]["duplicateResolvedEntityObservations"], 1)
        self.assertEqual(receipt["counts"]["duplicateResolvedEntityRevisionObservations"], 1)

    def test_cross_batch_revision_and_same_revision_content_conflicts_are_preserved(self):
        for revision in (101, 102):
            with self.subTest(revision=revision):
                self.capture.output = self.capture.private / ("snapshot-" + str(revision))
                self.output = self.prepared_root / ("prepared-" + str(revision))
                native = F.native_entity("Q1", revision)
                native["unknownNativeAttribute"] = {"responseSpecific": True}
                second = {"body": {"success": 1, "redirects": [{"from": "Q51", "to": "Q1"}], "entities": {"Q1": native}}}
                captured, _ = self.capture.run_capture(count=51, events=[{}, second])
                receipt = self.verify(self.prepare(captured))
                self.assertEqual(len([row for row in self.rows() if row["ENTITY_ID"] == "Q1"]), 2)
                self.assertEqual(bool(receipt["conflictingResolvedEntityRevisionObservations"]), revision == 101)
                self.assertEqual(receipt["counts"]["duplicateResolvedEntityRevisionObservations"], int(revision == 101))

    def test_repeated_unavailable_entities_keep_arbitrary_native_revision_attribute(self):
        missing = {"id": "Q1", "missing": True, "lastrevid": {"opaque": [None, False]}}

        def first(ids):
            entities = {qid: F.native_entity(qid) for qid in ids}
            entities["Q1"] = missing
            return {"body": {"success": 1, "entities": entities}}

        second = {"body": {"success": 1, "redirects": [{"from": "Q51", "to": "Q1"}], "entities": {"Q1": missing}}}
        captured, _ = self.capture.run_capture(count=51, events=[first, second])
        prepared = self.prepare(captured)
        raw = [json.loads(row["NATIVE_ENTITY_JSON"]) for row in self.rows() if row["ENTITY_ID"] == "Q1"]
        self.assertEqual(raw, [missing, missing])
        receipt = self.verify(prepared)
        self.assertEqual(receipt["counts"]["unavailableEntityObservations"], 2)
        self.assertEqual(receipt["counts"]["duplicateResolvedEntityRevisionObservations"], 1)

    def test_default_character_cap_keeps_source_and_fails_without_complete_output(self):
        native = F.native_entity("Q1")
        native["opaqueLargeAttribute"] = "x" * (P.DEFAULT_CSV_FIELD_MAX_CHARACTERS + 1)
        captured, _ = self.capture.run_capture(count=1, events=[{"body": {"success": 1, "entities": {"Q1": native}}}])
        response = self.capture.output / "raw/batch-0001/attempt-001/response.json"
        source_sha = P.digest_file(response)
        with self.assertRaisesRegex(ValueError, "NATIVE_ENTITY_JSON exceeds 1000000"):
            self.prepare(captured)
        self.assert_failed(rows=0)
        self.assertEqual(P.digest_file(response), source_sha)

    def test_explicit_character_cap_is_bound_to_verifiable_receipt(self):
        captured, _ = self.capture.run_capture(count=1)
        prepared = self.prepare(captured, csv_field_max_characters=5000)
        self.assertEqual(self.verify(prepared)["csvFieldMaxCharacters"], 5000)

    def test_supplementary_unicode_cap_matches_node_utf16_length(self):
        native = F.native_entity("Q1")
        native["opaqueNativeUnicode"] = "😀" * 20
        captured, _ = self.capture.run_capture(count=1, events=[{"body": {"success": 1, "entities": {"Q1": native}}}])
        text = P.compact(native)
        units = len(text.encode("utf-16-le")) // 2
        self.assertGreater(units, len(text))
        with self.assertRaisesRegex(ValueError, "UTF-16 code units"):
            self.prepare(captured, csv_field_max_characters=units - 1)
        self.assert_failed(rows=0)
        self.output = self.prepared_root / "exact-unicode-boundary"
        prepared = self.prepare(captured, csv_field_max_characters=units)
        self.assertEqual(json.loads(self.rows()[0]["NATIVE_ENTITY_JSON"]), native)
        self.assertEqual(self.verify(prepared)["csvFieldLengthUnit"], "utf-16-code-units")

    def test_source_csv_and_raw_response_tampering_prevent_completion(self):
        for target in ("cohort", "response"):
            with self.subTest(target=target):
                self.capture.output = self.capture.private / ("snapshot-" + target)
                self.output = self.prepared_root / ("prepared-" + target)
                captured, _ = self.capture.run_capture(count=1)
                source = self.capture.source / "basic-facts.csv" if target == "cohort" else \
                    self.capture.output / "raw/batch-0001/attempt-001/response.json"
                source.write_bytes(source.read_bytes() + b" ")
                with self.assertRaises(ValueError):
                    self.prepare(captured)
                self.assert_failed(rows=0)

    def test_malformed_and_duplicate_key_native_source_cannot_complete(self):
        for data in (b'{"entities":', b'{"success":1,"entities":{},"entities":{}}'):
            with self.subTest(data=data):
                self.output = self.prepared_root / ("prepared-" + str(len(data)))
                self.capture.output = self.capture.private / ("snapshot-" + str(len(data)))
                captured, _ = self.capture.run_capture(count=1)
                response = self.capture.output / "raw/batch-0001/attempt-001/response.json"
                response.write_bytes(data)
                with self.assertRaises(ValueError):
                    self.prepare(captured)
                self.assert_failed(rows=0)

    def test_redirect_loops_no_resolution_and_unexpected_entities_cannot_complete(self):
        captured, _ = self.capture.run_capture(count=1)
        original = P.collector.verified_batches
        for issue in ("no-resolution", "extra-entity", "redirect-loop", "duplicate-redirect"):
            with self.subTest(issue=issue):
                self.output = self.prepared_root / issue

                def corrupted_batches(*args, **kwargs):
                    for batch in original(*args, **kwargs):
                        body = {"success": 1, "entities": batch["entities"]}
                        if issue == "no-resolution":
                            body["entities"] = {}
                        elif issue == "extra-entity":
                            body["entities"] = dict(body["entities"], Q2=F.native_entity("Q2"))
                        elif issue == "redirect-loop":
                            body["redirects"] = [{"from": "Q1", "to": "Q2"}, {"from": "Q2", "to": "Q1"}]
                        else:
                            body["redirects"] = [{"from": "Q1", "to": "Q2"}, {"from": "Q1", "to": "Q2"}]
                        P.collector.validate_entities(body, batch["requestedIDs"])
                        yield batch

                with patch.object(P.collector, "verified_batches", corrupted_batches), self.assertRaises(ValueError):
                    self.prepare(captured)
                self.assert_failed(rows=0)

    def test_generator_late_failure_preserves_partial_rows(self):
        captured, _ = self.capture.run_capture(count=2)
        original = P.collector.verified_batches

        def late_failure(*args, **kwargs):
            yield from original(*args, **kwargs)
            raise ValueError("Fixture failure after the final yielded batch")

        with patch.object(P.collector, "verified_batches", late_failure), self.assertRaisesRegex(ValueError, "final yielded"):
            self.prepare(captured)
        self.assert_failed(rows=2)

    def test_generator_completion_source_hash_change_preserves_partial_rows(self):
        captured, _ = self.capture.run_capture(count=2)
        original = P.collector.verified_batches

        def changed_source(*args, **kwargs):
            for batch in original(*args, **kwargs):
                yield batch
                cohort = self.capture.source / "basic-facts.csv"
                cohort.write_bytes(cohort.read_bytes() + b" ")

        with patch.object(P.collector, "verified_batches", changed_source), self.assertRaises(ValueError):
            self.prepare(captured)
        self.assert_failed(rows=2)

    def test_wrong_receipt_hash_and_reused_output_never_replace_artifacts(self):
        captured, _ = self.capture.run_capture(count=1)
        wrong = dict(captured, manifestSha256="0" * 64)
        with self.assertRaisesRegex(ValueError, "receipt SHA256"):
            self.prepare(wrong)
        self.assertFalse(self.output.exists())
        prepared = self.prepare(captured)
        before = P.digest_file(self.output / "receipt.json")
        with self.assertRaises(FileExistsError):
            self.prepare(captured)
        self.assertEqual(P.digest_file(self.output / "receipt.json"), before)
        self.verify(prepared)

    def test_verifier_rejects_changed_native_json_even_with_rebound_csv_hash(self):
        captured, _ = self.capture.run_capture(count=1)
        self.prepare(captured)
        rows = self.rows()
        native = json.loads(rows[0]["NATIVE_ENTITY_JSON"])
        native["claims"]["P625"] = native["claims"]["P625"][:1]
        rows[0]["NATIVE_ENTITY_JSON"] = P.compact(native)
        rows[0]["NATIVE_ENTITY_SHA256"] = F.W.sha(rows[0]["NATIVE_ENTITY_JSON"].encode())
        changed = self.rewrite_prepared(rows=rows)
        with self.assertRaisesRegex(ValueError, "row differs"):
            self.verify(changed)

    def test_verifier_rejects_wrong_ref_end_time_ids_redirects_missing_or_extra_rows(self):
        captured, _ = self.capture.run_capture(count=1)
        self.prepare(captured)
        baseline = self.rows()
        variants = []
        for field in ("SOURCE_RESPONSE_REF", "SOURCE_RESPONSE_SHA256", "SOURCE_OBSERVED_AT", "REQUESTED_IDS", "REDIRECTS_JSON"):
            changed = copy.deepcopy(baseline)
            changed[0][field] += "bad"
            variants.append((field, changed))
        variants.extend((('missing-row', []), ('extra-row', baseline + baseline)))
        for field, changed in variants:
            with self.subTest(field=field):
                prepared = self.rewrite_prepared(rows=changed)
                with self.assertRaisesRegex(ValueError, "row differs|extra rows"):
                    self.verify(prepared)

    def test_verifier_rejects_changed_counts_and_parser_identities(self):
        captured, _ = self.capture.run_capture(count=1)
        self.prepare(captured)
        receipt_bytes = (self.output / "receipt.json").read_bytes()
        for field in ("counts", "parserScriptSha256", "collectorScriptSha256", "sourceReceiptSha256", "sourceScope"):
            with self.subTest(field=field):
                (self.output / "receipt.json").write_bytes(receipt_bytes)

                def change(receipt):
                    if field == "counts":
                        receipt["counts"]["csvRows"] += 1
                    elif field == "sourceScope":
                        receipt[field]["languageScope"] = ["en"]
                    else:
                        receipt[field] = "0" * 64

                changed = self.rewrite_prepared(mutate_receipt=change)
                with self.assertRaises(ValueError):
                    self.verify(changed)

    def test_verifier_completion_fails_when_source_mutates_after_last_row(self):
        captured, _ = self.capture.run_capture(count=2)
        prepared = self.prepare(captured)
        original = P.collector.verified_batches

        def changed_source(*args, **kwargs):
            for batch in original(*args, **kwargs):
                yield batch
                response = self.capture.output / batch["responsePath"]
                response.write_bytes(response.read_bytes() + b" ")

        with patch.object(P.collector, "verified_batches", changed_source), self.assertRaises(ValueError):
            self.verify(prepared)

    def test_private_output_boundary_and_invalid_limit_are_rejected(self):
        captured, _ = self.capture.run_capture(count=1)
        self.output = self.capture.base / "public-output"
        with self.assertRaisesRegex(ValueError, "new child"):
            self.prepare(captured)
        self.assertFalse(self.output.exists())
        self.output = self.prepared_root / "observation"
        for invalid in (True, 0, -1):
            with self.subTest(limit=invalid), self.assertRaises(ValueError):
                self.prepare(captured, csv_field_max_characters=invalid)


if __name__ == "__main__":
    unittest.main()
