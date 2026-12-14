"""Stage 1: Fetch and validate Jakarta transit stops from OSM Overpass & official GTFS.

Saves per-mode / per-stop_type JSON files in data/raw/stops/ and produces
data/raw/validation_report_stage1.json for manual validation before Stage 2.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import time
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd
import requests
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, mapping
from shapely.ops import polygonize, unary_union
from shapely.strtree import STRtree

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_RAW_DIR = ROOT_DIR / "data" / "raw"
OVERPASS_DIR = DATA_RAW_DIR / "overpass"
GTFS_DIR = DATA_RAW_DIR / "gtfs_transjakarta"
STOPS_DIR = DATA_RAW_DIR / "stops"
CURATED_DIR = ROOT_DIR / "data" / "curated"

OVERPASS_ENDPOINTS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]

TJ_GTFS_URL = "https://gtfs.transjakarta.co.id/files/file_gtfs.zip"
GREATER_JKT_BBOX = (-6.42, 106.64, -6.06, 107.03)  # south, west, north, east
BUS_GRID_BBOX = (-6.39, 106.67, -6.07, 106.99)
BUS_GRID_ROWS = 4
BUS_GRID_COLS = 4

REQUEST_HEADERS = {
    "User-Agent": "JakartaTransitGuide/0.1 (Stage1-DataPipeline; OSM+GTFS validation)"
}

_LAST_OVERPASS_CALL = 0.0


def ensure_dirs() -> None:
    for d in (DATA_RAW_DIR, OVERPASS_DIR, GTFS_DIR, STOPS_DIR, CURATED_DIR):
        d.mkdir(parents=True, exist_ok=True)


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


def normalize_name_strict(name: str | None) -> str:
    if not name:
        return ""
    s = name.lower().strip()
    s = re.sub(r"[^a-z0-9\s]", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def overpass_query(
    query: str,
    cache_path: Path,
    *,
    offline: bool = False,
    refresh: bool = False,
    timeout: int = 120,
) -> dict[str, Any]:
    global _LAST_OVERPASS_CALL

    if cache_path.exists() and not refresh:
        return json.loads(cache_path.read_text(encoding="utf-8"))

    if offline:
        raise FileNotFoundError(
            f"Mode --offline aktif tetapi cache tidak ditemukan: {cache_path}"
        )

    last_err: Exception | None = None
    for attempt in range(len(OVERPASS_ENDPOINTS) * 2):
        endpoint = OVERPASS_ENDPOINTS[attempt % len(OVERPASS_ENDPOINTS)]
        elapsed = time.time() - _LAST_OVERPASS_CALL
        if elapsed < 2.0:
            time.sleep(2.0 - elapsed)

        try:
            _LAST_OVERPASS_CALL = time.time()
            resp = requests.post(
                endpoint,
                data={"data": query},
                headers=REQUEST_HEADERS,
                timeout=timeout,
            )
            if resp.status_code in (429, 502, 503, 504):
                wait_s = min(30, 3 * (2 ** (attempt // len(OVERPASS_ENDPOINTS))))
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


def fetch_dki_boundary(offline: bool, refresh: bool) -> Polygon | MultiPolygon:
    cache_raw = OVERPASS_DIR / "dki_boundary_raw.json"
    geojson_path = DATA_RAW_DIR / "dki_boundary.geojson"

    query = """
