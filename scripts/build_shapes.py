"""Stage 3c: Build curved polyline shapes for TransJakarta (GTFS shapes.txt) and Rail (OSM track geometry).

Outputs compact data/build/shapes.json keyed by "<line_id>|<dir>".
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

from shapely.geometry import LineString

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from build_routes import (  # noqa: E402
    GTFS_DIR,
    OVERPASS_DIR,
    RAIL_LINE_SPECS,
    haversine_m,
    overpass_query,
)

ROOT_DIR = SCRIPT_DIR.parent
STAGE2_DIR = ROOT_DIR / "data" / "raw" / "stage2"
CURATED_DIR = ROOT_DIR / "data" / "curated"
BUILD_DIR = ROOT_DIR / "data" / "build"


def build_tj_gtfs_shapes() -> dict[str, list[list[float]]]:
    report = json.loads(
        (STAGE2_DIR / "validation_report_stage2.json").read_text(encoding="utf-8")
    )
    trip_to_shape: dict[str, str] = {}
    with (GTFS_DIR / "trips.txt").open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            tid = (row.get("trip_id") or "").strip()
            sid = (row.get("shape_id") or "").strip()
            if tid and sid:
                trip_to_shape[tid] = sid

    shape_for_key: dict[str, str] = {}
    for lstat in report.get("brt_details", {}).get("line_stats", []):
        lid = lstat["line_id"]
        for d_str, info in lstat.get("directions", {}).items():
            tid = info.get("gtfs_trip_id")
            sid = trip_to_shape.get(tid or "", "")
            if sid:
                shape_for_key[f"{lid}|{d_str}"] = sid

    needed_sids = set(shape_for_key.values())
    pts_by_shape: dict[str, list[tuple[int, float, float]]] = defaultdict(list)
    with (GTFS_DIR / "shapes.txt").open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            sid = (row.get("shape_id") or "").strip()
            if sid not in needed_sids:
                continue
            try:
                seq = int(row["shape_pt_sequence"])
                lat = float(row["shape_pt_lat"])
                lon = float(row["shape_pt_lon"])
            except (KeyError, TypeError, ValueError):
                continue
            pts_by_shape[sid].append((seq, lat, lon))

    shapes_out: dict[str, list[list[float]]] = {}
    for key, sid in shape_for_key.items():
        pts = sorted(pts_by_shape.get(sid, []), key=lambda x: x[0])
        if len(pts) < 2:
            continue
        ls = LineString([(lon, lat) for _, lat, lon in pts]).simplify(
            0.00012, preserve_topology=False
        )
        coords = [[round(float(lat), 5), round(float(lon), 5)] for lon, lat in ls.coords]
        if len(coords) >= 2:
            shapes_out[key] = coords
    return shapes_out


def stitch_rail_ways(
    ways: list[list[tuple[float, float]]],
    first_stop: tuple[float, float],
    last_stop: tuple[float, float],
    straight_chain_m: float,
) -> list[list[float]] | None:
    if not ways:
        return None

    # Ikuti urutan member relasi PTv2 OSM agar rute lingkar (spt. KRL Cikarang) tidak berbalik arah
    if len(ways) == 1:
        w0 = ways[0]
        d_start = haversine_m(first_stop[0], first_stop[1], w0[0][0], w0[0][1])
        d_end = haversine_m(first_stop[0], first_stop[1], w0[-1][0], w0[-1][1])
        stitched: list[tuple[float, float]] = list(reversed(w0)) if d_end < d_start else list(w0)
    else:
        w0, w1 = ways[0], ways[1]
        d_end_to_w1 = min(
            haversine_m(w0[-1][0], w0[-1][1], w1[0][0], w1[0][1]),
            haversine_m(w0[-1][0], w0[-1][1], w1[-1][0], w1[-1][1]),
        )
        d_start_to_w1 = min(
            haversine_m(w0[0][0], w0[0][1], w1[0][0], w1[0][1]),
            haversine_m(w0[0][0], w0[0][1], w1[-1][0], w1[-1][1]),
        )
        stitched = list(reversed(w0)) if d_start_to_w1 < d_end_to_w1 else list(w0)

        for w in ways[1:]:
            tip = stitched[-1]
            d0 = haversine_m(tip[0], tip[1], w[0][0], w[0][1])
            d1 = haversine_m(tip[0], tip[1], w[-1][0], w[-1][1])
            seg = list(reversed(w)) if d1 < d0 else list(w)
            if stitched[-1] == seg[0]:
                stitched.extend(seg[1:])
            else:
                stitched.extend(seg)

    if len(stitched) < 2:
        return None

    # Untuk lini non-lingkar, balik bila seluruh poliline terbalik terhadap first_stop -> last_stop
    if haversine_m(first_stop[0], first_stop[1], last_stop[0], last_stop[1]) > 1000.0:
        d_normal = haversine_m(first_stop[0], first_stop[1], stitched[0][0], stitched[0][1]) + haversine_m(
            last_stop[0], last_stop[1], stitched[-1][0], stitched[-1][1]
        )
        d_rev = haversine_m(first_stop[0], first_stop[1], stitched[-1][0], stitched[-1][1]) + haversine_m(
            last_stop[0], last_stop[1], stitched[0][0], stitched[0][1]
        )
        if d_rev < d_normal:
            stitched.reverse()

    d_first = haversine_m(first_stop[0], first_stop[1], stitched[0][0], stitched[0][1])
    d_last = haversine_m(last_stop[0], last_stop[1], stitched[-1][0], stitched[-1][1])
    if d_first > 1500.0 or d_last > 1500.0:
        return None

    total_len = 0.0
    for i in range(1, len(stitched)):
        total_len += haversine_m(
            stitched[i - 1][0], stitched[i - 1][1], stitched[i][0], stitched[i][1]
        )
    if total_len > straight_chain_m * 2.2 + 3000.0:
        return None

    ls = LineString([(lon, lat) for lat, lon in stitched]).simplify(
        0.00012, preserve_topology=False
    )
    coords = [[round(float(lat), 5), round(float(lon), 5)] for lon, lat in ls.coords]
    return coords if len(coords) >= 2 else None


def build_rail_osm_shapes(
    *, offline: bool, refresh: bool
) -> tuple[dict[str, list[list[float]]], str]:
    rel_ids = [rid for spec in RAIL_LINE_SPECS for rid in spec["relations"].values()]
    rel_ids_str = ",".join(str(rid) for rid in rel_ids)
    query = f"""
