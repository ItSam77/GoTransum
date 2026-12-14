"""Stage 3b: Fetch DKI Jakarta POIs from Overpass, curate them, and compute poi_access tiers.

Produces data/build/pois.json, data/build/poi_access.json, and
data/raw/stage3/poi_access_validation.json.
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

import requests
from shapely.geometry import Point, shape
from shapely.strtree import STRtree

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_RAW_DIR = ROOT_DIR / "data" / "raw"
OVERPASS_DIR = DATA_RAW_DIR / "overpass"
STAGE3_DIR = DATA_RAW_DIR / "stage3"
BUILD_DIR = ROOT_DIR / "data" / "build"

OVERPASS_ENDPOINTS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]

DKI_POI_BBOX = (-6.38, 106.68, -6.08, 106.98)
GRID_ROWS = 2
GRID_COLS = 2

REQUEST_HEADERS = {
    "User-Agent": "JakartaTransitGuide/0.1 (Stage3-POIAccess; OSM Overpass)"
}

_LAST_OVERPASS_CALL = 0.0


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
    s = re.sub(r"[^a-z0-9\s]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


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


def classify_poi(tags: dict[str, str]) -> tuple[str, str] | None:
    tourism = tags.get("tourism", "")
    leisure = tags.get("leisure", "")
    historic = tags.get("historic", "")
    amenity = tags.get("amenity", "")
    shop = tags.get("shop", "")

    if tourism in ("museum", "gallery", "arts_centre"):
        return "museum", tourism
    if leisure in ("park", "garden", "nature_reserve"):
        return "taman", leisure
    if tourism in ("attraction", "theme_park", "zoo", "viewpoint") or historic in (
        "monument",
        "memorial",
        "heritage",
    ):
        return "wisata", tourism or historic
    if amenity in ("library", "theatre", "cinema"):
        return "budaya", amenity
    if shop in ("mall", "books") or amenity == "marketplace":
        return "mal_belanja", shop or amenity
    if amenity == "cafe":
        return "kafe", "cafe"
    if amenity in ("restaurant", "food_court"):
        return "kuliner", amenity
    return None


def tag_richness_score(tags: dict[str, str]) -> int:
    score = 0
    if tags.get("opening_hours"):
        score += 4
    if tags.get("website") or tags.get("contact:website"):
        score += 3
    if tags.get("wikipedia") or tags.get("wikidata"):
        score += 3
    if tags.get("cuisine"):
        score += 2
    if tags.get("addr:street"):
        score += 1
    if tags.get("description"):
        score += 1
    return score


def load_dki_polygon():
    gj = json.loads((DATA_RAW_DIR / "dki_boundary.geojson").read_text(encoding="utf-8"))
    return shape(gj["features"][0]["geometry"])


def fetch_pois_raw(offline: bool, refresh: bool) -> list[dict[str, Any]]:
    s0, w0, n0, e0 = DKI_POI_BBOX
    dlat = (n0 - s0) / GRID_ROWS
    dlon = (e0 - w0) / GRID_COLS

    by_key: dict[tuple[str, int], dict[str, Any]] = {}
    for r in range(GRID_ROWS):
        for c in range(GRID_COLS):
            bs = round(s0 + r * dlat, 6)
            bn = round(s0 + (r + 1) * dlat, 6)
            bw = round(w0 + c * dlon, 6)
            be = round(w0 + (c + 1) * dlon, 6)

            q = f"""