[out:json][timeout:120];
relation["boundary"="administrative"]["admin_level"="4"]["name"~"Daerah Khusus.*Jakarta|^DKI Jakarta$|^Jakarta$",i];
out geom;
""".strip()

    data = overpass_query(query, cache_raw, offline=offline, refresh=refresh)
    relations = [el for el in data.get("elements", []) if el.get("type") == "relation"]
    if not relations:
        raise RuntimeError("Relasi batas wilayah DKI Jakarta tidak ditemukan di Overpass.")

    # Pilih relasi yang mengandung kata Jakarta dan memiliki paling banyak member outer
    relations.sort(
        key=lambda r: (
            "jakarta" in (r.get("tags", {}).get("name", "")).lower(),
            len(r.get("members", [])),
        ),
        reverse=True,
    )
    rel = relations[0]

    outer_lines: list[LineString] = []
    inner_lines: list[LineString] = []
    for m in rel.get("members", []):
        if m.get("type") != "way" or not m.get("geometry"):
            continue
        coords = [(pt["lon"], pt["lat"]) for pt in m["geometry"]]
        if len(coords) < 2:
            continue
        line = LineString(coords)
        role = m.get("role", "outer")
        if role == "inner":
            inner_lines.append(line)
        else:
            outer_lines.append(line)

    outer_polys = list(polygonize(unary_union(outer_lines)))
    if not outer_polys:
        raise RuntimeError("Gagal membentuk polygon dari relasi batas DKI Jakarta.")

    dki_geom = unary_union(outer_polys)
    if inner_lines:
        inner_polys = list(polygonize(unary_union(inner_lines)))
        if inner_polys:
            dki_geom = dki_geom.difference(unary_union(inner_polys))

    if not dki_geom.is_valid:
        dki_geom = dki_geom.buffer(0)

    # Sanity checks dari rencana
    interior_checks = {
        "Monas": (-6.1754, 106.8272),
        "Lebak Bulus": (-6.2894, 106.7749),
        "Tanjung Priok": (-6.1105, 106.8815),
    }
    exterior_checks = {
        "Depok": (-6.3900, 106.8200),
        "Bekasi": (-6.2300, 107.0000),
        "Tangerang": (-6.1800, 106.6300),
    }

    for label, (lat, lon) in interior_checks.items():
        if not dki_geom.covers(Point(lon, lat)):
            raise AssertionError(f"Sanity check gagal: {label} seharusnya DI DALAM DKI!")
    for label, (lat, lon) in exterior_checks.items():
        if dki_geom.covers(Point(lon, lat)):
            raise AssertionError(f"Sanity check gagal: {label} seharusnya DI LUAR DKI!")

    geojson_obj = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "osm_id": f"relation/{rel['id']}",
                    "name": rel.get("tags", {}).get("name", "DKI Jakarta"),
                },
                "geometry": mapping(dki_geom),
            }
        ],
    }
    geojson_path.write_text(
        json.dumps(geojson_obj, ensure_ascii=False), encoding="utf-8"
    )
    print(
        f"[DKI Boundary] OK ({rel.get('tags', {}).get('name')}, relation/{rel['id']}), "
        f"sanity check 3 titik dalam & 3 titik luar lulus."
    )
    return dki_geom


def check_gtfs_availability(offline: bool, refresh: bool) -> dict[str, Any]:
    status_path = DATA_RAW_DIR / "gtfs_status.json"
    zip_path = GTFS_DIR / "file_gtfs.zip"

    if status_path.exists() and zip_path.exists() and not refresh:
        return json.loads(status_path.read_text(encoding="utf-8"))

    if offline:
        if status_path.exists():
            return json.loads(status_path.read_text(encoding="utf-8"))
        raise FileNotFoundError("Mode --offline aktif tetapi gtfs_status.json belum ada.")

    status: dict[str, Any] = {
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "operators": {
            "transjakarta": {
                "url": TJ_GTFS_URL,
                "gtfs_available": False,
                "status": "unknown",
            },
            "krl": {
                "gtfs_available": False,
                "note": "Tidak ada feed GTFS statis resmi di Mobility Database; validasi nama memakai data curated resmi KAI Commuter.",
            },
            "mrt": {
                "gtfs_available": False,
                "note": "Tidak ada feed GTFS statis resmi di Mobility Database; validasi nama memakai data curated resmi PT MRT Jakarta.",
            },
            "lrt_jakarta": {
                "gtfs_available": False,
                "note": "Tidak ada feed GTFS statis resmi di Mobility Database; validasi nama memakai data curated resmi PT LRT Jakarta.",
            },
            "lrt_jabodebek": {
                "gtfs_available": False,
                "note": "Tidak ada feed GTFS statis resmi di Mobility Database; validasi nama memakai data curated resmi KAI LRT Jabodebek.",
            },
        },
        "portals_checked": {},
    }

    # Unduh GTFS TransJakarta
    print(f"[GTFS] Mengunduh GTFS resmi TransJakarta dari {TJ_GTFS_URL}...")
    try:
        resp = requests.get(TJ_GTFS_URL, headers=REQUEST_HEADERS, timeout=90)
        resp.raise_for_status()
        zip_path.write_bytes(resp.content)
        with zipfile.ZipFile(zip_path, "r") as zf:
            names = zf.namelist()
            for fname in names:
                if fname.endswith(".txt"):
                    zf.extract(fname, GTFS_DIR)
        status["operators"]["transjakarta"].update(
            {
                "gtfs_available": True,
                "status": f"HTTP {resp.status_code}",
                "zip_bytes": len(resp.content),
                "files": sorted(names),
            }
        )
        print(
            f"[GTFS] TransJakarta GTFS berhasil diunduh ({len(resp.content):,} bytes, {len(names)} file)."
        )
    except Exception as exc:  # noqa: BLE001
        status["operators"]["transjakarta"].update(
            {"gtfs_available": False, "status": f"error: {exc}"}
        )
        raise RuntimeError(f"Gagal mengunduh GTFS resmi TransJakarta: {exc}") from exc

    # Cek ringan ketersediaan portal open data & Mobility Database
    for key, url in {
        "satudata_jakarta": "https://satudata.jakarta.go.id/",
        "mobility_database": "https://mobilitydatabase.org/",
    }.items():
        try:
            r = requests.head(url, headers=REQUEST_HEADERS, timeout=15, allow_redirects=True)
            status["portals_checked"][key] = {"url": url, "http_status": r.status_code}
        except Exception as exc:  # noqa: BLE001
            status["portals_checked"][key] = {"url": url, "error": str(exc)}

    status_path.write_text(
        json.dumps(status, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return status


def classify_gtfs_route_row(row: pd.Series) -> str:
    short_name = str(row.get("route_short_name", "") or "").strip()
    long_name = str(row.get("route_long_name", "") or "").strip()
    desc = str(row.get("route_desc", "") or "").strip()
    desc_lower = desc.lower()
    upper_short = short_name.upper()

    if desc_lower == "brt":
        return "brt"
    if desc_lower == "mikrotrans":
        return "mikrotrans"
    if desc_lower in {
        "angkutan umum integrasi",
        "transjabodetabek",
        "rusun",
        "royaltrans",
        "bus wisata",
    }:
        return "non_brt"

    combined = f"{short_name} {long_name} {desc}".lower()

    if upper_short.startswith("JAK") or "mikrotrans" in combined or "jaklingko" in combined:
        return "mikrotrans"

    if "non brt" in combined or "non-brt" in combined or "royaltrans" in combined:
        return "non_brt"
    if "transjabodetabek" in combined or "rusun" in combined or "wisata" in combined:
        return "non_brt"
    if "brt" in combined or "koridor" in combined:
        if "non" not in combined:
            return "brt"

    if re.fullmatch(r"(?:M)?(?:[1-9]|1[0-4])", upper_short):
        return "brt"

    return "non_brt"


def load_transjakarta_gtfs(
    dki_geom: Polygon | MultiPolygon,
) -> dict[str, Any]:
    stops_df = pd.read_csv(GTFS_DIR / "stops.txt", dtype=str)
    routes_df = pd.read_csv(GTFS_DIR / "routes.txt", dtype=str)
    trips_df = pd.read_csv(GTFS_DIR / "trips.txt", dtype=str)
    stop_times_df = pd.read_csv(
        GTFS_DIR / "stop_times.txt", usecols=["trip_id", "stop_id"], dtype=str
    )

    routes_df["tj_category"] = routes_df.apply(classify_gtfs_route_row, axis=1)
    route_cat_map = dict(zip(routes_df["route_id"], routes_df["tj_category"]))
    route_short_map = dict(
        zip(
            routes_df["route_id"],
            routes_df["route_short_name"].fillna("").astype(str).str.strip(),
        )
    )

    # Kumpulan kode rute per kategori untuk mencocokkan tag `ref` pada relasi OSM
    route_refs_by_cat: dict[str, set[str]] = defaultdict(set)
    for _, r in routes_df.iterrows():
        ref = str(r.get("route_short_name") or "").strip().upper()
        if ref:
            route_refs_by_cat[r["tj_category"]].add(ref)

    # Petakan child bay (mis. G*) ke parent_station (H*) agar halte BRT tidak dihitung per teluk
    parent_map: dict[str, str] = {}
    for _, row in stops_df.iterrows():
        sid = str(row["stop_id"]).strip()
        pstat = str(row.get("parent_station") or "").strip()
        if pstat and pstat.lower() != "nan":
            parent_map[sid] = pstat

    trip_route_map = dict(zip(trips_df["trip_id"], trips_df["route_id"]))
    stop_times_df["route_id"] = stop_times_df["trip_id"].map(trip_route_map)
    stop_times_df = stop_times_df.dropna(subset=["route_id"])
    stop_times_df["tj_category"] = stop_times_df["route_id"].map(route_cat_map)
    stop_times_df["route_short"] = stop_times_df["route_id"].map(route_short_map)

    stop_cats: dict[str, set[str]] = defaultdict(set)
    stop_routes: dict[str, set[str]] = defaultdict(set)
    for sid, cat, rshort in zip(
        stop_times_df["stop_id"],
        stop_times_df["tj_category"],
        stop_times_df["route_short"],
    ):
        eff_sid = parent_map.get(str(sid).strip(), str(sid).strip())
        if pd.notna(cat):
            stop_cats[eff_sid].add(str(cat))
        if pd.notna(rshort) and rshort:
            stop_routes[eff_sid].add(str(rshort))

    gtfs_stops: list[dict[str, Any]] = []
    for _, row in stops_df.iterrows():
        sid = str(row["stop_id"]).strip()
        pstat = str(row.get("parent_station") or "").strip()
        if pstat and pstat.lower() != "nan":
            continue  # Lewati child bay; sudah digabung ke parent_station

        loc_type = str(row.get("location_type") or "").strip()
        if loc_type.lower() == "nan":
            loc_type = ""
        is_brt_shelter = sid.upper().startswith("H") or loc_type == "1"

        lat = float(row["stop_lat"])
        lon = float(row["stop_lon"])
        name = str(row["stop_name"]).strip()
        cats = set(stop_cats.get(sid, set()))

        if not is_brt_shelter and "brt" in cats:
            cats.discard("brt")
            cats.add("non_brt")

        # Fallback dari stop_id jika halte tidak terhubung langsung di stop_times
        if not cats:
            if sid.upper().startswith("H") or "koridor" in name.lower():
                cats = {"brt"}
            elif sid.upper().startswith("B"):
                cats = {"non_brt"}
            elif sid.upper().startswith("C") or "jak" in name.lower():
                cats = {"mikrotrans"}

        # Prioritas kategori utama
        if "brt" in cats and is_brt_shelter:
            primary_cat = "brt"
        elif "non_brt" in cats:
            primary_cat = "non_brt"
        elif "mikrotrans" in cats:
            primary_cat = "mikrotrans"
        else:
            primary_cat = "unknown"

        in_dki = bool(dki_geom.covers(Point(lon, lat)))
        gtfs_stops.append(
            {
                "stop_id": sid,
                "name": name,
                "norm_name": normalize_name(name),
                "lat": lat,
                "lon": lon,
                "in_dki": in_dki,
                "primary_category": primary_cat,
                "categories": sorted(cats),
                "route_refs": sorted(stop_routes.get(sid, set())),
                "location_type": loc_type,
                "parent_station": "",
            }
        )

    cat_counts_dki = Counter(s["primary_category"] for s in gtfs_stops if s["in_dki"])
    print(
        f"[GTFS] Parsed {len(gtfs_stops)} stops ({sum(1 for s in gtfs_stops if s['in_dki'])} di DKI): "
        f"{dict(cat_counts_dki)}"
    )
    return {
        "stops": gtfs_stops,
        "route_refs_by_cat": {k: sorted(v) for k, v in route_refs_by_cat.items()},
        "routes_count": len(routes_df),
    }


def extract_lat_lon(el: dict[str, Any]) -> tuple[float, float] | None:
    if "lat" in el and "lon" in el:
        return float(el["lat"]), float(el["lon"])
    center = el.get("center")
    if center and "lat" in center and "lon" in center:
        return float(center["lat"]), float(center["lon"])
    return None


def is_non_operational(tags: dict[str, str]) -> str | None:
    for k in ("construction", "proposed", "abandoned", "disused", "razed"):
        if k in tags:
            return f"{k}={tags[k]}"
    for k in ("railway", "highway", "public_transport", "amenity"):
        val = tags.get(k, "")
        if val in ("construction", "proposed", "abandoned", "disused"):
            return f"{k}={val}"
    return None


def classify_rail_station(
    tags: dict[str, str], rel_infos: list[dict[str, Any]]
) -> str:
    name = (tags.get("name") or "").lower()
    station_tag = (tags.get("station") or "").lower()
    subway = (tags.get("subway") or "").lower()
    light_rail = (tags.get("light_rail") or "").lower()
    network = (tags.get("network") or "").lower()
    operator = (tags.get("operator") or "").lower()

    rel_text = " ".join(
        f"{r.get('route','')} {r.get('name','')} {r.get('network','')} {r.get('operator','')}"
        for r in rel_infos
    ).lower()
    combined = f"{name} {station_tag} {subway} {light_rail} {network} {operator} {rel_text}"

    if "high_speed" in combined or "whoosh" in combined or "kcic" in combined:
        return "other_rail"
    if "mrt" in combined or station_tag == "subway" or subway == "yes":
        return "mrt"
    if "jabodebek" in combined:
        return "lrt_jabodebek"
    if "lrt jakarta" in combined or "jakpro" in combined:
        return "lrt_jakarta"
    if "lrt" in combined or station_tag == "light_rail" or light_rail == "yes":
        # Bedakan LRT Jakarta vs LRT Jabodebek berdasarkan nama/relasi bila tag ambigu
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
            )
        ):
            return "lrt_jakarta"
        return "lrt_jabodebek"
    if "gambir" in name and "krl" not in combined and "commuter" not in combined:
        return "other_rail"
    if (
        "krl" in combined
        or "commuter" in combined
        or "kai commuter" in combined
        or "kci" in combined
        or "kereta api indonesia" in operator
        or "kai" in operator
        or tags.get("railway") in ("station", "halt")
    ):
        return "krl"
    return "other_rail"


def deduplicate_rail_elements(
    elements: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Gabungkan elemen OSM (mis. node + way) yang merepresentasikan stasiun fisik yang sama."""
    # Urutkan agar node railway=station diprioritaskan sebagai elemen utama
    def priority(item: dict[str, Any]) -> tuple[int, int]:
        el = item["raw"]
        tags = el.get("tags", {})
        is_node = 0 if el["type"] == "node" else 1
        is_station = 0 if tags.get("railway") == "station" else 1
        return (is_node, is_station)

    ordered = sorted(elements, key=priority)
    clusters: list[dict[str, Any]] = []

    for item in ordered:
        norm = normalize_name(item["name"])
        matched_cluster = None
        if norm:
            for c in clusters:
                if c["mode"] != item["mode"]:
                    continue
                if normalize_name(c["name"]) == norm:
                    dist = haversine_m(c["lat"], c["lon"], item["lat"], item["lon"])
                    if dist <= 250.0:
                        matched_cluster = c
                        break
        if matched_cluster is None:
            item["merged_osm_ids"] = [item["osm_id"]]
            clusters.append(item)
        else:
            matched_cluster["merged_osm_ids"].append(item["osm_id"])
            matched_cluster["route_relation_ids"] = sorted(
                set(matched_cluster["route_relation_ids"])
                | set(item["route_relation_ids"])
            )
            matched_cluster["route_refs"] = sorted(
                set(matched_cluster["route_refs"]) | set(item["route_refs"])
            )
            if not matched_cluster["name"] and item["name"]:
                matched_cluster["name"] = item["name"]

    return clusters


