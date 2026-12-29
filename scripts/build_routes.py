"""Stage 1b + Stage 2: Build Jabodetabek rail + TJ BRT stops, lines, line_stops, headways, and transfers.

Outputs clean README-schema JSON files to data/raw/stage2/ and a validation report
for manual review before Stage 3 (graph & POI access).
"""

from __future__ import annotations

import argparse
import json
import math
import re
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd
import requests
from shapely.geometry import Point
from shapely.strtree import STRtree

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_RAW_DIR = ROOT_DIR / "data" / "raw"
OVERPASS_DIR = DATA_RAW_DIR / "overpass"
GTFS_DIR = DATA_RAW_DIR / "gtfs_transjakarta"
STAGE2_DIR = DATA_RAW_DIR / "stage2"
CURATED_DIR = ROOT_DIR / "data" / "curated"

OVERPASS_ENDPOINTS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]

REQUEST_HEADERS = {
    "User-Agent": "JakartaTransitGuide/0.1 (Stage2-RouteBuilder; OSM+GTFS)"
}

RAIL_LINE_SPECS = [
    {
        "line_id": "KRL_B",
        "mode": "krl",
        "relations": {0: 16877210, 1: 16877212},
        "dir_labels": {0: "Jakarta Kota → Bogor", 1: "Bogor → Jakarta Kota"},
    },
    {
        "line_id": "KRL_BN",
        "mode": "krl",
        "relations": {0: 16877211, 1: 16877213},
        "dir_labels": {0: "Jakarta Kota → Nambo", 1: "Nambo → Jakarta Kota"},
    },
    {
        "line_id": "KRL_C",
        "mode": "krl",
        "relations": {0: 2922163, 1: 15094545},
        "dir_labels": {
            0: "Cikarang → Kp. Bandan (via Pasar Senen) → Cikarang",
            1: "Cikarang → Kp. Bandan (via Manggarai) → Cikarang",
        },
    },
    {
        "line_id": "KRL_R",
        "mode": "krl",
        "relations": {0: 15094546, 1: 2922215},
        "dir_labels": {
            0: "Tanah Abang → Rangkasbitung",
            1: "Rangkasbitung → Tanah Abang",
        },
    },
    {
        "line_id": "KRL_T",
        "mode": "krl",
        "relations": {0: 17193463, 1: 2922235},
        "dir_labels": {0: "Duri → Tangerang", 1: "Tangerang → Duri"},
    },
    {
        "line_id": "KRL_TP",
        "mode": "krl",
        "relations": {0: 17193008, 1: 2922237},
        "dir_labels": {
            0: "Jakarta Kota → Tanjung Priok",
            1: "Tanjung Priok → Jakarta Kota",
        },
    },
    {
        "line_id": "MRT_NS",
        "mode": "mrt",
        "relations": {0: 9677669, 1: 9677670},
        "dir_labels": {
            0: "Lebak Bulus → Bundaran HI",
            1: "Bundaran HI → Lebak Bulus",
        },
    },
    {
        "line_id": "LRTJ_S",
        "mode": "lrt_jakarta",
        "relations": {0: 10693160, 1: 10693119},
        "dir_labels": {
            0: "Kelapa Gading → Manggarai",
            1: "Manggarai → Kelapa Gading",
        },
    },
    {
        "line_id": "LRTJB_CB",
        "mode": "lrt_jabodebek",
        "relations": {0: 16036440, 1: 16036441},
        "dir_labels": {
            0: "Dukuh Atas → Harjamukti",
            1: "Harjamukti → Dukuh Atas",
        },
    },
    {
        "line_id": "LRTJB_BK",
        "mode": "lrt_jabodebek",
        "relations": {0: 16079479, 1: 16079478},
        "dir_labels": {
            0: "Dukuh Atas → Jatimulya",
            1: "Jatimulya → Dukuh Atas",
        },
    },
]

