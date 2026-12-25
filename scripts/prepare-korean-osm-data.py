#!/usr/bin/env python3
"""Prepare named physical OSM observations without publishing or geocoding them."""

from __future__ import annotations

import argparse
import csv
from collections import Counter
from datetime import datetime, timezone
import hashlib
from importlib.metadata import version
import itertools
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import sys
import uuid


PARSER_SCRIPT_SHA256 = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
PARSER_VERSION = "korean-osm-prepare.v1"
REQUIRED_PACKAGES = {"osmium": "4.3.1", "shapely": "2.1.2", "numpy": "2.2.6"}
SOURCE_PAGE = "https://download.geofabrik.de/asia/south-korea.html"
LICENSE_URL = "https://opendatacommons.org/licenses/odbl/1-0/"
SOURCE_EXTENT = "geofabrik-south-korea-extract"
HEADERS = [
    "시설관리번호", "시설명", "ADDRESS", "latitude", "longitude", "카테고리3",
    "osmObjectType", "osmObjectId", "osmVersion", "osmModifiedAt", "osmGeometryKind",
    "osmPointMethod", "osmAddressTags", "osmNameTags", "osmSourceExtent", "osmCountryTag",
    "osmAddressMethod", "osmTypeTags", "osmGeometryRef", "osmSourceUrl",
]
PHYSICAL_KEYS = (
    "amenity", "tourism", "leisure", "shop", "office", "craft", "healthcare", "historic",
    "sport", "building", "natural", "man_made", "public_transport", "aeroway", "military",
    "waterway", "power", "landuse",
)
LIFECYCLE_PREFIXES = ("disused", "abandoned", "demolished", "removed", "razed", "construction", "proposed", "was")
HIGHWAY_FACILITIES = {"bus_stop", "elevator", "rest_area", "services", "trailhead"}
RAILWAY_FACILITIES = {"station", "halt", "platform", "subway_entrance", "tram_stop", "level_crossing", "crossing", "museum"}
NONFACILITY_RELATIONS = {"route", "route_master", "network", "restriction", "associatedStreet", "street"}
ADDRESS_PARTS = (
    "state", "province", "city", "county", "district", "borough", "suburb", "quarter",
    "neighbourhood", "place", "street", "housenumber", "block", "unit", "floor", "room", "postcode",
)
NAME_KEYS = {"name", "official_name", "short_name", "loc_name", "alt_name", "old_name", "int_name"}
HASH_RE = re.compile(r"^[a-f0-9]{64}$")