def fetch_and_process_rail(
    dki_geom: Polygon | MultiPolygon, offline: bool, refresh: bool
) -> dict[str, Any]:
    s, w, n, e = GREATER_JKT_BBOX
    routes_query = f"""
[out:json][timeout:120];
relation["type"="route"]["route"~"^(train|subway|light_rail|monorail)$"]({s},{w},{n},{e});
out body;
""".strip()
    stations_query = f"""
[out:json][timeout:120];
(
  nwr["railway"~"^(station|halt)$"]({s},{w},{n},{e});
  nwr["public_transport"="station"]["train"="yes"]({s},{w},{n},{e});
  nwr["public_transport"="station"]["subway"="yes"]({s},{w},{n},{e});
  nwr["public_transport"="station"]["light_rail"="yes"]({s},{w},{n},{e});
);
out center tags;
""".strip()

    rail_routes_raw = overpass_query(
        routes_query,
        OVERPASS_DIR / "rail_routes.json",
        offline=offline,
        refresh=refresh,
    )
    rail_stations_raw = overpass_query(
        stations_query,
        OVERPASS_DIR / "rail_stations.json",
        offline=offline,
        refresh=refresh,
    )

    member_to_routes: dict[tuple[str, int], list[dict[str, Any]]] = defaultdict(list)
    for rel in rail_routes_raw.get("elements", []):
        if rel.get("type") != "relation":
            continue
        tags = rel.get("tags", {})
        rinfo = {
            "id": rel["id"],
            "route": tags.get("route", ""),
            "name": tags.get("name", ""),
            "ref": tags.get("ref", ""),
            "network": tags.get("network", ""),
            "operator": tags.get("operator", ""),
        }
        for m in rel.get("members", []):
            member_to_routes[(m["type"], int(m["ref"]))].append(rinfo)

    # Bangun lookup nama relasi rute -> untuk stasiun yang tidak jadi member langsung
    active_raw: list[dict[str, Any]] = []
    excluded_non_op: list[dict[str, Any]] = []
    seen_ids: set[tuple[str, int]] = set()

    for el in rail_stations_raw.get("elements", []):
        key = (el["type"], int(el["id"]))
        if key in seen_ids:
            continue
        seen_ids.add(key)

        coords = extract_lat_lon(el)
        if not coords:
            continue
        lat, lon = coords
        tags = el.get("tags", {})
        name = (tags.get("name") or "").strip()
        non_op_reason = is_non_operational(tags)
        in_dki = bool(dki_geom.covers(Point(lon, lat)))

        rel_infos = member_to_routes.get(key, [])
        mode = classify_rail_station(tags, rel_infos)

        if non_op_reason:
            excluded_non_op.append(
                {
                    "osm_id": f"{el['type']}/{el['id']}",
                    "name": name,
                    "mode_guess": mode,
                    "in_dki": in_dki,
                    "reason": non_op_reason,
                    "lat": lat,
                    "lon": lon,
                }
            )
            continue

        route_refs = sorted(
            {
                (r.get("ref") or r.get("name") or f"rel/{r['id']}").strip()
                for r in rel_infos
            }
        )
        active_raw.append(
            {
                "raw": el,
                "osm_id": f"{el['type']}/{el['id']}",
                "name": name,
                "mode": mode,
                "lat": lat,
                "lon": lon,
                "in_dki": in_dki,
                "route_relation_ids": sorted({int(r["id"]) for r in rel_infos}),
                "route_refs": route_refs,
                "tags": tags,
            }
        )

    deduped = deduplicate_rail_elements(active_raw)
    print(
        f"[Rail] {len(active_raw)} elemen aktif -> {len(deduped)} stasiun unik "
        f"(ditolak non-operasional: {len(excluded_non_op)})."
    )
    return {
        "stations": deduped,
        "excluded_non_operational": excluded_non_op,
        "routes_count": len(rail_routes_raw.get("elements", [])),
    }