RAIL_SPEED_KMPH = {
    "krl": (38.0, 0.8, 2.0),
    "mrt": (35.0, 0.6, 1.8),
    "lrt_jakarta": (32.0, 0.6, 1.8),
    "lrt_jabodebek": (36.0, 0.7, 2.0),
}


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    )
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def normalize_name(name: str | None) -> str:
    if not name:
        return ""
    s = name.lower().strip()
    s = re.sub(r"^(stasiun|halte|terminal|shelter)\s+", "", s)
    s = re.sub(r"\b(mrt|lrt|krl|transjakarta|tj)\b", " ", s)
    s = re.sub(r"[^a-z0-9\s]", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def overpass_query(
    query: str,
    cache_path: Path,
    *,
    offline: bool = False,
    refresh: bool = False,
    timeout: int = 180,
) -> dict[str, Any]:
    if cache_path.exists() and not refresh:
        return json.loads(cache_path.read_text(encoding="utf-8"))

    if offline:
        raise FileNotFoundError(
            f"Mode --offline aktif tetapi cache tidak ditemukan: {cache_path}"
        )

    last_err: Exception | None = None
    for attempt in range(len(OVERPASS_ENDPOINTS) * 2):
        endpoint = OVERPASS_ENDPOINTS[attempt % len(OVERPASS_ENDPOINTS)]
        try:
            resp = requests.post(
                endpoint,
                data={"data": query},
                headers=REQUEST_HEADERS,
                timeout=timeout,
            )
            if resp.status_code in (429, 502, 503, 504):
                wait_s = min(30, 3 * (attempt + 1))
                print(
                    f"  [Overpass] HTTP {resp.status_code} dari {endpoint}, tunggu {wait_s}s..."
                )
                time.sleep(wait_s)
                continue
            resp.raise_for_status()
            payload = resp.json()
            if "elements" not in payload:
                raise ValueError(f"Respons Overpass tidak valid dari {endpoint}")
            cache_path.write_text(
                json.dumps(payload, ensure_ascii=False), encoding="utf-8"
            )
            return payload
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            wait_s = min(20, 2 * (attempt + 1))
            print(f"  [Overpass] Gagal ({endpoint}): {exc}. Coba ulang dalam {wait_s}s...")
            time.sleep(wait_s)

    raise RuntimeError(
        f"Gagal mengambil data Overpass untuk {cache_path.name}: {last_err}"
    )


def extract_lat_lon(el: dict[str, Any]) -> tuple[float, float] | None:
    if "lat" in el and "lon" in el:
        return float(el["lat"]), float(el["lon"])
    center = el.get("center")
    if center and "lat" in center and "lon" in center:
        return float(center["lat"]), float(center["lon"])
    return None


def is_non_operational(tags: dict[str, str]) -> bool:
    for k in ("construction", "proposed", "abandoned", "disused", "razed"):
        if k in tags:
            return True
    for k in ("railway", "highway", "public_transport"):
        if tags.get(k, "") in ("construction", "proposed", "abandoned", "disused"):
            return True
    return False


def infer_rail_mode_from_tags(tags: dict[str, str]) -> str:
    name = (tags.get("name") or "").lower()
    station_tag = (tags.get("station") or "").lower()
    subway = (tags.get("subway") or "").lower()
    light_rail = (tags.get("light_rail") or "").lower()
    network = (tags.get("network") or "").lower()
    operator = (tags.get("operator") or "").lower()
    combined = f"{name} {station_tag} {subway} {light_rail} {network} {operator}"

    if "high_speed" in combined or "whoosh" in combined or "kcic" in combined:
        return "other_rail"
    if "mrt" in combined or station_tag == "subway" or subway == "yes":
        return "mrt"
    if "jabodebek" in combined:
        return "lrt_jabodebek"
    if "lrt jakarta" in combined or "jakpro" in combined:
        return "lrt_jakarta"
    if "lrt" in combined or station_tag == "light_rail" or light_rail == "yes":
        if any(
            k in name
            for k in (
                "pegangsaan",
                "boulevard",
                "pulomas",
                "equestrian",
                "velodrome",
                "pemuda rawamangun",
                "pramuka",
                "pasar pramuka",
                "proklamasi",
                "rawamangun",
            )
        ):
            return "lrt_jakarta"
        return "lrt_jabodebek"
    if "gambir" in name and "krl" not in combined and "commuter" not in combined:
        return "other_rail"
    return "krl"


def name_similarity_match(a: str, b: str) -> bool:
    na, nb = normalize_name(a), normalize_name(b)
    if not na or not nb:
        return False
    if na == nb or na in nb or nb in na:
        return True
    # Alias umum Jabodetabek
    aliases = [
        {"tanjung priok", "tanjung priuk"},
        {"bni city", "sudirman baru"},
        {"tmii", "taman mini"},
        {"kelapa gading", "pegangsaan dua"},
        {"pramuka", "pramuka bpkp"},
        {"proklamasi", "pasar pramuka"},
        {"rawamangun", "pemuda rawamangun"},
        {"dukuh atas", "dukuh atas bni", "dukuh atas bank syariah indonesia"},
        {"bundaran hi", "bundaran hi bank dki", "bundaran hi bank jakarta"},
        {"asean", "asean headquarters"},
    ]
    for group in aliases:
        if any(g in na for g in group) and any(g in nb for g in group):
            return True
    return False


def build_rail_network(
    headways_cfg: dict[str, Any], offline: bool, refresh: bool
) -> tuple[
    dict[str, dict[str, Any]],
    list[dict[str, Any]],
    list[dict[str, Any]],
    dict[str, Any],
]:
    rail_routes_path = OVERPASS_DIR / "rail_routes.json"
    if not rail_routes_path.exists():
        raise FileNotFoundError(
            f"Cache rail_routes.json tidak ditemukan di {rail_routes_path}. Jalankan fetch_osm.py dulu."
        )
    rail_routes_raw = json.loads(rail_routes_path.read_text(encoding="utf-8"))
    rel_by_id = {
        int(el["id"]): el
        for el in rail_routes_raw.get("elements", [])
        if el.get("type") == "relation"
    }

    rel_ids_str = ",".join(
        str(rid) for spec in RAIL_LINE_SPECS for rid in spec["relations"].values()
    )
    query = f"""
[out:json][timeout:180];
rel(id:{rel_ids_str})->.rels;
(
  node(r.rels:"stop");
  node(r.rels:"stop_entry_only");
  node(r.rels:"stop_exit_only");
  node(r.rels:"platform");
  way(r.rels:"platform");
  nwr["railway"~"^(station|halt)$"](-6.65,106.20,-6.05,107.20);
);
out center tags;
""".strip()

    nodes_data = overpass_query(
        query,
        OVERPASS_DIR / "rail_jabodetabek_nodes.json",
        offline=offline,
        refresh=refresh,
    )

    elements_by_key: dict[tuple[str, int], dict[str, Any]] = {}
    station_candidates: list[dict[str, Any]] = []
    for el in nodes_data.get("elements", []):
        key = (el["type"], int(el["id"]))
        elements_by_key[key] = el
        tags = el.get("tags", {})
        if tags.get("railway") in ("station", "halt") and not is_non_operational(tags):
            coords = extract_lat_lon(el)
            if not coords:
                continue
            lat, lon = coords
            station_candidates.append(
                {
                    "type": el["type"],
                    "id": int(el["id"]),
                    "osm_id": f"{el['type']}/{el['id']}",
                    "name": (tags.get("name") or "").strip(),
                    "mode": infer_rail_mode_from_tags(tags),
                    "lat": lat,
                    "lon": lon,
                }
            )

    # Deduplicate station_candidates (prioritize node over way)
    station_candidates.sort(key=lambda x: (0 if x["type"] == "node" else 1, x["id"]))
    canonical_stations: list[dict[str, Any]] = []
    for sc in station_candidates:
        if not sc["name"] or sc["mode"] == "other_rail":
            continue
        matched = None
        for cs in canonical_stations:
            if cs["mode"] != sc["mode"]:
                continue
            if normalize_name(cs["name"]) == normalize_name(sc["name"]):
                if haversine_m(cs["lat"], cs["lon"], sc["lat"], sc["lon"]) <= 350.0:
                    matched = cs
                    break
        if matched is None:
            canonical_stations.append(sc)

    station_by_stop_id: dict[str, dict[str, Any]] = {}
    fallback_nodes_created = 0
    unresolved_members = 0

    def resolve_member_to_station(
        m_type: str, m_id: int, line_mode: str
    ) -> dict[str, Any] | None:
        nonlocal fallback_nodes_created
        el = elements_by_key.get((m_type, m_id))
        if not el:
            return None
        coords = extract_lat_lon(el)
        if not coords:
            return None
        lat, lon = coords
        mname = (el.get("tags", {}).get("name") or "").strip()

        # 1. Cocokkan langsung jika osm_id sudah merupakan stasiun kanonik
        for cs in canonical_stations:
            if cs["mode"] == line_mode and cs["osm_id"] == f"{m_type}/{m_id}":
                return cs

        # 2. Cocokkan nama + jarak <= 450m pada mode yang sama
        best_cs = None
        best_d = 99999.0
        for cs in canonical_stations:
            if cs["mode"] != line_mode:
                continue
            d = haversine_m(lat, lon, cs["lat"], cs["lon"])
            if d <= 450.0 and name_similarity_match(mname, cs["name"]) and d < best_d:
                best_cs = cs
                best_d = d
        if best_cs is not None:
            return best_cs

        # 3. Fallback stasiun terdekat pada mode yang sama <= 350m
        for cs in canonical_stations:
            if cs["mode"] != line_mode:
                continue
            d = haversine_m(lat, lon, cs["lat"], cs["lon"])
            if d <= 350.0 and d < best_d:
                best_cs = cs
                best_d = d
        if best_cs is not None:
            return best_cs

        # 4. Fallback node itu sendiri sebagai stasiun jika tidak ada elemen railway=station terpisah
        fallback_nodes_created += 1
        new_cs = {
            "type": m_type,
            "id": m_id,
            "osm_id": f"{m_type}/{m_id}",
            "name": mname or f"Stop {m_id}",
            "mode": line_mode,
            "lat": lat,
            "lon": lon,
        }
        canonical_stations.append(new_cs)
        return new_cs

    lines_out: list[dict[str, Any]] = []
    line_stops_out: list[dict[str, Any]] = []
    line_stats: list[dict[str, Any]] = []

    rail_cfg = headways_cfg["rail_lines"]
    for spec in RAIL_LINE_SPECS:
        lid = spec["line_id"]
        mode = spec["mode"]
        cfg = rail_cfg[lid]
        lines_out.append(
            {
                "id": lid,
                "mode": mode,
                "name": cfg["name"],
                "color": cfg["color"],
                "text_color": normalize_tj_text_color(cfg.get("text_color", ""), cfg["color"]),
                "first_dep": cfg["first_dep"],
                "last_dep": cfg["last_dep"],
                "is_24h": bool(cfg["is_24h"]),
            }
        )

        speed_kmph, dwell_min, min_seg = RAIL_SPEED_KMPH[mode]
        dir_summary = {}
        for direction, rel_id in spec["relations"].items():
            rel = rel_by_id.get(rel_id)
            if not rel:
                raise RuntimeError(f"Relasi rail {rel_id} ({lid}) tidak ditemukan.")

            ordered_stations: list[dict[str, Any]] = []
            for m in rel.get("members", []):
                role = (m.get("role") or "").lower()
                if role not in ("stop", "stop_entry_only", "stop_exit_only", "platform"):
                    continue
                cs = resolve_member_to_station(m["type"], int(m["ref"]), mode)
                if cs is None:
                    unresolved_members += 1
                    continue
                if ordered_stations and ordered_stations[-1]["osm_id"] == cs["osm_id"]:
                    continue
                ordered_stations.append(cs)

            total_min = 0.0
            for seq, cs in enumerate(ordered_stations):
                sid = f"{mode}_rail_{cs['osm_id'].replace('/', '_')}"
                if sid not in station_by_stop_id:
                    station_by_stop_id[sid] = {
                        "id": sid,
                        "name": cs["name"],
                        "mode": mode,
                        "stop_type": "rail",
                        "direction": None,
                        "lat": round(cs["lat"], 6),
                        "lon": round(cs["lon"], 6),
                        "osm_id": cs["osm_id"],
                        "parent_id": None,
                        "is_interchange": False,
                        "source": "osm",
                    }
                if seq == 0:
                    ride_min = 0.0
                else:
                    prev = ordered_stations[seq - 1]
                    dist_km = (
                        haversine_m(prev["lat"], prev["lon"], cs["lat"], cs["lon"])
                        / 1000.0
                    ) * 1.12
                    ride_min = round(max(min_seg, dist_km / speed_kmph * 60.0 + dwell_min), 1)
                total_min = round(total_min + ride_min, 1)

                line_stops_out.append(
                    {
                        "line_id": lid,
                        "direction": direction,
                        "seq": seq,
                        "stop_id": sid,
                        "ride_min_from_prev": ride_min,
                        "time_confidence": "headway",
                    }
                )

            dir_summary[str(direction)] = {
                "osm_relation_id": rel_id,
                "label": spec["dir_labels"][direction],
                "stop_count": len(ordered_stations),
                "first_stop": ordered_stations[0]["name"] if ordered_stations else None,
                "last_stop": ordered_stations[-1]["name"] if ordered_stations else None,
                "total_ride_min": total_min,
            }

        line_stats.append({"line_id": lid, "mode": mode, "directions": dir_summary})

    print(
        f"[Rail] {len(station_by_stop_id)} stasiun aktif dalam {len(lines_out)} lini "
        f"({len(line_stops_out)} line_stops). Fallback nodes: {fallback_nodes_created}, unresolved: {unresolved_members}."
    )
    return (
        station_by_stop_id,
        lines_out,
        line_stops_out,
        {
            "line_stats": line_stats,
            "fallback_nodes_created": fallback_nodes_created,
            "unresolved_members": unresolved_members,
        },
    )


def parse_gtfs_time_sec(t: str | float | None) -> int | None:
    if t is None or (isinstance(t, float) and math.isnan(t)):
        return None
    s = str(t).strip()
    if not s or s.lower() == "nan":
        return None
    parts = s.split(":")
    if len(parts) != 3:
        return None
    try:
        return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])
    except ValueError:
        return None


