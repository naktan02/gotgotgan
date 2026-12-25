#!/usr/bin/env python3
"""Faithful XML-to-PBF fixtures for the private OSM preparation boundary."""

import csv
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import osmium
from shapely.geometry import Point, shape


SCRIPT = Path(__file__).with_name("prepare-korean-osm-data.py")
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("prepare_korean_osm", SCRIPT)
prepare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prepare)
TIMESTAMP = "2026-09-30T20:22:42Z"
ATTRS = 'version="1" timestamp="2026-09-29T12:00:00Z" visible="true"'


def node(identifier, x, y, tags=""):
    return f'<node id="{identifier}" lon="{x}" lat="{y}" {ATTRS}>{tags}</node>'


def tag(key, value):
    return f'<tag k="{key}" v="{value}"/>'


def way(identifier, refs, tags=""):
    return f'<way id="{identifier}" {ATTRS}>' + "".join(f'<nd ref="{ref}"/>' for ref in refs) + tags + '</way>'


def fixture_xml():
    points = [
        node(1, 126.9, 37.5, tag("name", "테스트 카페") + tag("name:ko", "한국 카페") + tag("name:en", "Korean Cafe") + tag("amenity", "cafe") + tag("addr:full", "서울특별시 테스트로 1") + tag("phone", "+82-private-fixture")),
        node(2, 126.91, 37.51, tag("name", "갤러리") + tag("tourism", "gallery") + tag("addr:state", "서울") + tag("addr:city", "중구") + tag("addr:street", "테스트로") + tag("addr:housenumber", "2") + tag("addr:floor", "3")),
        node(3, 126.92, 37.52, tag("name", "서울") + tag("place", "city")),
        node(4, 126.93, 37.53, tag("name", "외국 표기 시설") + tag("shop", "books") + tag("addr:country", "JP")),
        node(5, 126.94, 37.54, tag("name", "옛 카페") + tag("disused:amenity", "cafe")),
    ]
    for identifier, x, y in [
        (100, 126, 37), (101, 127, 37), (102, 127, 38), (103, 126, 38),
        (200, 127, 35), (201, 129, 35), (202, 129, 37), (203, 127, 37),
        (210, 127.7, 35.7), (211, 128.3, 35.7), (212, 128.3, 36.3), (213, 127.7, 36.3),
        (300, 124.4, 33), (301, 124.6, 33),
    ]:
        points.append(node(identifier, x, y))
    ways = [
        way(100, [100, 101, 102, 103, 100], tag("name", "테스트 건물") + tag("building", "yes")),
        way(201, [200, 201, 202, 203, 200]),
        way(202, [210, 211, 212, 213, 210]),
        way(300, [300, 301], tag("name", "달리기 시설") + tag("sport", "running")),
        way(400, [300, 301], tag("name", "테스트 도로") + tag("highway", "residential")),
        way(500, [300, 9999], tag("name", "참조 누락 식당") + tag("amenity", "restaurant")),
    ]
    relations = [
        f'<relation id="200" {ATTRS}><member type="way" ref="201" role="outer"/><member type="way" ref="202" role="inner"/>'
        + tag("type", "multipolygon") + tag("name", "구멍 있는 박물관") + tag("tourism", "museum") + '</relation>',
        f'<relation id="401" {ATTRS}><member type="way" ref="300" role=""/>'
        + tag("type", "route") + tag("name", "달리기 경로") + tag("sport", "running") + '</relation>',
    ]
    return '<?xml version="1.0" encoding="UTF-8"?><osm version="0.6">' + "".join(points + ways + relations) + '</osm>'


class CopyToPbf(osmium.SimpleHandler):
    def __init__(self, writer):
        super().__init__()
        self.writer = writer

    def node(self, item):
        self.writer.add_node(item)

    def way(self, item):
        self.writer.add_way(item)

    def relation(self, item):
        self.writer.add_relation(item)