def fetch_bus_routes(offline: bool, refresh: bool) -> dict[str, Any]:
    cache_path = OVERPASS_DIR / "bus_routes.json"
    if cache_path.exists() and not refresh:
        return json.loads(cache_path.read_text(encoding="utf-8"))

    s, w, n, e = GREATER_JKT_BBOX
    query = f"""
[out:json][timeout:180];
relation["type"="route"]["route"~"^(bus|minibus|share_taxi)$"]({s},{w},{n},{e});
out body;
""".strip()
    try:
        return overpass_query(
            query, cache_path, offline=offline, refresh=refresh, timeout=180
        )
    except Exception as exc:  # noqa: BLE001
        if offline:
            raise
        print(f"[Bus Routes] Query tunggal gagal ({exc}), memecah ke grid 2x2...")
        mid_lat = (s + n) / 2.0
        mid_lon = (w + e) / 2.0
        sub_boxes = [
            (s, w, mid_lat, mid_lon),
            (s, mid_lon, mid_lat, e),
            (mid_lat, w, n, mid_lon),
            (mid_lat, mid_lon, n, e),
        ]
        merged: dict[int, dict[str, Any]] = {}
        for idx, (bs, bw, bn, be) in enumerate(sub_boxes):
            sub_cache = OVERPASS_DIR / f"bus_routes_part{idx}.json"
            sub_q = f"""
[out:json][timeout:120];
relation["type"="route"]["route"~"^(bus|minibus|share_taxi)$"]({bs},{bw},{bn},{be});
out body;
""".strip()
            part = overpass_query(
                sub_q, sub_cache, offline=offline, refresh=refresh, timeout=120
            )
            for el in part.get("elements", []):
                if el.get("type") == "relation":
                    merged[int(el["id"])] = el
        combined = {"elements": list(merged.values())}
        cache_path.write_text(
            json.dumps(combined, ensure_ascii=False), encoding="utf-8"
        )
        return combined


def classify_osm_bus_route(
    tags: dict[str, str], gtfs_refs_by_cat: dict[str, list[str]]
) -> tuple[bool, str]:
    """Mengembalikan (is_transjakarta_family, category: brt|non_brt|mikrotrans|other)."""
    ref = (tags.get("ref") or "").strip().upper()
    name = (tags.get("name") or "").lower()
    network = (tags.get("network") or "").lower()
    operator = (tags.get("operator") or "").lower()
    combined = f"{network} {operator} {name}"

    brt_refs = set(gtfs_refs_by_cat.get("brt", []))
    non_brt_refs = set(gtfs_refs_by_cat.get("non_brt", []))
    mikro_refs = set(gtfs_refs_by_cat.get("mikrotrans", []))

    is_tj_tag = any(
        kw in combined
        for kw in (
            "transjakarta",
            "trans jakarta",
            "jaklingko",
            "jak lingko",
            "mikrotrans",
            "royaltrans",
            "transjabodetabek",
            "koridor",
        )
    )
    is_tj_ref = bool(ref) and (
        ref in brt_refs
        or ref in non_brt_refs
        or ref in mikro_refs
        or bool(re.match(r"^JAK[\.\s\-]?\d+", ref))
    )

    if not (is_tj_tag or is_tj_ref):
        return False, "other"

    if ref in mikro_refs or re.match(r"^JAK[\.\s\-]?\d+", ref) or any(
        kw in combined for kw in ("mikrotrans", "jaklingko", "jak lingko")
    ):
        # Pastikan rute Mikrotrans tidak tertukar dengan jaringan umum "JakLingko Transjakarta BRT"
        if ref and (ref in brt_refs or re.fullmatch(r"(?:M)?(?:[1-9]|1[0-4])", ref)):
            return True, "brt"
        if "brt" in combined and "non" not in combined and not ref.startswith("JAK"):
            return True, "brt"
        return True, "mikrotrans"

    if ref in brt_refs or re.fullmatch(r"(?:M)?(?:[1-9]|1[0-4])", ref):
        return True, "brt"
    if "brt" in combined and "non" not in combined and "non-brt" not in combined:
        return True, "brt"

    return True, "non_brt"


def fetch_bus_stops_tiled(offline: bool, refresh: bool) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    s0, w0, n0, e0 = BUS_GRID_BBOX
    dlat = (n0 - s0) / BUS_GRID_ROWS
    dlon = (e0 - w0) / BUS_GRID_COLS

    stops_by_key: dict[tuple[str, int], dict[str, Any]] = {}
    stop_pos_by_key: dict[tuple[str, int], dict[str, Any]] = {}

    for r in range(BUS_GRID_ROWS):
        for c in range(BUS_GRID_COLS):
            bs = round(s0 + r * dlat, 6)
            bn = round(s0 + (r + 1) * dlat, 6)
            bw = round(w0 + c * dlon, 6)
            be = round(w0 + (c + 1) * dlon, 6)

            stops_q = f"""
[out:json][timeout:120];
(
  node["highway"="bus_stop"]({bs},{bw},{bn},{be});
  way["highway"="bus_stop"]({bs},{bw},{bn},{be});
  node["public_transport"="platform"]["bus"="yes"]({bs},{bw},{bn},{be});
  way["public_transport"="platform"]["bus"="yes"]({bs},{bw},{bn},{be});
  node["public_transport"="platform"]["network"~"Trans[jJ]akarta|JakLingko|Mikrotrans",i]({bs},{bw},{bn},{be});
  way["public_transport"="platform"]["network"~"Trans[jJ]akarta|JakLingko|Mikrotrans",i]({bs},{bw},{bn},{be});
  node["amenity"="bus_station"]({bs},{bw},{bn},{be});
  way["amenity"="bus_station"]({bs},{bw},{bn},{be});
);
out center tags;
""".strip()

            stops_res = overpass_query(
                stops_q,
                OVERPASS_DIR / f"bus_stops_r{r}_c{c}.json",
                offline=offline,
                refresh=refresh,
            )

            for el in stops_res.get("elements", []):
                if el["type"] not in ("node", "way"):
                    continue
                stops_by_key[(el["type"], int(el["id"]))] = el

    sp_all_q = f"""
[out:json][timeout:120];
node["public_transport"="stop_position"]["bus"="yes"]({s0},{w0},{n0},{e0});
out;
""".strip()
    sp_res = overpass_query(
        sp_all_q,
        OVERPASS_DIR / "bus_stop_positions_all.json",
        offline=offline,
        refresh=refresh,
    )
    for el in sp_res.get("elements", []):
        if el["type"] == "node":
            stop_pos_by_key[(el["type"], int(el["id"]))] = el

    print(
        f"[Bus OSM] {len(stops_by_key)} halte/platform unik & "
        f"{len(stop_pos_by_key)} stop_position dari {BUS_GRID_ROWS}x{BUS_GRID_COLS} tile."
    )
    return list(stops_by_key.values()), list(stop_pos_by_key.values())