def load_osm_bus_stops_index() -> tuple[list[dict[str, Any]], STRtree | None]:
    stops_by_key: dict[str, dict[str, Any]] = {}
    for p in sorted(OVERPASS_DIR.glob("bus_stops_r*_c*.json")):
        payload = json.loads(p.read_text(encoding="utf-8"))
        for el in payload.get("elements", []):
            if el["type"] not in ("node", "way"):
                continue
            coords = extract_lat_lon(el)
            if not coords:
                continue
            oid = f"{el['type']}/{el['id']}"
            stops_by_key[oid] = {
                "osm_id": oid,
                "name": (el.get("tags", {}).get("name") or "").strip(),
                "lat": coords[0],
                "lon": coords[1],
            }
    items = list(stops_by_key.values())
    tree = STRtree([Point(x["lon"], x["lat"]) for x in items]) if items else None
    return items, tree


def normalize_tj_color(raw_hex: str, service_type: str) -> str:
    fallback_map = {
        "transjabodetabek": "#FFFF6D",
        "non_brt": "#0284C7",
        "mikrotrans": "#00609C",
        "brt": "#1D4ED8",
    }
    cleaned = str(raw_hex or "").strip().lstrip("#").upper()
    if len(cleaned) != 6:
        return fallback_map.get(service_type, "#1D4ED8")
    try:
        int(cleaned, 16)
    except ValueError:
        return fallback_map.get(service_type, "#1D4ED8")
    return f"#{cleaned}"


def normalize_tj_text_color(raw_text_hex: str, bg_hex: str) -> str:
    cleaned = str(raw_text_hex or "").strip().lstrip("#").upper()
    if len(cleaned) == 6:
        try:
            int(cleaned, 16)
            return f"#{cleaned}"
        except ValueError:
            pass
    bg = str(bg_hex or "").strip().lstrip("#")
    if len(bg) == 6:
        try:
            r = int(bg[0:2], 16)
            g = int(bg[2:4], 16)
            b = int(bg[4:6], 16)
            luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
            return "#000000" if luminance > 0.58 else "#FFFFFF"
        except ValueError:
            pass
    return "#FFFFFF"