[out:json][timeout:60];
rel(id:{rel_ids_str});
out geom;
""".strip()

    try:
        raw_geom = overpass_query(
            query,
            OVERPASS_DIR / "rail_rel_geom.json",
            offline=offline,
            refresh=refresh,
            timeout=45,
        )
    except Exception as exc:  # noqa: BLE001
        return {}, f"Lewati rail OSM geometry ({exc})"

    rel_by_id = {
        int(el["id"]): el
        for el in raw_geom.get("elements", [])
        if el.get("type") == "relation"
    }

    stops = json.loads((STAGE2_DIR / "stops.json").read_text(encoding="utf-8"))
    stop_by_id = {s["id"]: s for s in stops}
    line_stops = json.loads((STAGE2_DIR / "line_stops.json").read_text(encoding="utf-8"))
    grouped_ls: dict[tuple[str, int], list[dict[str, Any]]] = defaultdict(list)
    for ls in line_stops:
        grouped_ls[(ls["line_id"], int(ls["direction"]))].append(ls)

    shapes_out: dict[str, list[list[float]]] = {}
    for spec in RAIL_LINE_SPECS:
        lid = spec["line_id"]
        for direction, rel_id in spec["relations"].items():
            rel = rel_by_id.get(rel_id)
            seq_rows = sorted(
                grouped_ls.get((lid, int(direction)), []),
                key=lambda x: int(x["seq"]),
            )
            if not rel or len(seq_rows) < 2:
                continue

            stop_pts = [
                (stop_by_id[r["stop_id"]]["lat"], stop_by_id[r["stop_id"]]["lon"])
                for r in seq_rows
                if r["stop_id"] in stop_by_id
            ]
            if len(stop_pts) < 2:
                continue

            straight_chain_m = sum(
                haversine_m(
                    stop_pts[i - 1][0],
                    stop_pts[i - 1][1],
                    stop_pts[i][0],
                    stop_pts[i][1],
                )
                for i in range(1, len(stop_pts))
            )

            ways: list[list[tuple[float, float]]] = []
            for m in rel.get("members", []):
                if m.get("type") != "way":
                    continue
                role = (m.get("role") or "").strip().lower()
                if role not in ("", "forward", "backward"):
                    continue
                geom = m.get("geometry") or []
                pts = [
                    (float(p["lat"]), float(p["lon"]))
                    for p in geom
                    if "lat" in p and "lon" in p
                ]
                if len(pts) >= 2:
                    ways.append(pts)

            stitched = stitch_rail_ways(ways, stop_pts[0], stop_pts[-1], straight_chain_m)
            if stitched:
                shapes_out[f"{lid}|{direction}"] = stitched

    return shapes_out, "OK"


def _find_matching_stops(
    stops: list[dict[str, Any]],
    spec: dict[str, Any],
    anchor: tuple[float, float],
    max_dist_m: float = 650.0,
) -> list[dict[str, Any]]:
    mode = str(spec.get("mode") or "").strip().lower()
    exact_name = str(spec.get("exact_name") or "").strip().lower()
    needle = str(spec.get("name_contains") or "").strip().lower()
    cands: list[tuple[float, dict[str, Any]]] = []
    for s in stops:
        if str(s.get("mode") or "").strip().lower() != mode:
            continue
        sname_l = str(s.get("name") or "").strip().lower()
        if exact_name and sname_l != exact_name:
            continue
        if needle and needle not in sname_l:
            continue
        d = haversine_m(float(s["lat"]), float(s["lon"]), anchor[0], anchor[1])
        if d <= max_dist_m:
            cands.append((d, s))
    cands.sort(key=lambda item: item[0])
    if not cands:
        return []
    if exact_name:
        return [cands[0][1]]
    # Utamakan pemberhentian terdekat (dan varian terdekat lainnya dalam radius 150 m dari yang terdekat, mis. non-BRT/arah berlawanan)
    best_d = cands[0][0]
    return [s for d, s in cands if d <= best_d + 150.0]


def _polyline_length_m(coords: list[list[float]]) -> float:
    return sum(
        haversine_m(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1])
        for i in range(1, len(coords))
    )


def build_transfer_shapes() -> tuple[dict[str, dict[str, Any]], int]:
    curated_path = CURATED_DIR / "transfer_paths.json"
    stops_path = BUILD_DIR / "stops.json"
    if not curated_path.exists() or not stops_path.exists():
        return {}, 0

    entries = json.loads(curated_path.read_text(encoding="utf-8"))
    stops = json.loads(stops_path.read_text(encoding="utf-8"))
    out: dict[str, dict[str, Any]] = {}
    matched_entries = 0

    for item in entries:
        label = str(item.get("label") or "Skybridge / JPO")
        raw_coords = [[round(float(p[0]), 6), round(float(p[1]), 6)] for p in item.get("coords", [])]
        if len(raw_coords) < 2:
            continue
        from_stops = _find_matching_stops(stops, item["from"], (raw_coords[0][0], raw_coords[0][1]))
        to_stops = _find_matching_stops(stops, item["to"], (raw_coords[-1][0], raw_coords[-1][1]))
        if not from_stops or not to_stops:
            print(f"  [WARN] transfer_paths tidak cocok stop: {label} (from={len(from_stops)}, to={len(to_stops)})")
            continue

        matched_entries += 1
        for fs in from_stops:
            for ts in to_stops:
                if fs["id"] == ts["id"]:
                    continue
                pts = [list(p) for p in raw_coords]
                fpt = [round(float(fs["lat"]), 6), round(float(fs["lon"]), 6)]
                tpt = [round(float(ts["lat"]), 6), round(float(ts["lon"]), 6)]
                if haversine_m(fpt[0], fpt[1], pts[0][0], pts[0][1]) > 10.0:
                    pts.insert(0, fpt)
                if haversine_m(tpt[0], tpt[1], pts[-1][0], pts[-1][1]) > 10.0:
                    pts.append(tpt)

                dist_m = round(_polyline_length_m(pts))
                dur_min = max(1, round(dist_m / 75.0))
                fwd_key = f"{fs['id']}|{ts['id']}"
                rev_key = f"{ts['id']}|{fs['id']}"
                out[fwd_key] = {
                    "coords": pts,
                    "distanceM": dist_m,
                    "durationMin": dur_min,
                    "streetNames": [label],
                    "source": "curated_skybridge",
                }
                out[rev_key] = {
                    "coords": list(reversed(pts)),
                    "distanceM": dist_m,
                    "durationMin": dur_min,
                    "streetNames": [label],
                    "source": "curated_skybridge",
                }
                print(f"  [TRANSFER] {fs['id']} ({fs['name']}) <-> {ts['id']} ({ts['name']}): {dist_m} m ({label})")

    transfers_path = BUILD_DIR / "transfers.json"
    auto_synthesized = 0
    if transfers_path.exists():
        stop_by_id = {s["id"]: s for s in stops}
        transfers = json.loads(transfers_path.read_text(encoding="utf-8"))
        for tr in transfers:
            u = tr["from_stop_id"]
            v = tr["to_stop_id"]
            su = stop_by_id.get(u)
            sv = stop_by_id.get(v)
            if not su or not sv:
                continue
            if su.get("stop_type") not in ("rail", "brt") or sv.get("stop_type") not in ("rail", "brt"):
                continue
            fwd_key = f"{u}|{v}"
            rev_key = f"{v}|{u}"
            if fwd_key in out:
                continue
            d = haversine_m(float(su["lat"]), float(su["lon"]), float(sv["lat"]), float(sv["lon"]))
            if d > 180.0:
                continue
            pts = [
                [round(float(su["lat"]), 6), round(float(su["lon"]), 6)],
                [round(float(sv["lat"]), 6), round(float(sv["lon"]), 6)],
            ]
            dist_m = max(15, round(d * 1.15))
            dur_min = max(1, round(dist_m / 65.0))
            label = (
                "JPO Penghubung Halte"
                if su.get("stop_type") == "brt" and sv.get("stop_type") == "brt"
                else "JPO / Skybridge Integrasi"
            )
            out[fwd_key] = {
                "coords": pts,
                "distanceM": dist_m,
                "durationMin": dur_min,
                "streetNames": [label],
                "source": "curated_skybridge",
            }
            out[rev_key] = {
                "coords": list(reversed(pts)),
                "distanceM": dist_m,
                "durationMin": dur_min,
                "streetNames": [label],
                "source": "curated_skybridge",
            }
            auto_synthesized += 1

    print(f"  [TRANSFER SUMMARY] {matched_entries} koridor kurasi, {auto_synthesized} pasangan JPO/skybridge langsung (<=180m)")
    return out, matched_entries


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Stage 3c: Bangun data/build/shapes.json dari GTFS shapes.txt dan geometri rel OSM."
    )
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--refresh", action="store_true")
    args = parser.parse_args()

    if args.offline and args.refresh:
        raise SystemExit("Tidak bisa memakai --offline dan --refresh bersamaan.")

    tj_shapes = build_tj_gtfs_shapes()
    rail_shapes, rail_status = build_rail_osm_shapes(
        offline=args.offline, refresh=args.refresh
    )
    all_shapes = {**tj_shapes, **rail_shapes}
    transfer_shapes, matched_entries = build_transfer_shapes()

    BUILD_DIR.mkdir(parents=True, exist_ok=True)
    out_path = BUILD_DIR / "shapes.json"
    out_path.write_text(
        json.dumps(all_shapes, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    transfer_out_path = BUILD_DIR / "transfer_shapes.json"
    transfer_out_path.write_text(
        json.dumps(transfer_shapes, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    total_pts = sum(len(v) for v in all_shapes.values())
    size_bytes = out_path.stat().st_size
    transfer_size = transfer_out_path.stat().st_size
    print("\n=== RINGKASAN TAHAP 3c (SHAPES RUTE TRANSIT) ===")
    print(f"  TJ GTFS shapes   : {len(tj_shapes)}")
    print(f"  Rail OSM shapes  : {len(rail_shapes)} ({rail_status})")
    print(f"  Total shapes     : {len(all_shapes)} ({total_pts} titik)")
    print(f"  Ukuran shapes    : {size_bytes} bytes ({out_path})")
    print(f"  Transfer shapes  : {len(transfer_shapes)} arah ({matched_entries} koridor, {transfer_size} bytes -> {transfer_out_path})")


if __name__ == "__main__":
    main()