def fetch_and_process_bus(
    dki_geom: Polygon | MultiPolygon,
    gtfs_data: dict[str, Any],
    offline: bool,
    refresh: bool,
) -> dict[str, Any]:
    bus_routes_raw = fetch_bus_routes(offline=offline, refresh=refresh)
    stop_elements, stop_position_elements = fetch_bus_stops_tiled(
        offline=offline, refresh=refresh
    )
    gtfs_refs_by_cat = gtfs_data["route_refs_by_cat"]

    # Petakan setiap member relasi rute bus -> info rute
    member_to_routes: dict[tuple[str, int], list[dict[str, Any]]] = defaultdict(list)
    route_meta_list: list[dict[str, Any]] = []
    all_stop_keys_fetched = {
        (el["type"], int(el["id"])) for el in stop_elements
    } | {(el["type"], int(el["id"])) for el in stop_position_elements}

    out_of_grid_tj_members = 0
    for rel in bus_routes_raw.get("elements", []):
        if rel.get("type") != "relation":
            continue
        tags = rel.get("tags", {})
        is_tj, tj_cat = classify_osm_bus_route(tags, gtfs_refs_by_cat)
        rinfo = {
            "id": int(rel["id"]),
            "ref": (tags.get("ref") or "").strip(),
            "name": (tags.get("name") or "").strip(),
            "network": (tags.get("network") or "").strip(),
            "operator": (tags.get("operator") or "").strip(),
            "route": (tags.get("route") or "").strip(),
            "is_tj": is_tj,
            "tj_category": tj_cat,
        }
        route_meta_list.append(rinfo)
        for m in rel.get("members", []):
            mtype = m.get("type")
            mref = int(m.get("ref"))
            role = (m.get("role") or "").lower()
            if mtype == "way" and role not in ("platform", "stop", ""):
                continue
            member_to_routes[(mtype, mref)].append(rinfo)
            if is_tj and mtype == "node" and (mtype, mref) not in all_stop_keys_fetched:
                out_of_grid_tj_members += 1

    # Indeks spasial stop_position yang punya relasi rute
    sp_points: list[Point] = []
    sp_records: list[dict[str, Any]] = []
    for sp in stop_position_elements:
        if "lat" not in sp or "lon" not in sp:
            continue
        key = ("node", int(sp["id"]))
        rinfos = member_to_routes.get(key, [])
        if not rinfos:
            continue
        sp_points.append(Point(float(sp["lon"]), float(sp["lat"])))
        sp_records.append(
            {
                "id": int(sp["id"]),
                "lat": float(sp["lat"]),
                "lon": float(sp["lon"]),
                "name": (sp.get("tags", {}).get("name") or "").strip(),
                "routes": rinfos,
            }
        )
    sp_tree = STRtree(sp_points) if sp_points else None

    # Indeks spasial GTFS stops (dalam & sekitar DKI) untuk klasifikasi & validasi nama
    gtfs_stops = gtfs_data["stops"]
    gtfs_points = [Point(s["lon"], s["lat"]) for s in gtfs_stops]
    gtfs_tree = STRtree(gtfs_points) if gtfs_points else None

    deg_buffer_25m = 25.0 / 111000.0
    deg_buffer_60m = 60.0 / 111000.0
    deg_buffer_100m = 100.0 / 111000.0

    processed_bus: list[dict[str, Any]] = []
    excluded_non_op: list[dict[str, Any]] = []

    for el in stop_elements:
        coords = extract_lat_lon(el)
        if not coords:
            continue
        lat, lon = coords
        tags = el.get("tags", {})
        name = (tags.get("name") or "").strip()
        non_op = is_non_operational(tags)
        in_dki = bool(dki_geom.covers(Point(lon, lat)))

        if non_op:
            excluded_non_op.append(
                {
                    "osm_id": f"{el['type']}/{el['id']}",
                    "name": name,
                    "in_dki": in_dki,
                    "reason": non_op,
                    "lat": lat,
                    "lon": lon,
                }
            )
            continue

        key = (el["type"], int(el["id"]))
        direct_routes = member_to_routes.get(key, [])

        nearby_sp_routes: list[dict[str, Any]] = []
        if not direct_routes and sp_tree is not None:
            cand_idxs = sp_tree.query(Point(lon, lat).buffer(deg_buffer_25m))
            norm_stop = normalize_name(name)
            best_dist = 9999.0
            for idx in cand_idxs:
                sp_rec = sp_records[int(idx)]
                d = haversine_m(lat, lon, sp_rec["lat"], sp_rec["lon"])
                if d <= 25.0:
                    sp_norm = normalize_name(sp_rec["name"])
                    # Jika sama nama atau sangat dekat <= 15m
                    if d <= 15.0 or (norm_stop and sp_norm and norm_stop == sp_norm):
                        if d < best_dist:
                            best_dist = d
                        nearby_sp_routes.extend(sp_rec["routes"])

        if direct_routes:
            route_link_method = "direct"
            linked_routes = direct_routes
        elif nearby_sp_routes:
            route_link_method = "nearby_stop_position"
            # Deduplikasi berdasar id relasi
            by_id = {r["id"]: r for r in nearby_sp_routes}
            linked_routes = list(by_id.values())
        else:
            route_link_method = "none"
            linked_routes = []

        # Cari kandidat GTFS terdekat dalam radius 100m (untuk klasifikasi fallback & validasi nama)
        gtfs_nearest_100m: list[tuple[float, dict[str, Any]]] = []
        if gtfs_tree is not None:
            for idx in gtfs_tree.query(Point(lon, lat).buffer(deg_buffer_100m)):
                gs = gtfs_stops[int(idx)]
                d = haversine_m(lat, lon, gs["lat"], gs["lon"])
                if d <= 100.0:
                    gtfs_nearest_100m.append((d, gs))
            gtfs_nearest_100m.sort(key=lambda x: x[0])

        # Klasifikasi TransJakarta: brt | non_brt | mikrotrans | unclassified
        tj_routes = [r for r in linked_routes if r["is_tj"]]
        tj_route_cats = {r["tj_category"] for r in tj_routes if r["tj_category"] != "other"}

        net_op_text = " ".join(
            [
                tags.get("network", ""),
                tags.get("operator", ""),
                tags.get("name", ""),
                tags.get("description", ""),
                tags.get("shelter_type", ""),
            ]
        ).lower()

        tag_cats: set[str] = set()
        if tags.get("brt") == "yes" or tags.get("shelter_type") == "brt" or (
            "transjakarta" in net_op_text and "brt" in net_op_text and "non" not in net_op_text
        ) or ("koridor" in net_op_text and "transjakarta" in net_op_text):
            tag_cats.add("brt")
        if any(kw in net_op_text for kw in ("mikrotrans", "jaklingko", "jak lingko")):
            if "brt" not in tag_cats:
                tag_cats.add("mikrotrans")
        if any(
            kw in net_op_text
            for kw in ("transjakarta", "trans jakarta", "royaltrans", "transjabodetabek")
        ) and not tag_cats:
            tag_cats.add("non_brt")

        gtfs_match_60m = [pair for pair in gtfs_nearest_100m if pair[0] <= 60.0]
        gtfs_cats: set[str] = set()
        if gtfs_match_60m:
            # Pilih match GTFS terbaik: prioritaskan yang namanya mirip dalam 60m
            norm_s = normalize_name(name)
            for d, gs in gtfs_match_60m:
                if gs["primary_category"] != "unknown":
                    if d <= 35.0 or (norm_s and norm_s == gs["norm_name"]):
                        gtfs_cats.update(c for c in gs["categories"] if c in ("brt", "non_brt", "mikrotrans"))

        all_cats = tj_route_cats | tag_cats | gtfs_cats
        if tj_route_cats:
            basis = "osm_route"
        elif tag_cats:
            basis = "osm_tags"
        elif gtfs_cats:
            basis = "gtfs_match"
        else:
            basis = "none"

        if "brt" in all_cats:
            # Cek apakah ini benar-benar halte BRT atau hanya halte pinggir jalan yang dilewati rute koridor di OSM
            # Jika hanya lewat nearby_stop_position / rute non-BRT, tetap hormati tag BRT / GTFS BRT / relasi BRT langsung
            stop_type = "brt"
        elif "non_brt" in all_cats:
            stop_type = "non_brt"
        elif "mikrotrans" in all_cats:
            stop_type = "mikrotrans"
        else:
            stop_type = "unclassified"

        # Penentuan kecocokan nama resmi dengan GTFS (untuk halte TransJakarta)
        official_match = "unmatched"
        official_name = None
        official_dist = None
        if gtfs_nearest_100m:
            # Cari kandidat terbaik dengan kesamaan nama atau jarak terdekat
            norm_s = normalize_name(name)
            strict_s = normalize_name_strict(name)
            same_cat_cands = [
                (d, gs)
                for d, gs in gtfs_nearest_100m
                if stop_type in gs["categories"] or stop_type == "unclassified"
            ]
            cands = same_cat_cands or gtfs_nearest_100m
            best_d, best_gs = cands[0]
            # Kalau ada kandidat dalam 100m yang namanya cocok persis, pakai itu
            for d, gs in cands:
                if norm_s and gs["norm_name"] == norm_s:
                    best_d, best_gs = d, gs
                    break
            official_name = best_gs["name"]
            official_dist = round(best_d, 1)
            if not name:
                official_match = "unnamed"
            elif strict_s == normalize_name_strict(best_gs["name"]):
                official_match = "exact"
            elif norm_s and norm_s == best_gs["norm_name"]:
                official_match = "alias"
            else:
                official_match = "mismatch"

        also_serves = sorted(c for c in all_cats if c != stop_type)
        route_refs = sorted(
            {
                (r["ref"] or r["name"] or f"rel/{r['id']}").strip()
                for r in linked_routes
            }
        )
        route_rel_ids = sorted({int(r["id"]) for r in linked_routes})

        processed_bus.append(
            {
                "osm_id": f"{el['type']}/{el['id']}",
                "name": name,
                "mode": "tj" if stop_type != "unclassified" else "bus_other",
                "stop_type": stop_type,
                "lat": lat,
                "lon": lon,
                "in_dki": in_dki,
                "route_relation_ids": route_rel_ids,
                "route_refs": route_refs,
                "has_direct_route_member": bool(direct_routes),
                "route_link_method": route_link_method,
                "classification_basis": basis,
                "also_serves": also_serves,
                "official_match": official_match,
                "official_name": official_name,
                "official_distance_m": official_dist,
                "matched_gtfs_stop_id": gtfs_nearest_100m[0][1]["stop_id"]
                if gtfs_nearest_100m
                else None,
            }
        )

    return {
        "stops": processed_bus,
        "excluded_non_operational": excluded_non_op,
        "bus_routes_total": len(route_meta_list),
        "tj_routes_total": sum(1 for r in route_meta_list if r["is_tj"]),
        "out_of_grid_tj_members": out_of_grid_tj_members,
    }