def write_source(directory, xml=None, header_timestamp=TIMESTAMP):
    directory.mkdir(parents=True)
    xml_path = directory / "fixture.osm"
    xml_path.write_text(xml or fixture_xml(), encoding="utf-8")
    input_path = directory / "south-korea-260930.osm.pbf"
    header = osmium.io.Header()
    header.set("osmosis_replication_timestamp", header_timestamp)
    header.set("osmosis_replication_sequence_number", "1234")
    header.set("osmosis_replication_base_url", "https://download.geofabrik.de/asia/south-korea-updates")
    with osmium.SimpleWriter(str(input_path), header=header) as writer:
        CopyToPbf(writer).apply_file(str(xml_path))
    digest = prepare.digest_file(input_path)
    files = {
        "poly": ("south-korea.poly", "https://download.geofabrik.de/asia/south-korea.poly", "none\n1\n124 32\n133 32\n133 40\n124 40\n124 32\nEND\nEND\n"),
        "officialMd5": (input_path.name + ".md5", "https://download.geofabrik.de/asia/" + input_path.name + ".md5", digest["md5"] + "  " + input_path.name + "\n"),
        "license": ("odbl-1.0.html", prepare.LICENSE_URL, "<html>ODbL fixture notice</html>"),
        "sourcePage": ("south-korea.html", prepare.SOURCE_PAGE, "<html>Source page fixture</html>"),
    }
    auxiliary = {}
    for key, (name, url, content) in files.items():
        path = directory / name
        path.write_text(content, encoding="utf-8")
        observed = prepare.digest_file(path)
        auxiliary[key] = {"path": name, "sourceUrl": url, "sha256": observed["sha256"], "bytes": observed["bytes"]}
    source = dict(digest, schemaVersion="korean-osm-download.v1", status="complete", sourceKey="kr-osm",
                  extractId="south-korea-260930", sourceUrl="https://download.geofabrik.de/asia/" + input_path.name,
                  sourcePageUrl=prepare.SOURCE_PAGE, sourceTimestamp=TIMESTAMP,
                  acquiredAt="2026-10-02T03:00:00Z", completedAt="2026-10-02T03:01:00Z",
                  pbfPath=input_path.name, files=auxiliary,
                  rights={"profileKey": "osm-odbl-review-required.v1", "licenseUrl": prepare.LICENSE_URL,
                          "attribution": "© OpenStreetMap contributors"})
    receipt_path = directory / "receipt.json"
    receipt_path.write_text(json.dumps(source, ensure_ascii=False), encoding="utf-8")
    return input_path, receipt_path, source


class KoreanOsmPreparationTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.input, self.receipt, self.source = write_source(self.root / "source")
        self.output = self.root / ".runtime" / "prepared"

    def tearDown(self):
        self.temp.cleanup()

    def run_preparation(self):
        return prepare.prepare_korean_osm_data(input=str(self.input), source_receipt=str(self.receipt), output=str(self.output))

    def mutate_receipt(self):
        self.receipt.write_text(json.dumps(self.source, ensure_ascii=False), encoding="utf-8")

    def test_real_pbf_node_way_relation_hole_missing_geometry_and_private_raw(self):
        # Windows/pyosmium 4.3.1: explicit sparse_file_array,<filename> leaves its FD open,
        # causing final unlink and fixture cleanup to fail with WinError 32. The unnamed
        # disk-backed cache fixes that lifecycle; these real repeated exports prove cleanup.
        result = self.run_preparation()
        with Path(result["csvPath"]).open(encoding="utf-8", newline="") as stream:
            rows = {row["시설관리번호"]: row for row in csv.DictReader(stream)}
        raw_rows = [json.loads(line) for line in Path(result["rawPath"]).read_text(encoding="utf-8").splitlines()]
        raw = {row["identity"]: row for row in raw_rows}
        self.assertEqual(set(rows), {"node:1", "node:2", "node:4", "node:5", "way:100", "way:300", "way:500", "relation:200"})
        self.assertEqual(len(raw_rows), len(rows))
        self.assertEqual(rows["node:1"]["시설명"], "한국 카페")
        self.assertEqual(rows["node:1"]["ADDRESS"], "서울특별시 테스트로 1")
        self.assertEqual(rows["node:1"]["osmPointMethod"], "native-node")
        self.assertEqual(rows["node:1"]["osmAddressMethod"], "declared-addr:full")
        self.assertEqual(json.loads(rows["node:1"]["osmNameTags"])["name:en"], "Korean Cafe")
        self.assertEqual(raw["node:1"]["native"]["tags"]["phone"], "+82-private-fixture")
        self.assertEqual(raw["node:1"]["native"]["location"], [126.9, 37.5])
        self.assertNotIn("+82-private-fixture", Path(result["csvPath"]).read_text(encoding="utf-8"))
        self.assertEqual(rows["node:2"]["ADDRESS"], "서울 중구 테스트로 2 3")
        self.assertEqual(rows["node:2"]["osmAddressMethod"], "joined-explicit-addr-tags")
        self.assertEqual(rows["node:4"]["osmCountryTag"], "JP")
        self.assertEqual(rows["node:5"]["카테고리3"], "disused:amenity=cafe")
        self.assertEqual(rows["way:100"]["osmPointMethod"], "polygon-point-on-surface")
        self.assertEqual(raw["way:100"]["native"]["nodeReferences"][0]["id"], 100)
        self.assertEqual(rows["way:300"]["osmPointMethod"], "line-midpoint")
        self.assertEqual(float(rows["way:300"]["longitude"]), 124.5)
        self.assertEqual(rows["way:500"]["osmGeometryKind"], "missing")
        self.assertEqual(rows["way:500"]["latitude"], "")
        self.assertEqual(raw["way:500"]["native"]["nodeReferences"][1]["location"], None)
        area = raw["relation:200"]["prepared"]
        self.assertEqual(area["pointMethod"], "polygon-point-on-surface")
        polygon = shape(area["geometry"])
        self.assertTrue(polygon.covers(Point(area["point"])))
        self.assertFalse(polygon.covers(Point(128, 36)))
        self.assertEqual(len(raw["relation:200"]["native"]["members"]), 2)
        self.assertEqual(rows["relation:200"]["osmSourceUrl"], "https://www.openstreetmap.org/relation/200")
        for number, raw_row in enumerate(raw_rows, 1):
            self.assertEqual(rows[raw_row["identity"]]["osmGeometryRef"], "objects.ndjson:" + str(number))
        receipt = json.loads(Path(result["receiptPath"]).read_text(encoding="utf-8"))
        self.assertEqual(receipt["status"], "complete")
        self.assertEqual(receipt["csvRows"], 8)
        self.assertEqual(receipt["rawRows"], 8)
        self.assertEqual(receipt["qualityIssueRows"]["missingPoint"], 1)
        self.assertEqual(receipt["qualityIssueRows"]["explicitNonKrCountryTag"], 1)
        self.assertEqual(receipt["selectionCounts"]["named-administrative-or-settlement-only"], 1)
        self.assertEqual(receipt["selectionCounts"]["named-network-or-road-segment"], 2)
        self.assertEqual(receipt["sha256"], prepare.digest_file(Path(result["csvPath"]))["sha256"])
        self.assertEqual(receipt["rawSha256"], prepare.digest_file(Path(result["rawPath"]))["sha256"])
        self.assertEqual(receipt["parserScriptSha256"], prepare.digest_file(SCRIPT)["sha256"])
        self.assertEqual(list(Path(result["directory"]).glob("*.part")), [])
        self.assertFalse((Path(result["directory"]) / "incomplete.json").exists())

    def test_each_run_has_a_new_exclusive_artifact_directory(self):
        first, second = self.run_preparation(), self.run_preparation()
        self.assertNotEqual(first["directory"], second["directory"])
        self.assertEqual(first["sha256"], second["sha256"])

    def test_bad_completed_receipt_and_auxiliary_hash_fail_before_output_creation(self):
        for change in ("status", "sha256", "md5", "bytes", "rights", "auxiliary"):
            with self.subTest(change=change):
                current = json.loads(json.dumps(self.source))
                if change == "status":
                    current["status"] = "incomplete"
                elif change in {"sha256", "md5"}:
                    current[change] = "0" * len(current[change])
                elif change == "bytes":
                    current["bytes"] += 1
                elif change == "rights":
                    current["rights"]["profileKey"] = "publicly-approved"
                else:
                    current["files"]["license"]["sha256"] = "0" * 64
                self.receipt.write_text(json.dumps(current), encoding="utf-8")
                with self.assertRaises(ValueError):
                    self.run_preparation()
                self.assertFalse(self.output.exists())

    def test_header_timestamp_must_match_the_checksummed_source_receipt(self):
        self.source["sourceTimestamp"] = "2026-09-29T20:22:42Z"
        self.mutate_receipt()
        with self.assertRaisesRegex(ValueError, "replication timestamp"):
            self.run_preparation()
        self.assertFalse(self.output.exists())

    def test_private_output_path_and_receipt_relative_path_restrictions(self):
        with self.assertRaises(ValueError):
            prepare.prepare_korean_osm_data(input=str(self.input), source_receipt=str(self.receipt), output=str(self.root / "public"))
        self.source["files"]["poly"]["path"] = "../south-korea.poly"
        self.mutate_receipt()
        with self.assertRaises(ValueError):
            self.run_preparation()
        self.assertFalse(self.output.exists())

    def test_export_failure_does_not_write_a_complete_receipt(self):
        with patch.object(prepare, "verify_output", side_effect=ValueError("injected fixture failure")):
            with self.assertRaises(ValueError):
                self.run_preparation()
        directories = list((self.output / "kr-osm").iterdir())
        self.assertEqual(len(directories), 1)
        self.assertFalse((directories[0] / "receipt.json").exists())
        self.assertEqual(json.loads((directories[0] / "failed.json").read_text(encoding="utf-8"))["phase"], "artifact-verification")
        self.assertTrue((directories[0] / "incomplete.json").exists())

    def test_duplicate_native_identity_and_area_before_original_relation_are_bounded(self):
        store = prepare.ObjectStore(self.root / "store.sqlite")
        try:
            native = {"objectType": "relation", "objectId": 10, "version": 1, "tags": {"name": "Museum", "tourism": "museum"}}
            missing = {"geometry": None, "point": None, "pointMethod": "missing", "geometryIssue": "missing"}
            resolved = {"geometry": {"type": "Point", "coordinates": [127, 37]}, "point": [127, 37], "pointMethod": "fixture", "geometryIssue": None}
            store.area("relation", 10, resolved)
            store.add(native, missing)
            store.add(native, missing)
            rows = list(store.rows())
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0][2], resolved)
            self.assertEqual(store.duplicates, 1)
            self.assertEqual(store.area_geometries, 1)
            for identifier in range(11, 1011):
                store.add(dict(native, objectId=identifier), missing)
                self.assertLess(len(store.pending), 500)
            self.assertEqual(sum(1 for _ in store.rows()), 1001)
            store.add(dict(native, version=2), missing)
            with self.assertRaisesRegex(ValueError, "conflicting versions"):
                store.flush()
        finally:
            store.close()

    def test_same_identity_version_and_tags_cannot_silently_absorb_a_changed_location(self):
        store = prepare.ObjectStore(self.root / "geometry-conflict.sqlite")
        try:
            native = {"objectType": "node", "objectId": 10, "version": 1, "tags": {"name": "Cafe", "amenity": "cafe"}}
            first = {"geometry": {"type": "Point", "coordinates": [126, 37]}, "point": [126, 37], "pointMethod": "native-node", "geometryIssue": None}
            second = {"geometry": {"type": "Point", "coordinates": [127, 38]}, "point": [127, 38], "pointMethod": "native-node", "geometryIssue": None}
            store.add(native, first)
            store.add(native, second)
            with self.assertRaisesRegex(ValueError, "conflicting versions"):
                store.flush()
        finally:
            store.close()

    def test_conflicting_selected_native_nodes_in_real_pbf_fail_with_no_complete_receipt(self):
        first = node(1, 126, 37, tag("name", "Cafe") + tag("amenity", "cafe"))
        second = node(1, 127, 38, tag("name", "Cafe") + tag("amenity", "cafe"))
        xml = '<osm version="0.6">' + first + second + '</osm>'
        self.input, self.receipt, self.source = write_source(self.root / "conflicting-source", xml=xml)
        with self.assertRaisesRegex(ValueError, "conflicting versions"):
            self.run_preparation()
        directory = next((self.output / "kr-osm").iterdir())
        self.assertFalse((directory / "receipt.json").exists())
        failed = json.loads((directory / "failed.json").read_text(encoding="utf-8"))
        self.assertEqual(failed["exceptionType"], "ValueError")
        self.assertEqual(failed["csvRows"], 0)

    def test_duplicate_assembled_areas_cannot_silently_absorb_a_changed_geometry(self):
        store = prepare.ObjectStore(self.root / "area-conflict.sqlite")
        try:
            store.area("relation", 10, {"geometry": {"type": "Point", "coordinates": [126, 37]}})
            store.area("relation", 10, {"geometry": {"type": "Point", "coordinates": [127, 38]}})
            with self.assertRaisesRegex(ValueError, "conflicting area geometries"):
                store.flush()
        finally:
            store.close()

    def test_complete_receipt_is_not_allowed_for_a_changed_preparation_script(self):
        with patch.object(prepare, "PARSER_SCRIPT_SHA256", "0" * 64):
            with self.assertRaisesRegex(ValueError, "script changed"):
                self.run_preparation()
        directory = next((self.output / "kr-osm").iterdir())
        self.assertFalse((directory / "receipt.json").exists())
        self.assertEqual(json.loads((directory / "failed.json").read_text(encoding="utf-8"))["phase"], "artifact-verification")

    def test_failed_receipt_retains_the_original_failure_when_store_cleanup_raises(self):
        close = prepare.ObjectStore.close
        def close_then_fail(store):
            close(store)
            raise RuntimeError("injected cleanup failure")
        with patch.object(prepare, "verify_output", side_effect=ValueError("injected export failure")), \
                patch.object(prepare.ObjectStore, "close", close_then_fail):
            with self.assertRaisesRegex(ValueError, "injected export failure"):
                self.run_preparation()
        directory = next((self.output / "kr-osm").iterdir())
        failed = json.loads((directory / "failed.json").read_text(encoding="utf-8"))
        self.assertEqual(failed["phase"], "artifact-verification")
        self.assertEqual(failed["exceptionType"], "ValueError")
        self.assertEqual(failed["csvRows"], 8)
        self.assertEqual(failed["qualityIssueRows"]["missingPoint"], 1)
        self.assertEqual(failed["cleanupErrors"], [{"resource": "object-store", "exceptionType": "RuntimeError"}])
        self.assertFalse((directory / "receipt.json").exists())

    def test_lifecycle_highway_and_railway_facilities_are_selected_without_promoting_road_segments(self):
        for key, value in (("disused:railway", "station"), ("abandoned:highway", "rest_area"), ("proposed:highway", "bus_stop")):
            with self.subTest(key=key):
                result, types = prepare.selection({"name": "Named physical facility", key: value}, "way")
                self.assertEqual(result, "selected-named-physical")
                self.assertEqual(types[key], value)
        result, _ = prepare.selection({"name": "Old roadway", "disused:highway": "primary"}, "way")
        self.assertNotEqual(result, "selected-named-physical")

    def test_geometry_and_type_helpers_do_not_invent_address_or_coordinates(self):
        self.assertEqual(prepare.address({"name": "Empty"}), ("", "none"))
        self.assertEqual(prepare.selection({"name": "Road", "highway": "primary"}, "way")[0], "named-network-or-road-segment")
        self.assertEqual(prepare.selection({"name": "Garden", "leisure": "garden", "garden:type": "botanical"}, "way")[0], "selected-named-physical")
        _, _, _, shape_function, error_type, _ = prepare.runtime()
        invalid = {"type": "Polygon", "coordinates": [[[127, 37], [128, 38], [127, 38], [128, 37], [127, 37]]]}
        result = prepare.prepared_geometry(invalid, False, shape_function, error_type)
        self.assertEqual(result["geometry"], invalid)
        self.assertIsNone(result["point"])
        self.assertEqual(result["pointMethod"], "missing")

    def test_cli_help_exposes_the_private_scope_and_required_versions(self):
        result = subprocess.run([sys.executable, str(SCRIPT), "--help"], capture_output=True, text=True, check=True)
        for expected in ("osmium 4.3.1", "shapely 2.1.2", "numpy 2.2.6", "--source-receipt", ".runtime"):
            self.assertIn(expected, result.stdout)


if __name__ == "__main__":
    unittest.main()