def compact(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def now():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def iso_time(value):
    if not isinstance(value, str) or not re.search(r"(?:Z|[+-]\d{2}:\d{2})$", value):
        raise ValueError("Source timestamps must contain an explicit timezone")
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return parsed.astimezone(timezone.utc)


def digest_file(path):
    sha = hashlib.sha256()
    md5 = hashlib.md5(usedforsecurity=False)
    size = 0
    with path.open("rb") as stream:
        while block := stream.read(1024 * 1024):
            sha.update(block)
            md5.update(block)
            size += len(block)
    return {"sha256": sha.hexdigest(), "md5": md5.hexdigest(), "bytes": size}


def regular_file(path):
    if not path.is_file() or path.is_symlink():
        raise ValueError("Source inputs must be regular files")
    # Windows junctions/reparse points must not redirect trusted receipt-relative files.
    if getattr(path.stat(), "st_file_attributes", 0) & 0x400:
        raise ValueError("Source inputs must not be reparse points")


def absolute_file(value):
    path = Path(value)
    if not path.is_absolute():
        raise ValueError("Input and receipt paths must be absolute")
    regular_file(path)
    return path


def private_output(value):
    path = Path(value)
    if not path.is_absolute() or ".runtime" not in path.parts:
        raise ValueError("Output must be an absolute directory under .runtime")
    for parent in (path, *path.parents):
        if parent.exists() and (parent.is_symlink() or getattr(parent.stat(), "st_file_attributes", 0) & 0x400):
            raise ValueError("Output must not traverse a symlink or reparse point")
    return path


def validate_source(input_path, receipt_path):
    receipt_bytes = receipt_path.read_bytes()
    source = json.loads(receipt_bytes.decode("utf-8", errors="strict"))
    if not isinstance(source, dict) or source.get("schemaVersion") != "korean-osm-download.v1" \
            or source.get("status") != "complete" or source.get("sourceKey") != "kr-osm":
        raise ValueError("A complete korean-osm-download.v1 source receipt is required")
    extract = source.get("extractId", "")
    if not re.fullmatch(r"south-korea-\d{6}", extract):
        raise ValueError("The source receipt must identify a dated South Korea extract")
    expected_name = extract + ".osm.pbf"
    if source.get("pbfPath") != expected_name \
            or source.get("sourceUrl") != "https://download.geofabrik.de/asia/" + expected_name \
            or source.get("sourcePageUrl") != SOURCE_PAGE:
        raise ValueError("The source receipt does not identify the official fixed PBF")
    if input_path.resolve() != (receipt_path.parent / expected_name).resolve():
        raise ValueError("Input differs from the source receipt PBF path")
    if not HASH_RE.fullmatch(source.get("sha256", "")) or not re.fullmatch(r"[a-f0-9]{32}", source.get("md5", "")) \
            or type(source.get("bytes")) is not int or source["bytes"] < 1:
        raise ValueError("The source receipt has no valid PBF checksum and size")
    iso_time(source["sourceTimestamp"])
    if iso_time(source["completedAt"]) < iso_time(source["acquiredAt"]):
        raise ValueError("The source acquisition completion precedes its start")
    if source.get("rights") != {
        "profileKey": "osm-odbl-review-required.v1", "licenseUrl": LICENSE_URL,
        "attribution": "© OpenStreetMap contributors",
    }:
        raise ValueError("The source receipt must retain the ODbL review-required rights profile")
    expected_files = {
        "poly": ("south-korea.poly", "https://download.geofabrik.de/asia/south-korea.poly"),
        "officialMd5": (expected_name + ".md5", "https://download.geofabrik.de/asia/" + expected_name + ".md5"),
        "license": ("odbl-1.0.html", LICENSE_URL),
        "sourcePage": ("south-korea.html", SOURCE_PAGE),
    }
    files = source.get("files")
    if not isinstance(files, dict) or set(files) != set(expected_files):
        raise ValueError("The source receipt is missing its bounded auxiliary files")
    auxiliary_paths = {}
    for key, (name, url) in expected_files.items():
        item = files[key]
        if not isinstance(item, dict) or item.get("path") != name or item.get("sourceUrl") != url \
                or not HASH_RE.fullmatch(item.get("sha256", "")) \
                or type(item.get("bytes")) is not int or item["bytes"] < 1:
            raise ValueError("An auxiliary source receipt is invalid")
        aux = receipt_path.parent / name
        regular_file(aux)
        actual = digest_file(aux)
        if actual["sha256"] != item["sha256"] or actual["bytes"] != item["bytes"]:
            raise ValueError("An auxiliary file differs from its source checksum")
        auxiliary_paths[key] = aux
    md5_text = auxiliary_paths["officialMd5"].read_text(encoding="ascii").strip()
    if not re.fullmatch(re.escape(source["md5"]) + r"\s+\*?" + re.escape(expected_name), md5_text):
        raise ValueError("The official MD5 file disagrees with the PBF source receipt")
    actual = digest_file(input_path)
    if any(actual[key] != source[key] for key in ("sha256", "md5", "bytes")):
        raise ValueError("PBF checksum or byte count differs from the completed source receipt")
    return source, hashlib.sha256(receipt_bytes).hexdigest(), auxiliary_paths


def runtime():
    if sys.version_info[:2] != (3, 12):
        raise ValueError("Python 3.12 is required")
    actual = {package: version(package) for package in REQUIRED_PACKAGES}
    if actual != REQUIRED_PACKAGES:
        raise ValueError("Required runtime versions: " + compact(REQUIRED_PACKAGES))
    import osmium
    from shapely.geometry import Polygon, MultiPolygon, shape
    from shapely.errors import GEOSException
    return osmium, Polygon, MultiPolygon, shape, GEOSException, actual


def clip_geometry(path, Polygon, MultiPolygon):
    lines = path.read_text(encoding="ascii").splitlines()
    if len(lines) < 4:
        raise ValueError("The source crop polygon is empty")
    positive, negative = [], []
    index = 1
    while index < len(lines):
        label = lines[index].strip()
        index += 1
        if label == "END":
            if any(line.strip() for line in lines[index:]):
                raise ValueError("Unexpected data after crop polygon terminator")
            break
        if not label:
            raise ValueError("The source crop polygon contains an unnamed ring")
        coordinates = []
        while index < len(lines) and lines[index].strip() != "END":
            pair = lines[index].split()
            if len(pair) != 2:
                raise ValueError("Invalid source crop polygon coordinate")
            x, y = map(float, pair)
            if not math.isfinite(x) or not math.isfinite(y) or not -180 <= x <= 180 or not -90 <= y <= 90:
                raise ValueError("Invalid source crop polygon coordinate")
            coordinates.append((x, y))
            index += 1
        if index >= len(lines) or len(coordinates) < 4 or coordinates[0] != coordinates[-1]:
            raise ValueError("The source crop polygon contains an incomplete ring")
        index += 1
        polygon = Polygon(coordinates)
        if polygon.is_empty or not polygon.is_valid:
            raise ValueError("The source crop polygon contains an invalid ring")
        (negative if label.startswith("!") else positive).append(polygon)
    else:
        raise ValueError("The source crop polygon has no final terminator")
    if not positive:
        raise ValueError("The source crop polygon has no outer ring")
    geometry = positive[0]
    for part in positive[1:]:
        geometry = geometry.union(part)
    for part in negative:
        geometry = geometry.difference(part)
    if geometry.is_empty or not geometry.is_valid or geometry.geom_type not in {"Polygon", "MultiPolygon"}:
        raise ValueError("The source crop polygon cannot be assembled")
    return geometry


def name_tags(tags):
    return {key: value for key, value in tags.items() if key.split(":", 1)[0] in NAME_KEYS}


def display_name(tags):
    for key in ("name:ko", "name", "name:en", "official_name", "short_name", "loc_name", "int_name", "alt_name", "old_name"):
        if tags.get(key, "").strip():
            return tags[key].strip()
    for key, value in sorted(name_tags(tags).items()):
        if value.strip():
            return value.strip()
    return ""


def physical_tags(tags):
    keys = list(PHYSICAL_KEYS)
    keys.extend(prefix + ":" + key for prefix in LIFECYCLE_PREFIXES for key in PHYSICAL_KEYS)
    result = {key: tags[key] for key in keys if tags.get(key, "").strip().lower() not in {"", "no", "none", "false", "0"}}
    for prefix in ("", *(item + ":" for item in LIFECYCLE_PREFIXES)):
        for key, facilities in (("highway", HIGHWAY_FACILITIES), ("railway", RAILWAY_FACILITIES)):
            full_key = prefix + key
            if tags.get(full_key) in facilities:
                result[full_key] = tags[full_key]
    if tags.get("place") in {"island", "islet"}:
        result["place"] = tags["place"]
    return result


def selection(tags, kind):
    if not display_name(tags):
        return "unnamed", {}
    if kind == "relation" and tags.get("type") in NONFACILITY_RELATIONS:
        return "named-network-or-road-segment", {}
    types = physical_tags(tags)
    if types:
        return "selected-named-physical", types
    if tags.get("boundary") == "administrative" or "admin_level" in tags or "place" in tags:
        return "named-administrative-or-settlement-only", {}
    if any(key in tags for key in ("highway", "railway", "route", "network")):
        return "named-network-or-road-segment", {}
    return "named-without-supported-physical-type", {}


def address(tags):
    full = tags.get("addr:full", "").strip()
    if full:
        return full, "declared-addr:full"
    components = []
    for key in ADDRESS_PARTS:
        value = tags.get("addr:" + key, "").strip()
        if value and (not components or components[-1] != value):
            components.append(value)
    return (" ".join(components), "joined-explicit-addr-tags") if components else ("", "none")


def native_record(obj, kind):
    tags = dict(obj.tags)
    timestamp = obj.timestamp
    modified = timestamp.astimezone(timezone.utc).isoformat().replace("+00:00", "Z") if timestamp.year > 1970 else ""
    native = {"objectType": kind, "objectId": int(obj.id), "version": int(obj.version),
              "modifiedAt": modified, "visible": bool(obj.visible), "tags": tags}
    if kind == "node":
        native["location"] = [obj.lon, obj.lat] if obj.location.valid() else None
    elif kind == "way":
        native["nodeReferences"] = [
            {"id": int(node.ref), "location": [node.lon, node.lat] if node.location.valid() else None}
            for node in obj.nodes
        ]
        native["closed"] = bool(obj.is_closed())
    elif kind == "relation":
        native["members"] = [{"type": member.type, "id": int(member.ref), "role": member.role} for member in obj.members]
    return native


def prepared_geometry(geometry, native_point, shape, GEOSException):
    if geometry is None:
        return {"geometry": None, "point": None, "pointMethod": "missing", "geometryIssue": "unavailable-or-incomplete-native-geometry"}
    try:
        geom = shape(geometry)
        if geom.is_empty or not geom.is_valid or any(not math.isfinite(value) for value in geom.bounds) \
                or geom.bounds[0] < -180 or geom.bounds[2] > 180 or geom.bounds[1] < -90 or geom.bounds[3] > 90:
            raise ValueError("Invalid native geometry")
        if geom.geom_type == "Point" and native_point:
            point, method = geom, "native-node"
        elif geom.geom_type in {"Polygon", "MultiPolygon"}:
            point, method = geom.representative_point(), "polygon-point-on-surface"
        elif geom.geom_type in {"LineString", "MultiLineString"}:
            point, method = geom.interpolate(0.5, normalized=True), "line-midpoint"
        else:
            return {"geometry": geometry, "point": None, "pointMethod": "missing", "geometryIssue": "unsupported-native-geometry"}
        return {"geometry": geometry, "point": [point.x, point.y], "pointMethod": method, "geometryIssue": None}
    except (ValueError, GEOSException):
        return {"geometry": geometry, "point": None, "pointMethod": "missing", "geometryIssue": "invalid-native-geometry"}


class ObjectStore:
    """Disk-backed identity and geometry assembly; only 500 pending events reside in Python."""

    def __init__(self, path):
        self.connection = sqlite3.connect(path)
        self.connection.execute("PRAGMA cache_size=-8192")
        self.connection.execute("PRAGMA temp_store=FILE")
        self.connection.execute("CREATE TABLE objects(identity TEXT PRIMARY KEY, kind TEXT NOT NULL, id INTEGER NOT NULL, native TEXT NOT NULL, geometry TEXT NOT NULL)")
        self.connection.execute("CREATE TABLE areas(identity TEXT PRIMARY KEY, geometry TEXT NOT NULL)")
        self.pending = []
        self.duplicates = 0
        self.area_geometries = 0

    def add(self, native, geometry):
        self.pending.append(("native", native["objectType"] + ":" + str(native["objectId"]), native, geometry))
        if len(self.pending) >= 500:
            self.flush()

    def area(self, kind, original_id, geometry):
        self.pending.append(("area", kind + ":" + str(original_id), None, geometry))
        if len(self.pending) >= 500:
            self.flush()

    def flush(self):
        with self.connection:
            for operation, identity, native, geometry in self.pending:
                encoded_geometry = compact(geometry)
                if operation == "area":
                    # libosmium can emit an assembled relation area before the original relation.
                    changed = self.connection.execute("INSERT OR IGNORE INTO areas VALUES(?,?)", (identity, encoded_geometry)).rowcount
                    if not changed and self.connection.execute("SELECT geometry FROM areas WHERE identity=?", (identity,)).fetchone()[0] != encoded_geometry:
                        raise ValueError("The source contains conflicting area geometries for one OSM object")
                    continue
                encoded_native = compact(native)
                changed = self.connection.execute(
                    "INSERT OR IGNORE INTO objects VALUES(?,?,?,?,?)",
                    (identity, native["objectType"], native["objectId"], encoded_native, encoded_geometry),
                ).rowcount
                if not changed:
                    previous = self.connection.execute("SELECT native,geometry FROM objects WHERE identity=?", (identity,)).fetchone()
                    if previous != (encoded_native, encoded_geometry):
                        raise ValueError("The source contains conflicting versions of one OSM object")
                    self.duplicates += 1
        self.pending.clear()

    def rows(self):
        self.flush()
        self.area_geometries = self.connection.execute("SELECT count(*) FROM objects JOIN areas USING(identity)").fetchone()[0]
        for identity, native, geometry in self.connection.execute("SELECT objects.identity,native,coalesce(areas.geometry,objects.geometry) FROM objects LEFT JOIN areas USING(identity) ORDER BY kind,id"):
            yield identity, json.loads(native), json.loads(geometry)

    def close(self):
        self.connection.close()


def csv_record(raw, row_number):
    native, derived = raw["native"], raw["prepared"]
    tags = native["tags"]
    point = derived["point"]
    geometry = derived["geometry"]
    return [
        raw["identity"], derived["name"], derived["address"], point[1] if point else "", point[0] if point else "",
        derived["primaryType"], native["objectType"], str(native["objectId"]), str(native["version"]), native["modifiedAt"],
        geometry["type"] if geometry else "missing", derived["pointMethod"], compact(derived["addressTags"]),
        compact(derived["nameTags"]), SOURCE_EXTENT, tags.get("addr:country", ""), derived["addressMethod"],
        compact(derived["typeTags"]), "objects.ndjson:" + str(row_number),
        "https://www.openstreetmap.org/" + native["objectType"] + "/" + str(native["objectId"]),
    ]


def verify_output(csv_path, raw_path, expected_rows):
    # This checks the exported pairing, bounded memory and unique identities come from the SQLite PK.
    count = 0
    with csv_path.open("r", encoding="utf-8", newline="") as csv_stream, raw_path.open("r", encoding="utf-8") as raw_stream:
        reader = csv.reader(csv_stream)
        if next(reader, None) != HEADERS:
            raise ValueError("The exported CSV header is invalid")
        for row_number, pair in enumerate(itertools.zip_longest(reader, raw_stream), 1):
            row, line = pair
            if row is None or line is None or not line.strip():
                raise ValueError("The exported CSV and raw rows do not match")
            record = json.loads(line)
            expected = [str(value) for value in csv_record(record, row_number)]
            if row != expected:
                raise ValueError("The exported CSV differs from its raw observation")
            if record["identity"] != record["native"]["objectType"] + ":" + str(record["native"]["objectId"]):
                raise ValueError("The exported raw identity is invalid")
            count += 1
    if count != expected_rows:
        raise ValueError("The exported row count does not match")


def write_json_exclusive(path, value):
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        os.chmod(path, 0o600)
        stream.write(json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True, allow_nan=False) + "\n")
        stream.flush()
        os.fsync(stream.fileno())