def make_stop_record(
    *,
    stop_id: str,
    name: str,
    mode: str,
    stop_type: str,
    lat: float,
    lon: float,
    osm_id: str,
    meta: dict[str, Any],
) -> dict[str, Any]:
    return {
        "id": stop_id,
        "name": name,
        "mode": mode,
        "stop_type": stop_type,
        "direction": None,
        "lat": round(lat, 6),
        "lon": round(lon, 6),
        "osm_id": osm_id,
        "parent_id": None,
        "is_interchange": False,
        "source": "osm",
        "meta": meta,
    }


def validate_rail_against_official(
    rail_dki_by_mode: dict[str, list[dict[str, Any]]],
    other_rail_dki: list[dict[str, Any]],
) -> dict[str, Any]:
    official_path = CURATED_DIR / "official_rail_stations.json"
    official = json.loads(official_path.read_text(encoding="utf-8"))
    non_krl_allowed = {normalize_name(x) for x in official.get("non_krl_dki_rail_stations", [])}

    report: dict[str, Any] = {}
    for mode in ("mrt", "lrt_jakarta", "lrt_jabodebek", "krl"):
        osm_list = rail_dki_by_mode.get(mode, [])
        off_list = official.get(mode, [])

        matched_official_names: set[str] = set()
        exact_matches = []
        alias_matches = []
        unmatched_osm = []

        for st in osm_list:
            sname = st["name"]
            norm_s = normalize_name(sname)
            strict_s = normalize_name_strict(sname)
            found = None
            match_type = "unmatched"
            for off in off_list:
                off_name = off["name"]
                aliases = off.get("aliases", [])
                if strict_s == normalize_name_strict(off_name):
                    found = off_name
                    match_type = "exact"
                    break
                if norm_s == normalize_name(off_name) or any(
                    norm_s == normalize_name(al) for al in aliases
                ):
                    found = off_name
                    match_type = "alias"
                    break
            if found:
                matched_official_names.add(found)
                st["meta"]["official_match"] = match_type
                st["meta"]["official_name"] = found
                if match_type == "exact":
                    exact_matches.append({"osm": sname, "official": found})
                else:
                    alias_matches.append(
                        {"osm": sname, "official": found, "osm_id": st["osm_id"]}
                    )
            else:
                st["meta"]["official_match"] = "unmatched"
                st["meta"]["official_name"] = None
                unmatched_osm.append(
                    {"name": sname, "osm_id": st["osm_id"], "lat": st["lat"], "lon": st["lon"]}
                )

        missing_in_osm = [
            {
                "name": off["name"],
                "phase": off.get("phase"),
            }
            for off in off_list
            if off["name"] not in matched_official_names
        ]

        report[mode] = {
            "official_count": len(off_list),
            "osm_dki_count": len(osm_list),
            "exact_match_count": len(exact_matches),
            "alias_difference_count": len(alias_matches),
            "alias_differences": alias_matches,
            "unmatched_in_official_count": len(unmatched_osm),
            "unmatched_in_official": unmatched_osm,
            "missing_in_osm_count": len(missing_in_osm),
            "missing_in_osm": missing_in_osm,
        }

    report["other_rail_dki"] = [
        {
            "name": s["name"],
            "osm_id": s["osm_id"],
            "note": "Non-KRL/Non-MRT/Non-LRT (KAJJ/Whoosh/KA Bandara)"
            if normalize_name(s["name"]) in non_krl_allowed or "halim" in s["name"].lower()
            else "Stasiun rel lain di DKI",
        }
        for s in other_rail_dki
    ]
    return report


