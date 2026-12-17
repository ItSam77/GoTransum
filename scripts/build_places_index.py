"""Build Jabodetabek-only deep address & POI SQLite FTS5 index (strictly covered area).

Queries ONLY row-groups intersecting the GoTransit Jabodetabek service bounding box
via DuckDB spatial/bbox pushdown against Overture Maps GeoParquet (no full-Java PBF
download needed!), then filters strictly to locations within 10 km of transit stops
in data/build/stops.json.

Sources extracted for Jabodetabek bbox (-6.68..-5.98, 106.18..107.24):
1. theme=divisions/type=division      -> Kelurahan, Kecamatan, Kota/Kabupaten, Kawasan
2. theme=transportation/type=segment  -> Named roads, residential streets & gangs (OSM)
3. theme=buildings/type=building      -> Named apartments, malls, hospitals, offices, campuses
4. theme=places/type=place            -> Cafes, shops, clinics, restaurants, businesses
5. theme=addresses/type=address       -> Address records (when present in bbox)

Outputs:
- data/build/places_index.db
- data/build/places_stats.json
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sqlite3
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import duckdb
import requests

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_RAW_DIR = ROOT_DIR / "data" / "raw"
OVERTURE_DIR = DATA_RAW_DIR / "overture"
BUILD_DIR = ROOT_DIR / "data" / "build"

STOPS_JSON_PATH = BUILD_DIR / "stops.json"
OUT_DB_PATH = BUILD_DIR / "places_index.db"
OUT_STATS_PATH = BUILD_DIR / "places_stats.json"

OVERTURE_STAC_CATALOG_URL = "https://stac.overturemaps.org/catalog.json"

DIVISIONS_PARQUET = OVERTURE_DIR / "jabodetabek_divisions.parquet"
STREETS_PARQUET = OVERTURE_DIR / "jabodetabek_streets.parquet"
BUILDINGS_PARQUET = OVERTURE_DIR / "jabodetabek_buildings.parquet"
PLACES_PARQUET = OVERTURE_DIR / "jabodetabek_places.parquet"
ADDR_PARQUET = OVERTURE_DIR / "jabodetabek_addresses.parquet"

# Matches SERVICE_MIN/MAX_LAT/LON and SERVICE_MAX_NEAREST_STOP_M in router.rs
MIN_LAT = -6.68
MAX_LAT = -5.98
MIN_LON = 106.18
MAX_LON = 107.24
MAX_STOP_DISTANCE_M = 10_000.0

GANG_NAME_RE = re.compile(r"^(?:gg\.?|gang)\b", re.IGNORECASE)
NON_ALNUM_RE = re.compile(r"[^a-z0-9\s]+")
SPACE_RE = re.compile(r"\s+")

MAJOR_ROAD_CLASSES = {"motorway", "trunk", "primary", "secondary", "tertiary"}


def in_bbox(lat: float, lon: float) -> bool:
    return (MIN_LAT <= lat <= MAX_LAT) and (MIN_LON <= lon <= MAX_LON)


def norm_name(text: str) -> str:
    s = NON_ALNUM_RE.sub(" ", text.lower())
    return SPACE_RE.sub(" ", s).strip()


def clean_text(text: str | None) -> str:
    if not text:
        return ""
    return SPACE_RE.sub(" ", str(text).strip())


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6_371_000.0
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = (
        math.sin(d_lat / 2.0) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(d_lon / 2.0) ** 2
    )
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


class StopCoverageFilter:
    """Fast grid index matching check_service_coverage (<= 10 km from any stop)."""

    def __init__(self, stops_path: Path) -> None:
        stops = json.loads(stops_path.read_text(encoding="utf-8"))
        self.grid: dict[tuple[int, int], list[tuple[float, float]]] = defaultdict(list)
        # 0.05 deg lat ~= 5.5 km -> +/- 2 cells covers > 11 km radius
        for s in stops:
            lat = float(s["lat"])
            lon = float(s["lon"])
            self.grid[(int(math.floor(lat / 0.05)), int(math.floor(lon / 0.05)))].append((lat, lon))
        self.count = len(stops)

    def is_covered(self, lat: float, lon: float) -> bool:
        if not in_bbox(lat, lon):
            return False
        cx = int(math.floor(lat / 0.05))
        cy = int(math.floor(lon / 0.05))
        for dx in range(-2, 3):
            for dy in range(-2, 3):
                for slat, slon in self.grid.get((cx + dx, cy + dy), ()):
                    if haversine_m(lat, lon, slat, slon) <= MAX_STOP_DISTANCE_M:
                        return True
        return False


def discover_overture_release() -> str:
    resp = requests.get(OVERTURE_STAC_CATALOG_URL, timeout=20)
    resp.raise_for_status()
    data = resp.json()
    latest = clean_text(data.get("latest"))
    if latest:
        return latest

    candidates: list[str] = []
    for lk in data.get("links", []):
        for field in ("href", "title"):
            val = str(lk.get(field) or "")
            m = re.search(r"(\d{4}-\d{2}-\d{2}\.\d+)", val)
            if m:
                candidates.append(m.group(1))
    if candidates:
        return sorted(set(candidates))[-1]
    raise RuntimeError("Tidak menemukan rilis Overture terbaru pada catalog.json")


def connect_duckdb() -> duckdb.DuckDBPyConnection:
    con = duckdb.connect()
    con.execute("INSTALL spatial; LOAD spatial;")
    con.execute("INSTALL httpfs; LOAD httpfs;")
    con.execute("SET s3_region='us-west-2';")
    return con


def inspect_columns(con: duckdb.DuckDBPyConnection, s3_glob: str) -> set[str]:
    rows = con.execute(
        f"DESCRIBE SELECT * FROM read_parquet('{s3_glob}', hive_partitioning=1) LIMIT 1"
    ).fetchall()
    return {r[0] for r in rows}


def fetch_parquet_cached(
    con: duckdb.DuckDBPyConnection,
    s3_glob: str,
    select_builder: Any,
    out_parquet: Path,
    label: str,
    *,
    refresh: bool = False,
) -> Path | None:
    out_parquet.parent.mkdir(parents=True, exist_ok=True)
    if out_parquet.exists() and not refresh and out_parquet.stat().st_size > 2_000:
        mb = out_parquet.stat().st_size / (1024 * 1024)
        print(f"[{label}] Memakai cache lokal: {out_parquet.name} ({mb:.2f} MB)")
        return out_parquet

    t0 = time.time()
    print(f"[{label}] Memeriksa skema & query area Jabodetabek ...")
    try:
        cols = inspect_columns(con, s3_glob)
        sql_body = select_builder(s3_glob, cols)
        tmp_pq = out_parquet.with_suffix(".parquet.tmp")
        if tmp_pq.exists():
            tmp_pq.unlink()
        con.execute(f"COPY ({sql_body}) TO '{tmp_pq.as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD);")
        row_cnt = con.execute(f"SELECT COUNT(*) FROM read_parquet('{tmp_pq.as_posix()}')").fetchone()[0]
        if row_cnt == 0:
            tmp_pq.unlink(missing_ok=True)
            print(f"[{label}] 0 baris di bbox Jabodetabek (dilewati)")
            return None
        tmp_pq.replace(out_parquet)
        mb = out_parquet.stat().st_size / (1024 * 1024)
        print(f"[{label}] Tersimpan {row_cnt:,} baris -> {out_parquet.name} ({mb:.2f} MB, {time.time() - t0:.1f}s)")
        return out_parquet
    except Exception as exc:
        print(f"[{label}] Gagal/dilewati ({exc})")
        return None


def map_overture_place_category(raw_cat: str | None) -> str:
    c = (raw_cat or "").lower()
    if any(k in c for k in ("cafe", "coffee", "restaurant", "bakery", "food", "eatery", "bistro")):
        return "Kafe / Resto"
    if "hospital" in c:
        return "Rumah Sakit"
    if any(k in c for k in ("clinic", "doctor", "dentist", "pharmacy", "medical", "health")):
        return "Klinik / Kesehatan"
    if any(k in c for k in ("university", "college")):
        return "Kampus / Universitas"
    if any(k in c for k in ("school", "preschool", "education", "tutor")):
        return "Sekolah / Pendidikan"
    if any(k in c for k in ("shopping_center", "mall", "department_store")):
        return "Mall / Pusat Belanja"
    if any(k in c for k in ("hotel", "lodging", "resort", "motel", "inn", "hostel")):
        return "Hotel / Penginapan"
    if any(k in c for k in ("apartment", "housing", "real_estate")):
        return "Apartemen / Properti"
    if any(k in c for k in ("mosque", "church", "temple", "religious")):
        return "Tempat Ibadah"
    if any(k in c for k in ("bank", "atm", "financial")):
        return "Bank / Keuangan"
    if any(k in c for k in ("park", "garden", "museum", "cinema", "theater", "attraction", "gym", "fitness")):
        return "Wisata / Rekreasi"
    if any(k in c for k in ("office", "company", "corporate", "agency", "coworking")):
        return "Kantor / Bisnis"
    if any(k in c for k in ("shop", "store", "market", "salon", "retail", "supermarket", "convenience")):
        return "Toko / Bisnis"
    return "Tempat / Bisnis"


def map_building_category(raw_class: str | None, subtype: str | None) -> tuple[str, int]:
    s = f"{raw_class or ''} {subtype or ''}".lower()
    if "hospital" in s:
        return ("Rumah Sakit", 84)
    if any(k in s for k in ("university", "college")):
        return ("Kampus / Universitas", 84)
    if "school" in s:
        return ("Sekolah", 76)
    if any(k in s for k in ("apartments", "residential")):
        return ("Apartemen / Hunian", 82)
    if any(k in s for k in ("retail", "commercial", "mall")):
        return ("Mall / Gedung Komersial", 80)
    if "office" in s:
        return ("Gedung Kantor", 78)
    if "hotel" in s:
        return ("Hotel / Penginapan", 76)
    if any(k in s for k in ("mosque", "church", "temple", "religious")):
        return ("Tempat Ibadah", 74)
    if any(k in s for k in ("civic", "government", "public")):
        return ("Gedung Publik / Kantor", 78)
    if "stadium" in s or "sports" in s:
        return ("Stadion / Olahraga", 80)
    return ("Gedung / Bangunan", 72)


def map_division_category(subtype: str | None) -> tuple[str, int]:
    st = (subtype or "").lower()
    if st in ("county", "macrocounty", "region", "dependency", "locality"):
        return ("Kota / Kecamatan / Kelurahan", 94)
    if st in ("localadmin", "borough"):
        return ("Kecamatan / Kelurahan", 92)
    if st in ("neighborhood", "microhood", "macrohood"):
        return ("Perumahan / Kawasan", 86)
    return ("Wilayah Jabodetabek", 88)


def extract_all_layers(
    con: duckdb.DuckDBPyConnection,
    release: str,
    *,
    refresh: bool = False,
    include_buildings: bool = False,
    include_overture_places: bool = False,
    include_addresses: bool = False,
) -> dict[str, Path | None]:
    bbox_where = (
        f"bbox.xmin >= {MIN_LON} AND bbox.xmax <= {MAX_LON} "
        f"AND bbox.ymin >= {MIN_LAT} AND bbox.ymax <= {MAX_LAT}"
    )

    div_path = fetch_parquet_cached(
        con,
        f"s3://overturemaps-us-west-2/release/{release}/theme=divisions/type=division/*",
        lambda glob, cols: f"""
            SELECT
                names.primary AS name,
                {"subtype" if "subtype" in cols else "'locality'"} AS subtype,
                {"class" if "class" in cols else "CAST(NULL AS VARCHAR)"} AS div_class,
                ST_Y(ST_Centroid(geometry)) AS lat,
                ST_X(ST_Centroid(geometry)) AS lon
            FROM read_parquet('{glob}', hive_partitioning=1)
            WHERE {bbox_where}
              AND names.primary IS NOT NULL
        """,
        DIVISIONS_PARQUET,
        "Overture Divisions",
        refresh=refresh,
    )

    street_path = fetch_parquet_cached(
        con,
        f"s3://overturemaps-us-west-2/release/{release}/theme=transportation/type=segment/*",
        lambda glob, cols: f"""
            SELECT
                names.primary AS name,
                {"class" if "class" in cols else "'residential'"} AS road_class,
                ST_Y(ST_Centroid(geometry)) AS lat,
                ST_X(ST_Centroid(geometry)) AS lon
            FROM read_parquet('{glob}', hive_partitioning=1)
            WHERE {bbox_where}
              AND subtype = 'road'
              AND names.primary IS NOT NULL
              AND ({"class" if "class" in cols else "'residential'"} NOT IN ('steps', 'corridor', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link'))
        """,
        STREETS_PARQUET,
        "Overture Streets & Gangs",
        refresh=refresh,
    )

    bld_path: Path | None = (
        BUILDINGS_PARQUET
        if BUILDINGS_PARQUET.exists() and not refresh and not include_buildings
        else None
    )
    if include_buildings:
        bld_path = fetch_parquet_cached(
            con,
            f"s3://overturemaps-us-west-2/release/{release}/theme=buildings/type=building/*",
            lambda glob, cols: f"""
                SELECT
                    names.primary AS name,
                    {"class" if "class" in cols else "CAST(NULL AS VARCHAR)"} AS bld_class,
                    {"subtype" if "subtype" in cols else "CAST(NULL AS VARCHAR)"} AS subtype,
                    ST_Y(ST_Centroid(geometry)) AS lat,
                    ST_X(ST_Centroid(geometry)) AS lon
                FROM read_parquet('{glob}', hive_partitioning=1)
                WHERE {bbox_where}
                  AND names.primary IS NOT NULL
            """,
            BUILDINGS_PARQUET,
            "Overture Buildings",
            refresh=refresh,
        )

    plc_path: Path | None = None
    if include_overture_places:
        plc_path = fetch_parquet_cached(
            con,
            f"s3://overturemaps-us-west-2/release/{release}/theme=places/type=place/*",
            lambda glob, cols: f"""
                SELECT
                    names.primary AS name,
                    {"taxonomy.primary" if "taxonomy" in cols else ("categories.primary" if "categories" in cols else "CAST(NULL AS VARCHAR)")} AS raw_category,
                    addresses[1].freeform AS addr_freeform,
                    addresses[1].locality AS locality,
                    addresses[1].region AS region,
                    confidence,
                    ST_Y(ST_Centroid(geometry)) AS lat,
                    ST_X(ST_Centroid(geometry)) AS lon
                FROM read_parquet('{glob}', hive_partitioning=1)
                WHERE {bbox_where}
                  AND names.primary IS NOT NULL
                  AND confidence >= 0.80
            """,
            PLACES_PARQUET,
            "Overture Places",
            refresh=refresh,
        )

    addr_path: Path | None = (
        ADDR_PARQUET
        if ADDR_PARQUET.exists() and not refresh and not include_addresses
        else None
    )
    if include_addresses:
        addr_path = fetch_parquet_cached(
            con,
            f"s3://overturemaps-us-west-2/release/{release}/theme=addresses/type=address/*",
            lambda glob, cols: f"""
                SELECT
                    street,
                    number,
                    postcode,
                    ST_Y(geometry) AS lat,
                    ST_X(geometry) AS lon
                FROM read_parquet('{glob}', hive_partitioning=1)
                WHERE {bbox_where}
                  AND street IS NOT NULL
            """,
            ADDR_PARQUET,
            "Overture Addresses",
            refresh=refresh,
        )

    return {
        "divisions": div_path,
        "streets": street_path,
        "buildings": bld_path,
        "places": plc_path,
        "addresses": addr_path,
    }


def build_sqlite_index(
    con: duckdb.DuckDBPyConnection,
    layer_paths: dict[str, Path | None],
    coverage: StopCoverageFilter,
    overture_release: str,
    out_db: Path,
    out_stats: Path,
) -> None:
    t0 = time.time()
    raw_records: list[dict[str, Any]] = []

    # 1. Divisions -> records + spatial area enrichment grid
    div_grid: dict[tuple[int, int], list[tuple[float, float, str, int]]] = defaultdict(list)
    if layer_paths["divisions"]:
        rows = con.execute(
            f"SELECT name, subtype, div_class, lat, lon FROM read_parquet('{layer_paths['divisions'].as_posix()}')"
        ).fetchall()
        for name, subtype, div_class, lat, lon in rows:
            cname = clean_text(name)
            if len(cname) < 2 or lat is None or lon is None:
                continue
            lat_f, lon_f = float(lat), float(lon)
            if not coverage.is_covered(lat_f, lon_f):
                continue
            cat, rank = map_division_category(subtype)
            prio = 3 if (subtype or "").lower() in ("county", "city", "locality") else 1
            cell = (int(math.floor(lat_f * 40.0)), int(math.floor(lon_f * 40.0)))
            div_grid[cell].append((lat_f, lon_f, cname, prio))
            raw_records.append(
                {
                    "name": cname,
                    "area": "Jabodetabek",
                    "category": cat,
                    "source": "overture_division",
                    "lat": round(lat_f, 6),
                    "lon": round(lon_f, 6),
                    "rank": rank,
                }
            )

    def lookup_area(lat: float, lon: float) -> str:
        cx = int(math.floor(lat * 40.0))
        cy = int(math.floor(lon * 40.0))
        best_local: tuple[float, str] | None = None
        best_city: tuple[float, str] | None = None
        for ring in (0, 1, 2):
            for dx in range(-ring, ring + 1):
                for dy in range(-ring, ring + 1):
                    for dlat, dlon, dname, prio in div_grid.get((cx + dx, cy + dy), ()):
                        d2 = (lat - dlat) ** 2 + (lon - dlon) ** 2
                        if prio >= 3 and (best_city is None or d2 < best_city[0]):
                            best_city = (d2, dname)
                        if prio == 1 and (best_local is None or d2 < best_local[0]):
                            best_local = (d2, dname)
            if best_local is not None and best_city is not None:
                break
        if best_local and best_city and best_local[1].lower() != best_city[1].lower():
            return f"{best_local[1]}, {best_city[1]}"
        if best_local:
            return best_local[1]
        if best_city:
            return best_city[1]
        return "Jabodetabek"

    # 2. Streets & Gangs (deduplicate segments per road & grid cell)
    if layer_paths["streets"]:
        street_seen: set[tuple[str, int, int]] = set()
        rows = con.execute(
            f"SELECT name, road_class, lat, lon FROM read_parquet('{layer_paths['streets'].as_posix()}')"
        ).fetchall()
        for name, road_class, lat, lon in rows:
            cname = clean_text(name)
            nn = norm_name(cname)
            if len(nn) < 2 or lat is None or lon is None:
                continue
            lat_f, lon_f = float(lat), float(lon)
            if not coverage.is_covered(lat_f, lon_f):
                continue
            rc = (road_class or "").lower()
            is_gang = bool(GANG_NAME_RE.match(cname)) or ("gang " in f" {nn} ")
            if rc in MAJOR_ROAD_CLASSES:
                scale = 100.0
                cat = "Jalan Utama"
                rank = 72
            elif rc in ("residential", "living_street") and not is_gang:
                scale = 180.0
                cat = "Jalan"
                rank = 68
            else:
                scale = 250.0
                cat = "Gang" if is_gang else "Jalan Kecil"
                rank = 62
            skey = (nn, int(round(lat_f * scale)), int(round(lon_f * scale)))
            if skey in street_seen:
                continue
            street_seen.add(skey)
            raw_records.append(
                {
                    "name": cname,
                    "area": lookup_area(lat_f, lon_f),
                    "category": cat,
                    "source": "osm_street",
                    "lat": round(lat_f, 6),
                    "lon": round(lon_f, 6),
                    "rank": rank,
                }
            )

    # 3. Named Buildings
    if layer_paths["buildings"]:
        rows = con.execute(
            f"SELECT name, bld_class, subtype, lat, lon FROM read_parquet('{layer_paths['buildings'].as_posix()}')"
        ).fetchall()
        for name, bld_class, subtype, lat, lon in rows:
            cname = clean_text(name)
            if len(cname) < 2 or lat is None or lon is None:
                continue
            lat_f, lon_f = float(lat), float(lon)
            if not coverage.is_covered(lat_f, lon_f):
                continue
            cat, rank = map_building_category(bld_class, subtype)
            raw_records.append(
                {
                    "name": cname,
                    "area": lookup_area(lat_f, lon_f),
                    "category": cat,
                    "source": "osm_building",
                    "lat": round(lat_f, 6),
                    "lon": round(lon_f, 6),
                    "rank": rank,
                }
            )

    # 4. Overture Places
    if layer_paths["places"]:
        rows = con.execute(
            f"SELECT name, raw_category, addr_freeform, locality, region, confidence, lat, lon FROM read_parquet('{layer_paths['places'].as_posix()}')"
        ).fetchall()
        for name, raw_cat, freeform, locality, region, conf, lat, lon in rows:
            cname = clean_text(name)
            if len(cname) < 2 or lat is None or lon is None:
                continue
            lat_f, lon_f = float(lat), float(lon)
            if not coverage.is_covered(lat_f, lon_f):
                continue
            area_parts = [clean_text(x) for x in (freeform, locality, region) if clean_text(x)]
            unique_area: list[str] = []
            for p in area_parts:
                if not any(p.lower() == u.lower() for u in unique_area):
                    unique_area.append(p)
            area = ", ".join(unique_area[:2]) if unique_area else lookup_area(lat_f, lon_f)
            cat = map_overture_place_category(raw_cat)
            rank = 74 if (conf or 0.0) >= 0.80 else 68
            raw_records.append(
                {
                    "name": cname,
                    "area": area,
                    "category": cat,
                    "source": "overture_place",
                    "lat": round(lat_f, 6),
                    "lon": round(lon_f, 6),
                    "rank": rank,
                }
            )

    # 5. Overture Addresses (if any)
    if layer_paths["addresses"]:
        rows = con.execute(
            f"SELECT street, number, postcode, lat, lon FROM read_parquet('{layer_paths['addresses'].as_posix()}')"
        ).fetchall()
        for street, number, postcode, lat, lon in rows:
            st = clean_text(street)
            num = clean_text(number)
            if not st or lat is None or lon is None:
                continue
            lat_f, lon_f = float(lat), float(lon)
            if not coverage.is_covered(lat_f, lon_f):
                continue
            label = f"{st} No. {num}" if num else st
            pc = clean_text(postcode)
            base_area = lookup_area(lat_f, lon_f)
            area = f"{base_area} {pc}".strip() if pc else base_area
            raw_records.append(
                {
                    "name": label,
                    "area": area,
                    "category": "Alamat",
                    "source": "overture_address",
                    "lat": round(lat_f, 6),
                    "lon": round(lon_f, 6),
                    "rank": 66,
                }
            )

    # Deduplicate across layers by (norm_name, ~110m cell)
    dedup: dict[tuple[str, int, int], dict[str, Any]] = {}
    for item in raw_records:
        nn = norm_name(item["name"])
        if len(nn) < 2:
            continue
        dkey = (nn, int(round(item["lat"] * 900.0)), int(round(item["lon"] * 900.0)))
        existing = dedup.get(dkey)
        if existing is None or (item["rank"], len(item["area"])) > (existing["rank"], len(existing["area"])):
            dedup[dkey] = item

    merged = list(dedup.values())
    print(f"[DB] Total rekord tercover GoTransit (<=10 km dari halte/stasiun): {len(merged):,} (mentah bbox: {len(raw_records):,})")

    out_db.parent.mkdir(parents=True, exist_ok=True)
    tmp_db = out_db.with_suffix(".db.tmp")
    if tmp_db.exists():
        tmp_db.unlink()

    sql_con = sqlite3.connect(str(tmp_db))
    cur = sql_con.cursor()
    cur.executescript(
        """
        PRAGMA journal_mode = OFF;
        PRAGMA synchronous = OFF;
        PRAGMA temp_store = MEMORY;

        CREATE TABLE places (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            area TEXT NOT NULL,
            category TEXT NOT NULL,
            source TEXT NOT NULL,
            lat REAL NOT NULL,
            lon REAL NOT NULL,
            rank INTEGER NOT NULL
        );

        CREATE VIRTUAL TABLE places_fts USING fts5(
            name,
            area,
            category,
            content='places',
            content_rowid='id',
            tokenize='unicode61 remove_diacritics 2'
        );

        CREATE TABLE meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        """
    )

    cur.executemany(
        "INSERT INTO places (name, area, category, source, lat, lon, rank) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [(r["name"], r["area"], r["category"], r["source"], r["lat"], r["lon"], r["rank"]) for r in merged],
    )
    print("[DB] Membangun indeks FTS5 ...")
    cur.execute("INSERT INTO places_fts(places_fts) VALUES('rebuild');")
    cur.execute("INSERT INTO places_fts(places_fts) VALUES('optimize');")

    src_counts = Counter(r["source"] for r in merged)
    cat_counts = Counter(r["category"] for r in merged)
    area_counts = Counter(r["area"].split(",")[-1].strip() if r["area"] else "Jabodetabek" for r in merged)
    built_at = datetime.now(timezone.utc).isoformat()

    meta_rows = [
        ("total_count", str(len(merged))),
        ("osm_streets_buildings_count", str(src_counts.get("osm_street", 0) + src_counts.get("osm_building", 0))),
        ("overture_places_count", str(src_counts.get("overture_place", 0))),
        ("overture_divisions_count", str(src_counts.get("overture_division", 0))),
        ("overture_release", overture_release),
        ("built_at", built_at),
    ]
    cur.executemany("INSERT INTO meta (key, value) VALUES (?, ?)", meta_rows)
    sql_con.commit()
    cur.execute("VACUUM;")
    sql_con.close()

    tmp_db.replace(out_db)
    size_mb = round(out_db.stat().st_size / (1024 * 1024), 2)

    samples = {
        "divisions": [r for r in merged if r["source"] == "overture_division"][:8],
        "streets": [r for r in merged if r["source"] == "osm_street" and r["category"] != "Gang"][:8],
        "gangs": [r for r in merged if r["category"] == "Gang"][:8],
        "buildings": [r for r in merged if r["source"] == "osm_building"][:8],
        "overture_places": [r for r in merged if r["source"] == "overture_place"][:8],
        "addresses": [r for r in merged if r["source"] == "overture_address"][:8],
    }

    stats = {
        "built_at": built_at,
        "db_path": str(out_db.relative_to(ROOT_DIR)),
        "db_size_mb": size_mb,
        "stops_checked": coverage.count,
        "total_count": len(merged),
        "overture_release": overture_release,
        "counts_by_source": dict(src_counts.most_common()),
        "top_categories": [{"category": k, "count": v} for k, v in cat_counts.most_common(15)],
        "top_areas": [{"area": k, "count": v} for k, v in area_counts.most_common(15)],
        "samples": samples,
    }
    out_stats.write_text(json.dumps(stats, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"\n[DONE] {out_db} ({size_mb:.2f} MB) selesai dalam {time.time() - t0:.1f}s")
    print(f"  Total tempat & alamat : {len(merged):,}")
    print(f"  Per sumber            : {dict(src_counts)}")
    print(f"  Top 8 kategori        : {cat_counts.most_common(8)}")
    print(f"  Top 8 area            : {area_counts.most_common(8)}")
    print(f"  Statistik tersimpan   : {out_stats}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Build Jabodetabek-only SQLite FTS5 places_index.db")
    parser.add_argument("--refresh", action="store_true", help="Paksa query ulang semua layer dari S3")
    parser.add_argument("--rebuild-db-only", action="store_true", help="Bangun ulang DB dari cache parquet")
    parser.add_argument("--include-buildings", action="store_true", help="Ikut ekstrak theme=buildings (opsional, lebih lambat)")
    parser.add_argument("--include-overture-places", action="store_true", help="Ikut ekstrak theme=places Overture (opsional, rawan pin Meta tidak akurat)")
    parser.add_argument("--include-addresses", action="store_true", help="Ikut ekstrak theme=addresses (opsional, lebih lambat)")
    args = parser.parse_args()

    if not STOPS_JSON_PATH.is_file():
        print(f"Error: tidak ditemukan {STOPS_JSON_PATH}", file=sys.stderr)
        return 1

    coverage = StopCoverageFilter(STOPS_JSON_PATH)
    con = connect_duckdb()

    if args.rebuild_db_only:
        release = "cached"
        layer_paths = {
            "divisions": DIVISIONS_PARQUET if DIVISIONS_PARQUET.exists() else None,
            "streets": STREETS_PARQUET if STREETS_PARQUET.exists() else None,
            "buildings": BUILDINGS_PARQUET if BUILDINGS_PARQUET.exists() else None,
            "places": PLACES_PARQUET if args.include_overture_places and PLACES_PARQUET.exists() else None,
            "addresses": ADDR_PARQUET if ADDR_PARQUET.exists() else None,
        }
    else:
        release = discover_overture_release()
        print(f"[Overture] Rilis STAC terbaru: {release}")
        layer_paths = extract_all_layers(
            con,
            release,
            refresh=args.refresh,
            include_buildings=args.include_buildings,
            include_overture_places=args.include_overture_places,
            include_addresses=args.include_addresses,
        )

    if not any(layer_paths.values()):
        print("Error: tidak ada layer data yang berhasil diekstrak.", file=sys.stderr)
        return 1

    build_sqlite_index(con, layer_paths, coverage, release, OUT_DB_PATH, OUT_STATS_PATH)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