[out:json][timeout:120];
(
  nwr["name"]["tourism"~"^(museum|gallery|arts_centre|attraction|theme_park|zoo|viewpoint)$"]({bs},{bw},{bn},{be});
  nwr["name"]["leisure"~"^(park|garden|nature_reserve)$"]({bs},{bw},{bn},{be});
  nwr["name"]["historic"~"^(monument|memorial|heritage)$"]({bs},{bw},{bn},{be});
  nwr["name"]["amenity"="cafe"]({bs},{bw},{bn},{be});
  nwr["name"]["amenity"~"^(restaurant|food_court)$"]["opening_hours"]({bs},{bw},{bn},{be});
  nwr["name"]["amenity"~"^(restaurant|food_court)$"]["cuisine"]({bs},{bw},{bn},{be});
  nwr["name"]["amenity"~"^(restaurant|food_court)$"]["website"]({bs},{bw},{bn},{be});
  nwr["name"]["shop"~"^(mall|books)$"]({bs},{bw},{bn},{be});
  nwr["name"]["amenity"~"^(marketplace|library|theatre|cinema)$"]({bs},{bw},{bn},{be});
);
out center tags;
""".strip()

            res = overpass_query(
                q,
                OVERPASS_DIR / f"pois_dki_r{r}_c{c}.json",
                offline=offline,
                refresh=refresh,
            )
            for el in res.get("elements", []):
                if el.get("type") in ("node", "way", "relation"):
                    by_key[(el["type"], int(el["id"]))] = el

    print(f"[POI OSM] {len(by_key)} elemen mentah dari {GRID_ROWS}x{GRID_COLS} tile.")
    return list(by_key.values())


def curate_pois(
    raw_elements: list[dict[str, Any]], dki_geom: Any
) -> list[dict[str, Any]]:
    candidates: list[dict[str, Any]] = []
    for el in raw_elements:
        tags = el.get("tags", {})
        name = (tags.get("name") or "").strip()
        if not name or len(name) < 2:
            continue
        # Abaikan taman kecil/lingkungan anonim atau fasilitas terlarang/rusak
        if tags.get("access") in ("private", "no"):
            continue
        if any(k in tags for k in ("disused", "abandoned", "construction", "proposed")):
            continue

        cat_pair = classify_poi(tags)
        if not cat_pair:
            continue
        category, subcat = cat_pair

        coords = extract_lat_lon(el)
        if not coords:
            continue
        lat, lon = coords
        if not dki_geom.covers(Point(lon, lat)):
            continue

        richness = tag_richness_score(tags)
        candidates.append(
            {
                "osm_type": el["type"],
                "osm_num_id": int(el["id"]),
                "osm_id": f"{el['type']}/{el['id']}",
                "name": name,
                "norm_name": normalize_name(name),
                "category": category,
                "subcat": subcat,
                "lat": lat,
                "lon": lon,
                "richness": richness,
                "tags": tags,
            }
        )

    # Deduplikasi nama yang sama dalam radius 100m (prioritaskan tag lebih kaya, lalu node/way)
    candidates.sort(
        key=lambda x: (
            -x["richness"],
            0 if x["osm_type"] == "node" else 1,
            x["osm_num_id"],
        )
    )
    deduped: list[dict[str, Any]] = []
    by_norm: dict[str, list[dict[str, Any]]] = defaultdict(list)

    for c in candidates:
        nn = c["norm_name"]
        if not nn:
            continue
        dup = False
        for existing in by_norm.get(nn, []):
            if haversine_m(c["lat"], c["lon"], existing["lat"], existing["lon"]) <= 100.0:
                dup = True
                break
        if not dup:
            by_norm[nn].append(c)
            deduped.append(c)

    # Untuk kategori sangat padat (kafe, kuliner), kurasi top 250 per kategori dengan sebaran spasial
    final_items: list[dict[str, Any]] = []
    by_cat: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in deduped:
        by_cat[item["category"]].append(item)

    for cat, items in sorted(by_cat.items()):
        if cat in ("kafe", "kuliner") and len(items) > 250:
            # Pilih secara round-robin antar sel grid 0.02 derajat agar tersebar merata di DKI
            grid_buckets: dict[tuple[int, int], list[dict[str, Any]]] = defaultdict(list)
            for it in items:
                cell = (int(it["lat"] / 0.02), int(it["lon"] / 0.02))
                grid_buckets[cell].append(it)
            picked: list[dict[str, Any]] = []
            bucket_keys = sorted(grid_buckets.keys())
            while len(picked) < 250:
                progressed = False
                for k in bucket_keys:
                    if grid_buckets[k]:
                        picked.append(grid_buckets[k].pop(0))
                        progressed = True
                        if len(picked) >= 250:
                            break
                if not progressed:
                    break
            final_items.extend(picked)
        else:
            final_items.extend(items)

    final_items.sort(key=lambda x: (x["category"], x["name"], x["osm_id"]))

    pois_out: list[dict[str, Any]] = []
    for it in final_items:
        t = it["tags"]
        tags_meta: dict[str, Any] = {
            "osm_id": it["osm_id"],
            "subcategory": it["subcat"],
        }
        if t.get("opening_hours"):
            tags_meta["opening_hours"] = t["opening_hours"]
        website = t.get("website") or t.get("contact:website")
        if website:
            tags_meta["website"] = website
        if t.get("cuisine"):
            tags_meta["cuisine"] = t["cuisine"]
        if t.get("addr:street"):
            tags_meta["addr"] = t["addr:street"]
        if t.get("wikipedia"):
            tags_meta["wikipedia"] = t["wikipedia"]

        pois_out.append(
            {
                "id": f"poi_{it['osm_id'].replace('/', '_')}",
                "name": it["name"],
                "category": it["category"],
                "lat": round(it["lat"], 6),
                "lon": round(it["lon"], 6),
                "tags_json": json.dumps(tags_meta, ensure_ascii=False),
            }
        )
    return pois_out


def compute_poi_access(
    pois: list[dict[str, Any]], stops: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    stop_points = [Point(s["lon"], s["lat"]) for s in stops]
    stop_tree = STRtree(stop_points)
    deg_1600m = 1600.0 / 111000.0

    access_rows: list[dict[str, Any]] = []
    for poi in pois:
        plat, plon = poi["lat"], poi["lon"]
        pt = Point(plon, plat)
        cand_idxs = list(stop_tree.query(pt.buffer(deg_1600m)))

        scored_stops: list[tuple[float, dict[str, Any]]] = []
        for idx in cand_idxs:
            st = stops[int(idx)]
            d_straight = haversine_m(plat, plon, st["lat"], st["lon"])
            scored_stops.append((d_straight, st))

        # Jika tidak ada stop dalam 1.6 km, cari stop terdekat di seluruh jaringan
        if not scored_stops:
            best_st = min(
                stops,
                key=lambda s: haversine_m(plat, plon, s["lat"], s["lon"]),
            )
            scored_stops = [
                (haversine_m(plat, plon, best_st["lat"], best_st["lon"]), best_st)
            ]

        scored_stops.sort(key=lambda x: x[0])

        selected: list[tuple[float, dict[str, Any]]] = []
        used_modes: set[str] = set()

        # Selalu ambil stasiun/halte terdekat pertama
        first_d, first_st = scored_stops[0]
        selected.append((first_d, first_st))
        used_modes.add(first_st["mode"])

        # Tambah hingga 2 stop lain dalam radius walk_m <= 1500m (d_straight <= 1200m), prioritaskan moda berbeda
        within_1500 = [x for x in scored_stops[1:] if x[0] * 1.25 <= 1500.0]
        for d, st in within_1500:
            if len(selected) >= 3:
                break
            if st["mode"] not in used_modes:
                selected.append((d, st))
                used_modes.add(st["mode"])

        for d, st in within_1500:
            if len(selected) >= 3:
                break
            if all(st["id"] != s2["id"] for _, s2 in selected):
                selected.append((d, st))

        for d_straight, st in selected:
            walk_m = int(round(d_straight * 1.25))
            walk_min = round(max(1.0, walk_m / 75.0), 1)  # 4.5 km/jam = 75 m/menit
            if walk_min <= 10.0:
                tier = 1
            elif walk_min <= 20.0:
                tier = 2
            else:
                tier = 3

            access_rows.append(
                {
                    "poi_id": poi["id"],
                    "stop_id": st["id"],
                    "walk_m": walk_m,
                    "walk_min": walk_min,
                    "tier": tier,
                }
            )

    return access_rows


def write_json(path: Path, data: Any, *, compact: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if compact:
        path.write_text(
            json.dumps(data, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
    else:
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Stage 3b: Tarik POI DKI Jakarta dari Overpass dan hitung poi_access."
    )
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--refresh", action="store_true")
    args = parser.parse_args()

    if args.offline and args.refresh:
        raise SystemExit("Tidak bisa memakai --offline dan --refresh bersamaan.")

    STAGE3_DIR.mkdir(parents=True, exist_ok=True)
    dki_geom = load_dki_polygon()
    stops = json.loads((BUILD_DIR / "stops.json").read_text(encoding="utf-8"))

    raw_pois = fetch_pois_raw(offline=args.offline, refresh=args.refresh)
    pois = curate_pois(raw_pois, dki_geom)
    poi_access = compute_poi_access(pois, stops)

    write_json(BUILD_DIR / "pois.json", pois, compact=True)
    write_json(BUILD_DIR / "poi_access.json", poi_access, compact=True)

    # Hitung tier terbaik (minimum) per POI untuk statistik
    best_tier_by_poi: dict[str, int] = {}
    for row in poi_access:
        pid = row["poi_id"]
        if pid not in best_tier_by_poi or row["tier"] < best_tier_by_poi[pid]:
            best_tier_by_poi[pid] = row["tier"]

    oh_count = 0
    web_count = 0
    for p in pois:
        tm = json.loads(p["tags_json"])
        if "opening_hours" in tm:
            oh_count += 1
        if "website" in tm:
            web_count += 1

    validation = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "raw_elements_fetched": len(raw_pois),
        "pois_curated_dki": len(pois),
        "pois_by_category": dict(Counter(p["category"] for p in pois)),
        "poi_access_rows": len(poi_access),
        "best_tier_per_poi": dict(Counter(best_tier_by_poi.values())),
        "all_access_tier_counts": dict(Counter(r["tier"] for r in poi_access)),
        "metadata_coverage": {
            "with_opening_hours": oh_count,
            "with_website": web_count,
        },
        "file_sizes_bytes": {
            "pois_json": (BUILD_DIR / "pois.json").stat().st_size,
            "poi_access_json": (BUILD_DIR / "poi_access.json").stat().st_size,
            "graph_json": (BUILD_DIR / "graph.json").stat().st_size,
        },
    }
    write_json(STAGE3_DIR / "poi_access_validation.json", validation)

    print("\n=== RINGKASAN TAHAP 3b (POI DKI & AKSES TRANSIT) ===")
    print(f"  POI terkurasi DKI   : {len(pois)}")
    print(f"  Per kategori        : {validation['pois_by_category']}")
    print(f"  Tier terbaik/POI    : {validation['best_tier_per_poi']}")
    print(f"  Baris poi_access    : {len(poi_access)}")
    print(f"  Ukuran file (bytes) : {validation['file_sizes_bytes']}")


if __name__ == "__main__":
    main()