def analyze_duplicates(stops: list[dict[str, Any]]) -> dict[str, Any]:
    grouped: dict[tuple[str, str, str], list[dict[str, Any]]] = defaultdict(list)
    for st in stops:
        norm = normalize_name_strict(st["name"])
        if not norm:
            continue
        grouped[(st["mode"], st["stop_type"], norm)].append(st)

    opposite_pairs: list[dict[str, Any]] = []
    suspicious: list[dict[str, Any]] = []

    for (mode, stop_type, norm_name), items in sorted(grouped.items()):
        if len(items) < 2:
            continue
        max_dist = 0.0
        for i in range(len(items)):
            for j in range(i + 1, len(items)):
                d = haversine_m(
                    items[i]["lat"], items[i]["lon"], items[j]["lat"], items[j]["lon"]
                )
                if d > max_dist:
                    max_dist = d

        entry = {
            "mode": mode,
            "stop_type": stop_type,
            "name": items[0]["name"],
            "count": len(items),
            "max_distance_m": round(max_dist, 1),
            "osm_ids": [x["osm_id"] for x in items],
        }
        if len(items) == 2 and max_dist <= 150.0 and stop_type in ("non_brt", "mikrotrans"):
            opposite_pairs.append(entry)
        else:
            suspicious.append(entry)

    return {
        "likely_opposite_direction_pairs_count": len(opposite_pairs),
        "likely_opposite_direction_pairs_sample": opposite_pairs[:30],
        "suspicious_duplicates_count": len(suspicious),
        "suspicious_duplicates": suspicious,
    }