def prepare_korean_osm_data(*, input, source_receipt, output):
    input_path, receipt_path = absolute_file(input), absolute_file(source_receipt)
    output_root = private_output(output)
    source, receipt_sha, auxiliary = validate_source(input_path, receipt_path)
    osmium, Polygon, MultiPolygon, shape, GEOSException, packages = runtime()
    crop = clip_geometry(auxiliary["poly"], Polygon, MultiPolygon)
    processor = osmium.FileProcessor(str(input_path))
    source_timestamp = processor.header.get("osmosis_replication_timestamp")
    if not source_timestamp or iso_time(source_timestamp) != iso_time(source["sourceTimestamp"]):
        raise ValueError("The PBF replication timestamp differs from its source receipt")
    if input_path.suffix != ".pbf":
        raise ValueError("The completed source must be an OSM PBF file")
    directory = output_root / "kr-osm" / (now().replace(":", "-") + "-" + str(uuid.uuid4()))
    directory.mkdir(parents=True, mode=0o700, exist_ok=False)
    os.chmod(directory, 0o700)
    receipt = {
        "schemaVersion": "korean-osm-prepare.v1", "status": "incomplete", "sourceKey": "kr-osm", "family": "osm",
        "parserVersion": PARSER_VERSION, "parserScriptSha256": PARSER_SCRIPT_SHA256,
        "preparedAt": now(), "sourceTimestamp": source_timestamp,
        "extractId": source["extractId"], "sourceReceiptSha256": receipt_sha,
        "sourceReceiptPath": str(receipt_path), "inputPath": str(input_path),
        "inputSha256": source["sha256"], "inputMd5": source["md5"], "inputBytes": source["bytes"],
        "sourceUrl": source["sourceUrl"], "sourcePageUrl": SOURCE_PAGE, "rights": source["rights"],
        "sourceFiles": source["files"], "runtime": {"python": sys.version.split()[0], "packages": packages},
        "sourceExtent": SOURCE_EXTENT, "cropBounds": list(crop.bounds), "encoding": "utf-8", "headers": HEADERS,
        "limitations": [
            "Named supported physical features are selected; unnamed objects, administrative/settlement-only objects and network/road-segment-only objects remain in the original PBF, with exclusion counts.",
            "OSM mapping is incomplete and voluntary. Extract membership does not independently establish country, address correctness, current operation or unique physical venue identity.",
            "Way/relation representative points are derived in WGS84 coordinate space, not surveyed facility locations or entrances. Native geometry is preserved.",
            "Only explicit address tags are copied or joined; no reverse geocoding, missing-country substitution or invented address is performed.",
            "ODbL source observations remain private and review-required; preparation does not authorize merging into Canonical or public search.",
        ],
    }
    write_json_exclusive(directory / "incomplete.json", receipt)
    store = None
    iterator = None
    phase = "source-processing"
    counts = Counter()
    object_counts = Counter()
    qualities = Counter()
    selected_types = Counter()
    csv_rows = 0
    factory = osmium.geom.GeoJSONFactory()
    try:
        store = ObjectStore(directory / "objects.sqlite.part")
        # libosmium 4.3.1 leaves an explicitly named index FD open until process exit on Windows.
        # Its unnamed sparse_file_array remains disk-backed and uses an unlinked temporary file.
        # This avoids a completed run with an undeletable named cache, without a Python node table.
        processor = processor.with_locations("sparse_file_array").with_areas()
        iterator = iter(processor)
        for obj in iterator:
            if obj.is_area():
                counts["assembledAreas"] += 1
                original_kind = "way" if obj.from_way() else "relation"
                if selection(dict(obj.tags), original_kind)[0] != "selected-named-physical":
                    continue
                try:
                    geometry = json.loads(factory.create_multipolygon(obj))
                except (RuntimeError, ValueError, osmium._osmium.InvalidLocationError):
                    counts["unavailableAssembledAreas"] += 1
                    continue
                result = prepared_geometry(geometry, False, shape, GEOSException)
                store.area(original_kind, obj.orig_id(), result)
                if result["point"] is None:
                    counts["invalidAssembledAreas"] += 1
                continue
            kind = "node" if obj.is_node() else "way" if obj.is_way() else "relation" if obj.is_relation() else None
            if kind is None:
                continue
            object_counts[kind] += 1
            tags = dict(obj.tags)
            reason, types = selection(tags, kind)
            counts[reason] += 1
            if reason != "selected-named-physical":
                continue
            if int(obj.id) <= 0:
                raise ValueError("Native OSM object identities must be positive")
            native = native_record(obj, kind)
            geometry = None
            try:
                if kind == "node" and obj.location.valid():
                    geometry = json.loads(factory.create_point(obj))
                elif kind == "way" and all(node.location.valid() for node in obj.nodes):
                    geometry = json.loads(factory.create_linestring(obj))
            except (RuntimeError, ValueError, osmium._osmium.InvalidLocationError):
                pass
            store.add(native, prepared_geometry(geometry, kind == "node", shape, GEOSException))
        # Release the disk-backed libosmium location map before removing its temporary file on Windows.
        iterator.close()
        iterator = None
        processor = None
        phase = "artifact-export"
        csv_part, raw_part = directory / "snapshot.csv.part", directory / "objects.ndjson.part"
        with csv_part.open("x", encoding="utf-8", newline="") as csv_stream, raw_part.open("x", encoding="utf-8", newline="\n") as raw_stream:
            os.chmod(csv_part, 0o600)
            os.chmod(raw_part, 0o600)
            writer = csv.writer(csv_stream, lineterminator="\n", quoting=csv.QUOTE_ALL)
            writer.writerow(HEADERS)
            for identity, native, geometry in store.rows():
                csv_rows += 1
                tags = native["tags"]
                name = display_name(tags)
                types = physical_tags(tags)
                address_value, address_method = address(tags)
                primary_type = next(iter(types.items()))
                derived = dict(geometry, name=name, address=address_value, addressMethod=address_method,
                               addressTags={key: value for key, value in tags.items() if key.startswith("addr:")},
                               nameTags=name_tags(tags), typeTags=types, primaryType="=".join(primary_type))
                record = {"identity": identity, "native": native, "prepared": derived, "sourceExtent": SOURCE_EXTENT}
                writer.writerow(csv_record(record, csv_rows))
                raw_stream.write(compact(record) + "\n")
                selected_types[primary_type[0]] += 1
                if not address_value:
                    qualities["missingAddress"] += 1
                if not tags.get("addr:country", "").strip():
                    qualities["missingCountryTag"] += 1
                elif tags["addr:country"].strip().upper() not in {"KR", "KOR", "SOUTH KOREA", "대한민국", "한국"}:
                    qualities["explicitNonKrCountryTag"] += 1
                if geometry["point"] is None:
                    qualities["missingPoint"] += 1
                else:
                    qualities["nativePoint" if geometry["pointMethod"] == "native-node" else "derivedPoint"] += 1
                    if not crop.covers(shape({"type": "Point", "coordinates": geometry["point"]})):
                        qualities["pointOutsideSourceCrop"] += 1
            for stream in (csv_stream, raw_stream):
                stream.flush()
                os.fsync(stream.fileno())
        if csv_rows == 0:
            raise ValueError("No named supported physical OSM objects were found")
        phase = "artifact-verification"
        verify_output(csv_part, raw_part, csv_rows)
        csv_digest, raw_digest = digest_file(csv_part), digest_file(raw_part)
        # Detect a replaced or changed source/auxiliary file before marking the derived export complete.
        source_again, receipt_sha_again, _ = validate_source(input_path, receipt_path)
        if source_again != source or receipt_sha_again != receipt_sha:
            raise ValueError("Source receipt changed during preparation")
        if hashlib.sha256(Path(__file__).read_bytes()).hexdigest() != PARSER_SCRIPT_SHA256:
            raise ValueError("Preparation script changed during this run")
        phase = "artifact-completion"
        csv_part.replace(directory / "snapshot.csv")
        raw_part.replace(directory / "objects.ndjson")
        receipt.update(status="complete", completedAt=now(), csvRows=csv_rows, rawRows=csv_rows,
                       sourceObjectCounts=dict(object_counts), selectionCounts=dict(counts), qualityIssueRows=dict(qualities),
                       selectedPrimaryTypeCounts=dict(selected_types), duplicateNativeObjects=store.duplicates,
                       selectedAreaGeometries=store.area_geometries, csvPath="snapshot.csv", csvBytes=csv_digest["bytes"],
                       sha256=csv_digest["sha256"], rawPath="objects.ndjson", rawBytes=raw_digest["bytes"], rawSha256=raw_digest["sha256"])
        store.close()
        store = None
        (directory / "objects.sqlite.part").unlink(missing_ok=True)
        write_json_exclusive(directory / "receipt.json.part", receipt)
        (directory / "incomplete.json").unlink()
        (directory / "receipt.json.part").replace(directory / "receipt.json")
        return {"directory": str(directory), "csvPath": str(directory / "snapshot.csv"),
                "rawPath": str(directory / "objects.ndjson"), "receiptPath": str(directory / "receipt.json"),
                "rows": csv_rows, "sha256": csv_digest["sha256"], "qualityIssueRows": dict(qualities),
                "sourceObjectCounts": dict(object_counts), "selectionCounts": dict(counts)}
    except BaseException as error:
        cleanup_errors = []
        if iterator is not None:
            try:
                iterator.close()
            except Exception as cleanup_error:
                cleanup_errors.append({"resource": "source-iterator", "exceptionType": type(cleanup_error).__name__})
            iterator = None
        processor = None
        if store is not None:
            try:
                store.close()
            except Exception as cleanup_error:
                cleanup_errors.append({"resource": "object-store", "exceptionType": type(cleanup_error).__name__})
            store = None
        failure = dict(receipt, status="failed", failedAt=now(), phase=phase,
                       exceptionType=type(error).__name__, csvRows=csv_rows,
                       sourceObjectCounts=dict(object_counts), selectionCounts=dict(counts),
                       qualityIssueRows=dict(qualities), cleanupErrors=cleanup_errors)
        write_json_exclusive(directory / "failed.json", failure)
        raise


def main():
    parser = argparse.ArgumentParser(description="Prepare private named physical OSM observations from a checksummed official South Korea PBF. No geocoding, publication or country inference. Required packages: osmium 4.3.1, shapely 2.1.2, numpy 2.2.6 (Python 3.12).")
    parser.add_argument("--input", required=True, help="Absolute dated .osm.pbf bound by the source receipt")
    parser.add_argument("--source-receipt", required=True, help="Absolute complete korean-osm-download.v1 receipt JSON")
    parser.add_argument("--output", required=True, help="Absolute private .runtime directory; each run creates a new kr-osm subdirectory")
    arguments = parser.parse_args()
    try:
        result = prepare_korean_osm_data(input=arguments.input, source_receipt=arguments.source_receipt, output=arguments.output)
        print(json.dumps(result, ensure_ascii=False, sort_keys=True))
        return 0
    except Exception:
        # Provider contents and complete exception messages stay out of ordinary logs.
        print("OSM preparation failed; inspect the private failed receipt when present. No complete artifact is authorized.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