def build_tj_brt_network(
    headways_cfg: dict[str, Any],
) -> tuple[
    dict[str, dict[str, Any]],
    list[dict[str, Any]],
    list[dict[str, Any]],
    list[dict[str, Any]],
    list[dict[str, Any]],
    dict[str, Any],
]:
    routes_df = pd.read_csv(GTFS_DIR / "routes.txt", dtype=str)
    trips_df = pd.read_csv(GTFS_DIR / "trips.txt", dtype=str)
    stops_df = pd.read_csv(GTFS_DIR / "stops.txt", dtype=str)
    stop_times_df = pd.read_csv(
        GTFS_DIR / "stop_times.txt",
        usecols=["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
        dtype=str,
    )
    transfers_df = pd.read_csv(GTFS_DIR / "transfers.txt", dtype=str)
    fare_attr_df = pd.read_csv(GTFS_DIR / "fare_attributes.txt", dtype=str)
    fare_rules_df = pd.read_csv(GTFS_DIR / "fare_rules.txt", dtype=str)

    fare_price_by_id: dict[str, int] = {}
    for _, frow in fare_attr_df.iterrows():
        fid = str(frow["fare_id"]).strip()
        try:
            fare_price_by_id[fid] = int(float(frow["price"]))
        except (TypeError, ValueError):
            fare_price_by_id[fid] = 3500

    fare_by_route: dict[str, int] = {}
    for _, frrow in fare_rules_df.iterrows():
        rid = str(frrow.get("route_id") or "").strip()
        fid = str(frrow.get("fare_id") or "").strip()
        if rid:
            fare_by_route[rid] = fare_price_by_id.get(fid, 3500)

    # Petakan child bay -> parent_station
    parent_map: dict[str, str] = {}
    gtfs_stop_meta: dict[str, dict[str, Any]] = {}
    for _, row in stops_df.iterrows():
        sid = str(row["stop_id"]).strip()
        pstat = str(row.get("parent_station") or "").strip()
        if pstat and pstat.lower() != "nan":
            parent_map[sid] = pstat
        gtfs_stop_meta[sid] = {
            "stop_id": sid,
            "name": str(row["stop_name"]).strip(),
            "lat": float(row["stop_lat"]),
            "lon": float(row["stop_lon"]),
        }

    target_descs = {"BRT", "Transjabodetabek", "Angkutan Umum Integrasi", "Mikrotrans"}
    tj_routes = routes_df[routes_df["route_desc"].isin(target_descs)].copy()
    tj_route_ids = set(tj_routes["route_id"])
    tj_trips = trips_df[trips_df["route_id"].isin(tj_route_ids)].copy()

    stop_times_tj = stop_times_df[
        stop_times_df["trip_id"].isin(set(tj_trips["trip_id"]))
    ].copy()
    stop_times_tj["seq_num"] = stop_times_tj["stop_sequence"].astype(int)
    trip_counts = stop_times_tj.groupby("trip_id").size().rename("n_stops")
    tj_trips = tj_trips.join(trip_counts, on="trip_id")
    tj_trips["n_stops"] = tj_trips["n_stops"].fillna(0).astype(int)

    # Pre-index OSM bus stops untuk menempelkan osm_id ke halte TJ GTFS
    osm_bus_items, osm_bus_tree = load_osm_bus_stops_index()
    deg_100m = 100.0 / 111000.0

    def match_osm_id(name: str, lat: float, lon: float) -> str | None:
        if osm_bus_tree is None:
            return None
        cands = []
        for idx in osm_bus_tree.query(Point(lon, lat).buffer(deg_100m)):
            item = osm_bus_items[int(idx)]
            d = haversine_m(lat, lon, item["lat"], item["lon"])
            if d <= 100.0:
                same = 0 if name_similarity_match(name, item["name"]) else 1
                cands.append((same, d, item["osm_id"]))
        if not cands:
            return None
        cands.sort(key=lambda x: (x[0], x[1]))
        return cands[0][2]

    tj_stops_by_id: dict[str, dict[str, Any]] = {}
    lines_out: list[dict[str, Any]] = []
    line_stops_out: list[dict[str, Any]] = []
    incomplete_routes: list[dict[str, Any]] = []
    line_stats: list[dict[str, Any]] = []

    main_ids = set(headways_cfg["tj_brt_defaults"]["main_corridors"]["corridor_ids"])
    main_def = headways_cfg["tj_brt_defaults"]["main_corridors"]
    cross_def = headways_cfg["tj_brt_defaults"]["cross_corridors"]
    non_brt_defs = headways_cfg["tj_non_brt_defaults"]
    overrides = headways_cfg.get("tj_brt_overrides", {})

    def select_canonical_trips_for_route(
        rid: str, rname: str
    ) -> tuple[dict[int, dict[str, Any]], str | None]:
        sub = tj_trips[tj_trips["route_id"] == rid].copy()
        if sub.empty:
            return {}, "Tidak ada trip di GTFS trips.txt"

        # 1. Prefer -R non-loop dengan service_id == SH
        non_loop_r = sub[
            sub["trip_id"].str.contains("-R", na=False)
            & ~sub["trip_headsign"].fillna("").str.contains(" dan ", case=False)
        ]
        sh_r = non_loop_r[non_loop_r["service_id"] == "SH"]
        cand = sh_r if not sh_r.empty else non_loop_r

        # 2. Fallback ke trip non-loop apa saja (mis. -P)
        if cand.empty:
            non_loop_any = sub[
                ~sub["trip_headsign"].fillna("").str.contains(" dan ", case=False)
            ]
            sh_any = non_loop_any[non_loop_any["service_id"] == "SH"]
            cand = sh_any if not sh_any.empty else non_loop_any

        selected: dict[int, dict[str, Any]] = {}
        incomplete_reason: str | None = None

        if not cand.empty:
            by_dir = cand.sort_values("n_stops", ascending=False)
            dirs_present = sorted(by_dir["direction_id"].dropna().unique().tolist())
            if len(dirs_present) >= 2:
                for d_str in dirs_present[:2]:
                    row = by_dir[by_dir["direction_id"] == d_str].iloc[0]
                    selected[int(d_str)] = row.to_dict()
            elif len(dirs_present) == 1:
                headsigns = (
                    by_dir.groupby("trip_headsign", sort=False)["n_stops"]
                    .max()
                    .sort_values(ascending=False)
                )
                if len(headsigns) >= 2:
                    top_hs = list(headsigns.index[:2])
                    for idx_dir, hs in enumerate(top_hs):
                        row = by_dir[by_dir["trip_headsign"] == hs].iloc[0]
                        selected[idx_dir] = row.to_dict()
                else:
                    row = by_dir.iloc[0]
                    loop_trips = sub[
                        sub["trip_id"].str.contains("-L", na=False)
                        | sub["trip_headsign"].fillna("").str.contains(" dan ", case=False)
                    ]
                    sh_loop = loop_trips[loop_trips["service_id"] == "SH"]
                    lcand = sh_loop if not sh_loop.empty else loop_trips
                    picked_loop = False
                    if not lcand.empty:
                        loop_row = lcand.sort_values("n_stops", ascending=False).iloc[0]
                        if int(loop_row["n_stops"]) > int(row["n_stops"] * 1.25):
                            selected[0] = loop_row.to_dict()
                            picked_loop = True
                    if not picked_loop:
                        selected[0] = row.to_dict()
                        incomplete_reason = (
                            f"Hanya tersedia 1 arah non-loop di GTFS (headsign: {row['trip_headsign']})"
                        )
        else:
            # Hanya ada trip loop (-L) di GTFS
            sh_loop = sub[sub["service_id"] == "SH"]
            loop_cand = sh_loop if not sh_loop.empty else sub
            row = loop_cand.sort_values("n_stops", ascending=False).iloc[0]
            selected[0] = row.to_dict()
            incomplete_reason = (
                f"Hanya tersedia trip loop (-L) di GTFS tanpa trip -R per arah (headsign: {row['trip_headsign']})"
            )

        return selected, incomplete_reason

    def sort_tj_key(r: pd.Series) -> tuple[int, int, str]:
        desc = str(r.get("route_desc") or "")
        group_rank = (
            0
            if desc == "BRT"
            else 1
            if desc == "Transjabodetabek"
            else 2
            if desc == "Angkutan Umum Integrasi"
            else 3
        )
        rid = str(r["route_id"])
        m = re.match(r"^(?:JAK\.?)?(\d+)(.*)$", rid, flags=re.IGNORECASE)
        if m:
            return (group_rank, int(m.group(1)), m.group(2))
        return (group_rank, 999, rid)

    tj_routes = tj_routes.copy()
    tj_routes["_sort"] = tj_routes.apply(sort_tj_key, axis=1)
    tj_routes = tj_routes.sort_values("_sort")

    for _, rrow in tj_routes.iterrows():
        rid = str(rrow["route_id"]).strip()
        desc = str(rrow.get("route_desc") or "").strip()
        short_name = str(rrow["route_short_name"]).strip()
        long_name = str(rrow["route_long_name"]).strip()
        raw_color = str(rrow.get("route_color") or "").strip()
        raw_text_color = str(rrow.get("route_text_color") or "").strip()

        if desc == "BRT":
            service_type = "brt"
            line_mode = "tj"
            line_name = f"TJ {short_name}: {long_name}"
            base_cfg = main_def if rid in main_ids else cross_def
        elif desc == "Transjabodetabek":
            service_type = "transjabodetabek"
            line_mode = "tj_non_brt"
            line_name = f"Transjabodetabek {short_name}: {long_name}"
            base_cfg = non_brt_defs["transjabodetabek"]
        elif desc == "Mikrotrans":
            service_type = "mikrotrans"
            line_mode = "mikrotrans"
            line_name = f"JakLingko {short_name}: {long_name}"
            base_cfg = non_brt_defs["mikrotrans"]
        else:
            service_type = "non_brt"
            line_mode = "tj_non_brt"
            line_name = f"TJ Non-BRT {short_name}: {long_name}"
            base_cfg = non_brt_defs["non_brt"]

        color = normalize_tj_color(raw_color, service_type)
        text_color = normalize_tj_text_color(raw_text_color, color)
        default_fare = (
            2000
            if service_type == "mikrotrans"
            else (10000 if service_type == "transjabodetabek" else 5000)
        )
        fare_idr = fare_by_route.get(rid, default_fare)

        variant_specs: list[tuple[str, str, str, dict[int, dict[str, Any]], str | None]] = []
        if rid == "12" and desc == "BRT":
            sub_12 = tj_trips[tj_trips["route_id"] == "12"]
            by_tid = {str(t["trip_id"]).strip(): t.to_dict() for _, t in sub_12.iterrows()}
            if {"12-R01", "12-R02", "12-R03", "12-R04"}.issubset(by_tid):
                variant_specs.append(
                    (
                        "TJ_12",
                        "12",
                        f"TJ {short_name}: Sunter Boulevard Barat - Penjaringan",
                        {0: by_tid["12-R02"], 1: by_tid["12-R01"]},
                        None,
                    )
                )
                variant_specs.append(
                    (
                        "TJ_12_FULL",
                        "12_FULL",
                        f"TJ {short_name} (Penuh): Tanjung Priok - Pluit",
                        {0: by_tid["12-R03"], 1: by_tid["12-R04"]},
                        None,
                    )
                )
        if not variant_specs:
            sel_default, inc_default = select_canonical_trips_for_route(rid, long_name)
            variant_specs.append((f"TJ_{rid}", rid, line_name, sel_default, inc_default))

        for line_id, ov_key, v_line_name, selected_trips, incomplete_reason in variant_specs:
            ov = overrides.get(ov_key, {})
            first_dep = ov.get("first_dep", base_cfg["first_dep"])
            last_dep = ov.get("last_dep", base_cfg["last_dep"])
            is_24h = bool(ov.get("is_24h", base_cfg["is_24h"]))

            line_entry = {
                "id": line_id,
                "mode": line_mode,
                "service_type": service_type,
                "fare_idr": fare_idr,
                "name": v_line_name,
                "color": color,
                "text_color": text_color,
                "first_dep": first_dep,
                "last_dep": last_dep,
                "is_24h": is_24h,
            }
            for opt_key in ("service_windows", "service_days", "schedule_note"):
                if opt_key in ov:
                    line_entry[opt_key] = ov[opt_key]
            lines_out.append(line_entry)

            if incomplete_reason:
                incomplete_routes.append(
                    {
                        "line_id": line_id,
                        "gtfs_route_id": rid,
                        "service_type": service_type,
                        "name": v_line_name,
                        "reason": incomplete_reason,
                        "action_needed": "Verifikasi/lengkapi arah balik di data/curated/ jika diperlukan",
                    }
                )

            dir_summary = {}
            for direction, trip_info in sorted(selected_trips.items()):
                tid = trip_info["trip_id"]
                st_rows = (
                    stop_times_tj[stop_times_tj["trip_id"] == tid]
                    .sort_values("seq_num")
                    .to_dict("records")
                )

                resolved_stops: list[dict[str, Any]] = []
                for row in st_rows:
                    raw_sid = str(row["stop_id"]).strip()
                    eff_gtfs_sid = parent_map.get(raw_sid, raw_sid)
                    meta = gtfs_stop_meta.get(eff_gtfs_sid)
                    if not meta:
                        continue
                    if resolved_stops and resolved_stops[-1]["gtfs_stop_id"] == eff_gtfs_sid:
                        continue
                    arr_sec = parse_gtfs_time_sec(row.get("arrival_time"))
                    dep_sec = parse_gtfs_time_sec(row.get("departure_time"))
                    resolved_stops.append(
                        {
                            "gtfs_stop_id": eff_gtfs_sid,
                            "name": meta["name"],
                            "lat": meta["lat"],
                            "lon": meta["lon"],
                            "arr_sec": arr_sec,
                            "dep_sec": dep_sec,
                        }
                    )

                total_min = 0.0
                for seq, st_item in enumerate(resolved_stops):
                    gsid = st_item["gtfs_stop_id"]
                    brt_sid = f"tj_brt_{gsid}"
                    non_brt_sid = f"tj_non_brt_{gsid}"
                    if brt_sid in tj_stops_by_id:
                        our_sid = brt_sid
                    elif service_type == "brt":
                        our_sid = brt_sid
                    elif non_brt_sid in tj_stops_by_id:
                        our_sid = non_brt_sid
                    elif service_type != "mikrotrans":
                        our_sid = non_brt_sid
                    else:
                        our_sid = f"mikrotrans_{gsid}"

                    if our_sid not in tj_stops_by_id:
                        osm_id = match_osm_id(st_item["name"], st_item["lat"], st_item["lon"])
                        is_brt_stop = service_type == "brt"
                        is_mikro_stop = service_type == "mikrotrans"
                        tj_stops_by_id[our_sid] = {
                            "id": our_sid,
                            "name": st_item["name"],
                            "mode": "tj"
                            if is_brt_stop
                            else "mikrotrans"
                            if is_mikro_stop
                            else "tj_non_brt",
                            "stop_type": "brt"
                            if is_brt_stop
                            else "mikrotrans"
                            if is_mikro_stop
                            else "non_brt",
                            "direction": None,
                            "lat": round(st_item["lat"], 6),
                            "lon": round(st_item["lon"], 6),
                            "osm_id": osm_id,
                            "parent_id": None,
                            "is_interchange": False,
                            "source": "gtfs_transjakarta+osm"
                            if osm_id
                            else "gtfs_transjakarta",
                        }

                    if seq == 0:
                        ride_min = 0.0
                    else:
                        prev = resolved_stops[seq - 1]
                        dt_min = None
                        if (
                            st_item["arr_sec"] is not None
                            and prev["dep_sec"] is not None
                        ):
                            diff = (st_item["arr_sec"] - prev["dep_sec"]) / 60.0
                            if 0.5 <= diff <= 25.0:
                                dt_min = round(diff, 1)
                        if dt_min is None:
                            dist_km = (
                                haversine_m(
                                    prev["lat"], prev["lon"], st_item["lat"], st_item["lon"]
                                )
                                / 1000.0
                            ) * 1.15
                            speed_kmph = (
                                14.5
                                if service_type == "mikrotrans"
                                else 42.0
                                if dist_km >= 4.0
                                else 20.0
                                if service_type == "brt"
                                else 18.0
                            )
                            min_seg = (
                                1.5
                                if service_type == "brt"
                                else 0.8
                                if service_type == "mikrotrans"
                                else 1.0
                            )
                            dt_min = round(max(min_seg, dist_km / speed_kmph * 60.0), 1)
                        ride_min = dt_min
                    total_min = round(total_min + ride_min, 1)

                    line_stops_out.append(
                        {
                            "line_id": line_id,
                            "direction": direction,
                            "seq": seq,
                            "stop_id": our_sid,
                            "ride_min_from_prev": ride_min,
                            "time_confidence": "estimated",
                        }
                    )

                dir_summary[str(direction)] = {
                    "gtfs_trip_id": tid,
                    "headsign": trip_info.get("trip_headsign"),
                    "stop_count": len(resolved_stops),
                    "first_stop": resolved_stops[0]["name"] if resolved_stops else None,
                    "last_stop": resolved_stops[-1]["name"] if resolved_stops else None,
                    "total_ride_min": total_min,
                }

            line_stats.append(
                {
                    "line_id": line_id,
                    "mode": line_mode,
                    "service_type": service_type,
                    "is_main_corridor": rid in main_ids,
                    "directions": dir_summary,
                }
            )

    def resolve_tj_stop_id(raw_id: str) -> str | None:
        eff = parent_map.get(raw_id, raw_id)
        for prefix in ("tj_brt_", "tj_non_brt_", "mikrotrans_"):
            cand = f"{prefix}{eff}"
            if cand in tj_stops_by_id:
                return cand
        return None

    # Kumpulkan transfer resmi antar halte/bus stop TJ dari GTFS transfers.txt
    gtfs_transfers: list[dict[str, Any]] = []
    for _, trow in transfers_df.iterrows():
        f_eff = resolve_tj_stop_id(str(trow["from_stop_id"]).strip())
        t_eff = resolve_tj_stop_id(str(trow["to_stop_id"]).strip())
        if f_eff and t_eff and f_eff != t_eff:
            mtt = str(trow.get("min_transfer_time") or "").strip()
            walk_min: float | None = None
            if mtt and mtt.lower() != "nan":
                try:
                    val = float(mtt)
                    if math.isfinite(val) and val > 0.0:
                        walk_min = round(max(2.0, min(10.0, val / 60.0)), 1)
                except ValueError:
                    pass
            if walk_min is None:
                sf = tj_stops_by_id[f_eff]
                st = tj_stops_by_id[t_eff]
                d_m = haversine_m(sf["lat"], sf["lon"], st["lat"], st["lon"])
                walk_min = round(max(2.0, min(8.0, d_m * 1.2 / 75.0 + 1.0)), 1)
            gtfs_transfers.append(
                {
                    "from_stop_id": f_eff,
                    "to_stop_id": t_eff,
                    "walk_min": walk_min,
                    "origin": "gtfs_transfers",
                }
            )

    osm_matched_count = sum(1 for s in tj_stops_by_id.values() if s["osm_id"] is not None)
    brt_stop_count = sum(1 for s in tj_stops_by_id.values() if s["stop_type"] == "brt")
    nonbrt_stop_count = sum(1 for s in tj_stops_by_id.values() if s["stop_type"] == "non_brt")
    mikro_stop_count = sum(1 for s in tj_stops_by_id.values() if s["stop_type"] == "mikrotrans")
    print(
        f"[TJ + JakLingko] {len(tj_stops_by_id)} stop ({brt_stop_count} BRT, {nonbrt_stop_count} Non-BRT, {mikro_stop_count} Mikrotrans, {osm_matched_count} punya osm_id) "
        f"dalam {len(lines_out)} rute ({len(line_stops_out)} line_stops, {len(incomplete_routes)} rute parsial/single-dir)."
    )
    return (
        tj_stops_by_id,
        lines_out,
        line_stops_out,
        incomplete_routes,
        gtfs_transfers,
        {
            "osm_matched_count": osm_matched_count,
            "osm_unmatched_count": len(tj_stops_by_id) - osm_matched_count,
            "brt_stop_count": brt_stop_count,
            "nonbrt_stop_count": nonbrt_stop_count,
            "mikrotrans_stop_count": mikro_stop_count,
            "line_stats": line_stats,
        },
    )


def build_headways_table(
    lines_out: list[dict[str, Any]], headways_cfg: dict[str, Any]
) -> list[dict[str, Any]]:
    rail_cfg = headways_cfg["rail_lines"]
    main_ids = set(headways_cfg["tj_brt_defaults"]["main_corridors"]["corridor_ids"])
    main_def = headways_cfg["tj_brt_defaults"]["main_corridors"]
    cross_def = headways_cfg["tj_brt_defaults"]["cross_corridors"]
    non_brt_defs = headways_cfg["tj_non_brt_defaults"]
    overrides = headways_cfg.get("tj_brt_overrides", {})

    rows: list[dict[str, Any]] = []
    for line in lines_out:
        lid = line["id"]
        if lid in rail_cfg:
            hw_map = rail_cfg[lid]["headway"]
            conf = rail_cfg[lid]["confidence"]
        elif line.get("mode") in ("tj_non_brt", "mikrotrans"):
            rid = lid.removeprefix("TJ_")
            stype = line.get("service_type") or (
                "mikrotrans" if line.get("mode") == "mikrotrans" else "non_brt"
            )
            base = non_brt_defs.get(stype, non_brt_defs["non_brt"])
            hw_map = overrides.get(rid, {}).get("headway", base["headway"])
            conf = base["confidence"]
        else:
            rid = lid.removeprefix("TJ_")
            base = main_def if rid in main_ids else cross_def
            hw_map = overrides.get(rid, {}).get("headway", base["headway"])
            conf = base["confidence"]

        for period in ("peak", "offpeak", "night"):
            rng = hw_map.get(period)
            if rng is None:
                continue
            rows.append(
                {
                    "line_id": lid,
                    "period": period,
                    "headway_min_low": rng[0],
                    "headway_min_high": rng[1],
                    "confidence": conf,
                }
            )
    return rows


def build_interchanges_and_transfers(
    stops_by_id: dict[str, dict[str, Any]],
    gtfs_transfers: list[dict[str, Any]],
    line_stops_out: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    interchanges_cfg = json.loads(
        (CURATED_DIR / "interchanges.json").read_text(encoding="utf-8")
    )

    lines_at_stop: dict[str, set[str]] = defaultdict(set)
    for ls in line_stops_out:
        lines_at_stop[ls["stop_id"]].add(ls["line_id"])

    transfer_map: dict[tuple[str, str], dict[str, Any]] = {}
    hub_resolutions: list[dict[str, Any]] = []

    def add_pair(s1: str, s2: str, walk_min: float, origin: str) -> None:
        if s1 == s2:
            return
        for a, b in ((s1, s2), (s2, s1)):
            cur = transfer_map.get((a, b))
            if cur is None or walk_min < cur["walk_min"]:
                transfer_map[(a, b)] = {
                    "from_stop_id": a,
                    "to_stop_id": b,
                    "walk_min": walk_min,
                    "origin": origin,
                }

    # 1. Hub curated
    for hub in interchanges_cfg["hubs"]:
        hid = hub["hub_id"]
        hlat, hlon = float(hub["lat"]), float(hub["lon"])
        radius = float(hub["radius_m"])
        walk_min = float(max(3.0, min(10.0, hub["default_walk_min"])))
        matched_ids: list[str] = []

        for mspec in hub["members"]:
            mmode = mspec["mode"]
            patterns = [p.lower() for p in mspec["name_patterns"]]
            for sid, st in stops_by_id.items():
                if st["mode"] != mmode:
                    continue
                d = haversine_m(hlat, hlon, st["lat"], st["lon"])
                if d > radius:
                    continue
                sname_l = st["name"].lower()
                if any(pat in sname_l for pat in patterns):
                    matched_ids.append(sid)

        matched_ids = sorted(set(matched_ids))
        for sid in matched_ids:
            stops_by_id[sid]["parent_id"] = hid
            stops_by_id[sid]["is_interchange"] = True

        # Buat edge transfer antar-stop berbeda di hub berdasarkan jarak jalan kaki nyata
        for i in range(len(matched_ids)):
            for j in range(i + 1, len(matched_ids)):
                s1, s2 = matched_ids[i], matched_ids[j]
                st1, st2 = stops_by_id[s1], stops_by_id[s2]
                d = haversine_m(st1["lat"], st1["lon"], st2["lat"], st2["lon"])
                if d > 650.0:
                    continue
                if st1["mode"] != st2["mode"]:
                    w = round(max(3.0, d * 1.25 / 70.0 + 1.8), 1)
                else:
                    w = round(max(2.0, d * 1.25 / 70.0 + 1.0), 1)
                add_pair(s1, s2, w, "curated_hub")

        hub_resolutions.append(
            {
                "hub_id": hid,
                "hub_name": hub["hub_name"],
                "matched_count": len(matched_ids),
                "matched_stops": [
                    f"{stops_by_id[s]['mode']}:{stops_by_id[s]['name']} ({s})"
                    for s in matched_ids
                ],
            }
        )

    # 2. GTFS transfers.txt resmi
    for tr in gtfs_transfers:
        add_pair(tr["from_stop_id"], tr["to_stop_id"], tr["walk_min"], tr["origin"])

    # 3. Spatial auto-proximity transfers via STRtree
    rail_stops = [s for s in stops_by_id.values() if s["stop_type"] == "rail"]
    brt_stops = [s for s in stops_by_id.values() if s["stop_type"] == "brt"]
    nonbrt_stops = [s for s in stops_by_id.values() if s["stop_type"] == "non_brt"]
    mikro_stops = [s for s in stops_by_id.values() if s["stop_type"] == "mikrotrans"]
    auto_proximity_list: list[dict[str, Any]] = []

    brt_tree = STRtree([Point(s["lon"], s["lat"]) for s in brt_stops]) if brt_stops else None
    nonbrt_tree = STRtree([Point(s["lon"], s["lat"]) for s in nonbrt_stops]) if nonbrt_stops else None
    mikro_tree = STRtree([Point(s["lon"], s["lat"]) for s in mikro_stops]) if mikro_stops else None
    deg_420m = 420.0 / 111000.0
    deg_250m = 250.0 / 111000.0
    deg_175m = 175.0 / 111000.0
    deg_150m = 150.0 / 111000.0
    deg_300m = 300.0 / 111000.0
    deg_100m = 100.0 / 111000.0
    deg_80m = 80.0 / 111000.0

    # 3a. Rail <-> BRT (<= 420 m)
    if brt_tree is not None:
        for rs in rail_stops:
            for idx in brt_tree.query(Point(rs["lon"], rs["lat"]).buffer(deg_420m)):
                bs = brt_stops[int(idx)]
                d = haversine_m(rs["lat"], rs["lon"], bs["lat"], bs["lon"])
                if d <= 420.0 and (rs["id"], bs["id"]) not in transfer_map:
                    w = round(max(3.0, d * 1.25 / 70.0 + 1.8), 1)
                    add_pair(rs["id"], bs["id"], w, "auto_proximity")
                    rs["is_interchange"] = True
                    bs["is_interchange"] = True
                    auto_proximity_list.append(
                        {
                            "rail_stop": f"{rs['mode']}:{rs['name']} ({rs['id']})",
                            "brt_stop": f"{bs['name']} ({bs['id']})",
                            "distance_m": round(d, 1),
                            "walk_min": w,
                        }
                    )

        # 3a-bis. BRT <-> BRT (<= 175 m, termasuk pasangan halte satu arah berseberangan jalan)
        for bs1 in brt_stops:
            for idx in brt_tree.query(Point(bs1["lon"], bs1["lat"]).buffer(deg_175m)):
                bs2 = brt_stops[int(idx)]
                if bs2["id"] == bs1["id"]:
                    continue
                d = haversine_m(bs1["lat"], bs1["lon"], bs2["lat"], bs2["lon"])
                if d <= 175.0 and (bs1["id"], bs2["id"]) not in transfer_map:
                    w = round(max(2.0, d * 1.25 / 70.0 + 1.0), 1)
                    add_pair(bs1["id"], bs2["id"], w, "auto_proximity_brt")

    # 3b. Rail <-> Non-BRT (<= 300 m) & BRT <-> Non-BRT (<= 150 m)
    if nonbrt_tree is not None:
        for rs in rail_stops:
            for idx in nonbrt_tree.query(Point(rs["lon"], rs["lat"]).buffer(deg_300m)):
                ns = nonbrt_stops[int(idx)]
                d = haversine_m(rs["lat"], rs["lon"], ns["lat"], ns["lon"])
                if d <= 300.0 and (rs["id"], ns["id"]) not in transfer_map:
                    w = round(min(10.0, max(3.0, d / 75.0 + 2.0)), 1)
                    add_pair(rs["id"], ns["id"], w, "auto_proximity_nonbrt")
                    rs["is_interchange"] = True
                    ns["is_interchange"] = True

        for bs in brt_stops:
            for idx in nonbrt_tree.query(Point(bs["lon"], bs["lat"]).buffer(deg_150m)):
                ns = nonbrt_stops[int(idx)]
                d = haversine_m(bs["lat"], bs["lon"], ns["lat"], ns["lon"])
                if d <= 150.0 and (bs["id"], ns["id"]) not in transfer_map:
                    w = round(min(10.0, max(2.5, d / 75.0 + 1.5)), 1)
                    add_pair(bs["id"], ns["id"], w, "auto_proximity_nonbrt")
                    bs["is_interchange"] = True
                    ns["is_interchange"] = True

        # 3c. Non-BRT <-> Non-BRT (<= 100 m, up to 3 nearest per stop)
        for ns1 in nonbrt_stops:
            nearby: list[tuple[float, dict[str, Any]]] = []
            for idx in nonbrt_tree.query(Point(ns1["lon"], ns1["lat"]).buffer(deg_100m)):
                ns2 = nonbrt_stops[int(idx)]
                if ns2["id"] == ns1["id"]:
                    continue
                d = haversine_m(ns1["lat"], ns1["lon"], ns2["lat"], ns2["lon"])
                if d <= 100.0:
                    nearby.append((d, ns2))
            nearby.sort(key=lambda x: x[0])
            connected = 0
            for d, ns2 in nearby:
                if connected >= 3:
                    break
                w = round(max(1.5, d / 75.0 + 1.0), 1)
                add_pair(ns1["id"], ns2["id"], w, "auto_proximity_nonbrt_local")
                connected += 1

    # 3d. Rail / BRT / Non-BRT / Mikrotrans spatial proximity transfers
    if mikro_tree is not None:
        for rs in rail_stops:
            for idx in mikro_tree.query(Point(rs["lon"], rs["lat"]).buffer(deg_250m)):
                ms = mikro_stops[int(idx)]
                d = haversine_m(rs["lat"], rs["lon"], ms["lat"], ms["lon"])
                if d <= 250.0 and (rs["id"], ms["id"]) not in transfer_map:
                    w = round(min(10.0, max(3.0, d / 75.0 + 2.0)), 1)
                    add_pair(rs["id"], ms["id"], w, "auto_proximity_mikrotrans")
                    rs["is_interchange"] = True
                    ms["is_interchange"] = True

        for bs in brt_stops:
            for idx in mikro_tree.query(Point(bs["lon"], bs["lat"]).buffer(deg_150m)):
                ms = mikro_stops[int(idx)]
                d = haversine_m(bs["lat"], bs["lon"], ms["lat"], ms["lon"])
                if d <= 150.0 and (bs["id"], ms["id"]) not in transfer_map:
                    w = round(min(10.0, max(2.5, d / 75.0 + 1.5)), 1)
                    add_pair(bs["id"], ms["id"], w, "auto_proximity_mikrotrans")
                    bs["is_interchange"] = True
                    ms["is_interchange"] = True

        for ns in nonbrt_stops:
            nearby_m: list[tuple[float, dict[str, Any]]] = []
            for idx in mikro_tree.query(Point(ns["lon"], ns["lat"]).buffer(deg_100m)):
                ms = mikro_stops[int(idx)]
                d = haversine_m(ns["lat"], ns["lon"], ms["lat"], ms["lon"])
                if d <= 100.0 and (ns["id"], ms["id"]) not in transfer_map:
                    nearby_m.append((d, ms))
            nearby_m.sort(key=lambda x: x[0])
            for d, ms in nearby_m[:2]:
                w = round(max(1.5, d / 75.0 + 1.0), 1)
                add_pair(ns["id"], ms["id"], w, "auto_proximity_mikrotrans_nonbrt")

        for ms1 in mikro_stops:
            nearby_m2: list[tuple[float, dict[str, Any]]] = []
            lset1 = lines_at_stop.get(ms1["id"], set())
            for idx in mikro_tree.query(Point(ms1["lon"], ms1["lat"]).buffer(deg_80m)):
                ms2 = mikro_stops[int(idx)]
                if ms2["id"] == ms1["id"]:
                    continue
                if lines_at_stop.get(ms2["id"], set()) == lset1:
                    continue
                d = haversine_m(ms1["lat"], ms1["lon"], ms2["lat"], ms2["lon"])
                if d <= 80.0 and (ms1["id"], ms2["id"]) not in transfer_map:
                    nearby_m2.append((d, ms2))
            nearby_m2.sort(key=lambda x: x[0])
            for d, ms2 in nearby_m2[:2]:
                w = round(max(1.5, d / 75.0 + 1.0), 1)
                add_pair(ms1["id"], ms2["id"], w, "auto_proximity_mikrotrans_local")

    transfers_clean = [
        {
            "from_stop_id": v["from_stop_id"],
            "to_stop_id": v["to_stop_id"],
            "walk_min": v["walk_min"],
        }
        for v in sorted(
            transfer_map.values(),
            key=lambda x: (x["from_stop_id"], x["to_stop_id"]),
        )
    ]
    origin_counts = Counter(v["origin"] for v in transfer_map.values())
    return transfers_clean, {
        "total_directed_transfers": len(transfers_clean),
        "by_origin": dict(origin_counts),
        "hub_resolutions": hub_resolutions,
        "auto_proximity_pairs": auto_proximity_list,
    }


def validate_schema_and_fk(
    stops: list[dict[str, Any]],
    lines: list[dict[str, Any]],
    line_stops: list[dict[str, Any]],
    headways: list[dict[str, Any]],
    transfers: list[dict[str, Any]],
) -> dict[str, Any]:
    stop_ids = {s["id"] for s in stops}
    line_ids = {l["id"] for l in lines}

    broken_ls_stop = sum(1 for x in line_stops if x["stop_id"] not in stop_ids)
    broken_ls_line = sum(1 for x in line_stops if x["line_id"] not in line_ids)
    broken_hw_line = sum(1 for x in headways if x["line_id"] not in line_ids)
    broken_tr_from = sum(1 for x in transfers if x["from_stop_id"] not in stop_ids)
    broken_tr_to = sum(1 for x in transfers if x["to_stop_id"] not in stop_ids)

    non_est_tj_ls = sum(
        1
        for x in line_stops
        if x["line_id"].startswith("TJ_") and x["time_confidence"] != "estimated"
    )
    non_est_tj_hw = sum(
        1
        for x in headways
        if x["line_id"].startswith("TJ_") and x["confidence"] != "estimated"
    )

    assert broken_ls_stop == 0, f"Broken line_stops.stop_id: {broken_ls_stop}"
    assert broken_ls_line == 0, f"Broken line_stops.line_id: {broken_ls_line}"
    assert broken_hw_line == 0, f"Broken headways.line_id: {broken_hw_line}"
    assert broken_tr_from == 0 and broken_tr_to == 0, "Broken transfer stop_id"
    assert non_est_tj_ls == 0 and non_est_tj_hw == 0, "TJ harus time_confidence='estimated'"

    return {
        "all_foreign_keys_valid": True,
        "tj_all_estimated": True,
        "broken_counts": {
            "line_stops_stop_id": broken_ls_stop,
            "line_stops_line_id": broken_ls_line,
            "headways_line_id": broken_hw_line,
            "transfers_from": broken_tr_from,
            "transfers_to": broken_tr_to,
        },
    }


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Stage 1b + Stage 2: Bangun stops, lines, line_stops, headways, transfers."
    )
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--refresh", action="store_true")
    args = parser.parse_args()

    if args.offline and args.refresh:
        raise SystemExit("Tidak bisa memakai --offline dan --refresh bersamaan.")

    STAGE2_DIR.mkdir(parents=True, exist_ok=True)
    headways_cfg = json.loads((CURATED_DIR / "headways.json").read_text(encoding="utf-8"))

    rail_stops, rail_lines, rail_line_stops, rail_meta = build_rail_network(
        headways_cfg, offline=args.offline, refresh=args.refresh
    )
    (
        brt_stops,
        brt_lines,
        brt_line_stops,
        incomplete_routes,
        gtfs_transfers,
        brt_meta,
    ) = build_tj_brt_network(headways_cfg)

    stops_by_id = {**rail_stops, **brt_stops}
    lines_out = rail_lines + brt_lines
    line_stops_out = rail_line_stops + brt_line_stops
    headways_out = build_headways_table(lines_out, headways_cfg)
    transfers_out, transfer_meta = build_interchanges_and_transfers(
        stops_by_id, gtfs_transfers, line_stops_out
    )

    stops_out = sorted(stops_by_id.values(), key=lambda s: (s["mode"], s["name"], s["id"]))
    integrity = validate_schema_and_fk(
        stops_out, lines_out, line_stops_out, headways_out, transfers_out
    )

    write_json(STAGE2_DIR / "stops.json", stops_out)
    write_json(STAGE2_DIR / "lines.json", lines_out)
    write_json(STAGE2_DIR / "line_stops.json", line_stops_out)
    write_json(STAGE2_DIR / "headways.json", headways_out)
    write_json(STAGE2_DIR / "transfers.json", transfers_out)
    write_json(CURATED_DIR / "incomplete_routes.json", incomplete_routes)

    # Cek stasiun ujung KRL penting (Rangkasbitung, Cikarang, Bogor, Nambo, Tangerang, Tanjung Priok)
    stop_names_by_mode = defaultdict(set)
    for s in stops_out:
        stop_names_by_mode[s["mode"]].add(s["name"])

    terminal_checks = {
        term: any(term.lower() in n.lower() for n in stop_names_by_mode["krl"])
        for term in ("Rangkasbitung", "Cikarang", "Bogor", "Nambo", "Tangerang", "Tanjung Pri")
    }

    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "scope": "Jabodetabek Rail (KRL, MRT, LRT Jakarta, LRT Jabodebek) + TransJakarta (BRT, Non-BRT & Transjabodetabek) + JakLingko Mikrotrans",
        "counts": {
            "stops_total": len(stops_out),
            "stops_by_mode": dict(Counter(s["mode"] for s in stops_out)),
            "stops_by_stop_type": dict(Counter(s["stop_type"] for s in stops_out)),
            "interchange_stops": sum(1 for s in stops_out if s["is_interchange"]),
            "lines_total": len(lines_out),
            "lines_by_mode": dict(Counter(l["mode"] for l in lines_out)),
            "line_stops_total": len(line_stops_out),
            "headways_total": len(headways_out),
            "transfers_directed_total": len(transfers_out),
            "incomplete_routes_count": len(incomplete_routes),
        },
        "krl_terminal_checks": terminal_checks,
        "integrity": integrity,
        "rail_details": rail_meta,
        "brt_details": brt_meta,
        "incomplete_routes": incomplete_routes,
        "transfers_summary": transfer_meta,
    }
    write_json(STAGE2_DIR / "validation_report_stage2.json", report)

    print("\n=== RINGKASAN TAHAP 2 (JABODETABEK RAIL + TJ BRT) ===")
    for k, v in report["counts"].items():
        print(f"  {k:28s}: {v}")
    print(f"  krl_terminal_checks         : {terminal_checks}")
    print(f"  integrity                   : {integrity['all_foreign_keys_valid']}")
    print(f"\nLaporan Tahap 2: {STAGE2_DIR / 'validation_report_stage2.json'}")


if __name__ == "__main__":
    main()