def write_json(path: Path, data: Any) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Stage 1: Tarik dan validasi data stasiun/halte Jakarta dari OSM & GTFS."
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Jalankan ulang hanya dari cache data/raw/ tanpa koneksi jaringan.",
    )
    parser.add_argument(
        "--refresh",
        action="store_true",
        help="Paksa unduh ulang seluruh data mentah Overpass dan GTFS.",
    )
    args = parser.parse_args()

    if args.offline and args.refresh:
        raise SystemExit("Tidak bisa memakai --offline dan --refresh bersamaan.")

    ensure_dirs()
    dki_geom = fetch_dki_boundary(offline=args.offline, refresh=args.refresh)
    gtfs_status = check_gtfs_availability(offline=args.offline, refresh=args.refresh)
    gtfs_data = load_transjakarta_gtfs(dki_geom)

    rail_result = fetch_and_process_rail(
        dki_geom, offline=args.offline, refresh=args.refresh
    )
    bus_result = fetch_and_process_bus(
        dki_geom, gtfs_data, offline=args.offline, refresh=args.refresh
    )

    # Susun output per moda & per stop_type (DKI vs Luar DKI)
    rail_dki_by_mode: dict[str, list[dict[str, Any]]] = defaultdict(list)
    other_rail_dki: list[dict[str, Any]] = []
    outside_dki: list[dict[str, Any]] = []

    for st in rail_result["stations"]:
        rec = make_stop_record(
            stop_id=f"{st['mode']}_rail_{st['osm_id'].replace('/', '_')}",
            name=st["name"],
            mode=st["mode"],
            stop_type="rail",
            lat=st["lat"],
            lon=st["lon"],
            osm_id=st["osm_id"],
            meta={
                "route_refs": st["route_refs"],
                "route_relation_ids": st["route_relation_ids"],
                "route_link_method": "direct" if st["route_relation_ids"] else "none",
                "merged_osm_ids": st.get("merged_osm_ids", [st["osm_id"]]),
                "classification_basis": "osm_tags_and_routes",
                "official_match": "pending",
                "official_name": None,
            },
        )
        if st["in_dki"]:
            if st["mode"] == "other_rail":
                other_rail_dki.append(rec)
            else:
                rail_dki_by_mode[st["mode"]].append(rec)
        else:
            outside_dki.append(rec)

    tj_dki_by_type: dict[str, list[dict[str, Any]]] = defaultdict(list)
    unclassified_bus_dki: list[dict[str, Any]] = []

    for bs in bus_result["stops"]:
        rec = make_stop_record(
            stop_id=f"{bs['mode']}_{bs['stop_type']}_{bs['osm_id'].replace('/', '_')}",
            name=bs["name"],
            mode=bs["mode"],
            stop_type=bs["stop_type"],
            lat=bs["lat"],
            lon=bs["lon"],
            osm_id=bs["osm_id"],
            meta={
                "route_refs": bs["route_refs"],
                "route_relation_ids": bs["route_relation_ids"],
                "has_direct_route_member": bs["has_direct_route_member"],
                "route_link_method": bs["route_link_method"],
                "classification_basis": bs["classification_basis"],
                "also_serves": bs["also_serves"],
                "official_match": bs["official_match"],
                "official_name": bs["official_name"],
                "official_distance_m": bs["official_distance_m"],
                "matched_gtfs_stop_id": bs["matched_gtfs_stop_id"],
            },
        )
        if bs["in_dki"]:
            if bs["stop_type"] == "unclassified":
                unclassified_bus_dki.append(rec)
            else:
                tj_dki_by_type[bs["stop_type"]].append(rec)
        else:
            outside_dki.append(rec)

    # Validasi rail terhadap referensi resmi
    rail_official_report = validate_rail_against_official(
        rail_dki_by_mode, other_rail_dki
    )

    # Simpan file JSON per moda & stop_type
    write_json(STOPS_DIR / "krl_rail.json", rail_dki_by_mode.get("krl", []))
    write_json(STOPS_DIR / "mrt_rail.json", rail_dki_by_mode.get("mrt", []))
    write_json(STOPS_DIR / "lrt_jakarta_rail.json", rail_dki_by_mode.get("lrt_jakarta", []))
    write_json(
        STOPS_DIR / "lrt_jabodebek_rail.json", rail_dki_by_mode.get("lrt_jabodebek", [])
    )
    write_json(STOPS_DIR / "tj_brt.json", tj_dki_by_type.get("brt", []))
    write_json(STOPS_DIR / "tj_non_brt.json", tj_dki_by_type.get("non_brt", []))
    write_json(STOPS_DIR / "tj_mikrotrans.json", tj_dki_by_type.get("mikrotrans", []))
    write_json(STOPS_DIR / "unclassified_bus_stops.json", unclassified_bus_dki)
    write_json(STOPS_DIR / "outside_dki_stops.json", outside_dki)

    all_active_dki = (
        rail_dki_by_mode.get("krl", [])
        + rail_dki_by_mode.get("mrt", [])
        + rail_dki_by_mode.get("lrt_jakarta", [])
        + rail_dki_by_mode.get("lrt_jabodebek", [])
        + tj_dki_by_type.get("brt", [])
        + tj_dki_by_type.get("non_brt", [])
        + tj_dki_by_type.get("mikrotrans", [])
    )
    write_json(STOPS_DIR / "all_dki_stops.json", all_active_dki)

    # 1. Unnamed
    unnamed_by_cat: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for st in all_active_dki + unclassified_bus_dki:
        if not st["name"]:
            key = f"{st['mode']}_{st['stop_type']}"
            unnamed_by_cat[key].append(
                {"osm_id": st["osm_id"], "lat": st["lat"], "lon": st["lon"]}
            )

    # 2. Duplicate names (hanya pada active DKI transit stops)
    dup_report = analyze_duplicates(all_active_dki)

    # 3. Outside DKI breakdown
    outside_counts = Counter(f"{s['mode']}_{s['stop_type']}" for s in outside_dki)

    # 4. Tanpa relasi rute
    no_route_strict: dict[str, list[dict[str, Any]]] = defaultdict(list)
    no_route_effective: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for st in all_active_dki:
        cat_key = f"{st['mode']}_{st['stop_type']}"
        meta = st["meta"]
        if st["stop_type"] == "rail":
            if not meta["route_relation_ids"]:
                no_route_strict[cat_key].append(
                    {"name": st["name"], "osm_id": st["osm_id"]}
                )
                no_route_effective[cat_key].append(
                    {"name": st["name"], "osm_id": st["osm_id"]}
                )
        else:
            if not meta.get("has_direct_route_member"):
                no_route_strict[cat_key].append(
                    {"name": st["name"], "osm_id": st["osm_id"]}
                )
            if not meta.get("route_relation_ids"):
                no_route_effective[cat_key].append(
                    {"name": st["name"], "osm_id": st["osm_id"]}
                )

    # 5. Official name mismatches untuk TransJakarta vs GTFS
    tj_active = (
        tj_dki_by_type.get("brt", [])
        + tj_dki_by_type.get("non_brt", [])
        + tj_dki_by_type.get("mikrotrans", [])
    )
    tj_match_counts: dict[str, Counter] = defaultdict(Counter)
    tj_mismatches: dict[str, list[dict[str, Any]]] = defaultdict(list)
    matched_gtfs_ids: set[str] = set()
    for st in tj_active:
        stype = st["stop_type"]
        mstatus = st["meta"]["official_match"]
        tj_match_counts[stype][mstatus] += 1
        if st["meta"].get("matched_gtfs_stop_id") and mstatus in ("exact", "alias", "mismatch"):
            matched_gtfs_ids.add(st["meta"]["matched_gtfs_stop_id"])
        if mstatus == "mismatch":
            tj_mismatches[stype].append(
                {
                    "osm_name": st["name"],
                    "official_gtfs_name": st["meta"]["official_name"],
                    "distance_m": st["meta"]["official_distance_m"],
                    "osm_id": st["osm_id"],
                }
            )

    # Cek GTFS stops di dalam DKI yang tidak punya padanan OSM
    gtfs_dki_stops = [
        gs
        for gs in gtfs_data["stops"]
        if gs["in_dki"] and gs["primary_category"] in ("brt", "non_brt", "mikrotrans")
    ]
    # Untuk cek apakah suatu stop GTFS tercakup oleh titik OSM apapun (active atau unclassified) dalam 100m
    all_osm_bus_pts = [Point(s["lon"], s["lat"]) for s in tj_active + unclassified_bus_dki]
    osm_bus_tree = STRtree(all_osm_bus_pts) if all_osm_bus_pts else None
    deg_100m = 100.0 / 111000.0
    gtfs_unmatched_in_osm: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for gs in gtfs_dki_stops:
        if gs["stop_id"] in matched_gtfs_ids:
            continue
        found_near = False
        if osm_bus_tree is not None:
            for idx in osm_bus_tree.query(Point(gs["lon"], gs["lat"]).buffer(deg_100m)):
                cand = (tj_active + unclassified_bus_dki)[int(idx)]
                if haversine_m(gs["lat"], gs["lon"], cand["lat"], cand["lon"]) <= 100.0:
                    found_near = True
                    break
        if not found_near:
            gtfs_unmatched_in_osm[gs["primary_category"]].append(
                {
                    "stop_id": gs["stop_id"],
                    "name": gs["name"],
                    "route_refs": gs["route_refs"][:10],
                }
            )

    summary_counts = {
        "krl_rail": len(rail_dki_by_mode.get("krl", [])),
        "mrt_rail": len(rail_dki_by_mode.get("mrt", [])),
        "lrt_jakarta_rail": len(rail_dki_by_mode.get("lrt_jakarta", [])),
        "lrt_jabodebek_rail": len(rail_dki_by_mode.get("lrt_jabodebek", [])),
        "tj_brt": len(tj_dki_by_type.get("brt", [])),
        "tj_non_brt": len(tj_dki_by_type.get("non_brt", [])),
        "tj_mikrotrans": len(tj_dki_by_type.get("mikrotrans", [])),
        "total_active_dki": len(all_active_dki),
        "unclassified_bus_stops_dki": len(unclassified_bus_dki),
        "other_rail_dki": len(other_rail_dki),
        "outside_dki_fetched": len(outside_dki),
    }

    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "gtfs_status": gtfs_status["operators"],
        "summary_counts": summary_counts,
        "excluded_non_operational": {
            "rail_count": len(rail_result["excluded_non_operational"]),
            "rail": rail_result["excluded_non_operational"],
            "bus_count": len(bus_result["excluded_non_operational"]),
            "bus_sample": bus_result["excluded_non_operational"][:20],
        },
        "validation": {
            "1_unnamed": {
                "counts_by_category": {k: len(v) for k, v in unnamed_by_cat.items()},
                "total_active_dki_unnamed": sum(
                    len(v)
                    for k, v in unnamed_by_cat.items()
                    if not k.startswith("bus_other")
                ),
                "total_including_unclassified": sum(
                    len(v) for v in unnamed_by_cat.values()
                ),
                "samples": {k: v[:15] for k, v in unnamed_by_cat.items()},
            },
            "2_duplicate_names": dup_report,
            "3_outside_dki": {
                "total_fetched_outside_dki": len(outside_dki),
                "counts_by_category": dict(outside_counts),
                "out_of_grid_tj_route_member_nodes": bus_result["out_of_grid_tj_members"],
                "sample": [
                    {
                        "name": s["name"],
                        "mode": s["mode"],
                        "stop_type": s["stop_type"],
                        "osm_id": s["osm_id"],
                    }
                    for s in outside_dki[:25]
                ],
            },
            "4_without_route_relation": {
                "strict_no_direct_member_counts": {
                    k: len(v) for k, v in no_route_strict.items()
                },
                "no_route_even_via_stop_position_counts": {
                    k: len(v) for k, v in no_route_effective.items()
                },
                "samples_effective": {
                    k: v[:15] for k, v in no_route_effective.items()
                },
            },
            "5_official_name_mismatches": {
                "rail": rail_official_report,
                "transjakarta_vs_gtfs": {
                    "gtfs_dki_counts_by_category": dict(
                        Counter(s["primary_category"] for s in gtfs_dki_stops)
                    ),
                    "osm_match_breakdown": {
                        k: dict(v) for k, v in tj_match_counts.items()
                    },
                    "name_mismatches_count": {
                        k: len(v) for k, v in tj_mismatches.items()
                    },
                    "name_mismatches_sample": {
                        k: v[:25] for k, v in tj_mismatches.items()
                    },
                    "gtfs_stops_not_found_in_osm_counts": {
                        k: len(v) for k, v in gtfs_unmatched_in_osm.items()
                    },
                    "gtfs_stops_not_found_in_osm_sample": {
                        k: v[:20] for k, v in gtfs_unmatched_in_osm.items()
                    },
                },
            },
        },
    }

    report_path = DATA_RAW_DIR / "validation_report_stage1.json"
    write_json(report_path, report)

    print("\n=== RINGKASAN TAHAP 1 (DKI JAKARTA) ===")
    for k, v in summary_counts.items():
        print(f"  {k:28s}: {v}")
    print(f"\nLaporan lengkap tersimpan di: {report_path}")


if __name__ == "__main__":
    main()
