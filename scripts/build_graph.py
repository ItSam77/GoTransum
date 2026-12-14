"""Stage 3a: Build the Jabodetabek transit graph and canonical data/build/ contract files.

Uses networkx to validate connectivity, run sample Jabodetabek Dijkstra queries,
and export compact browser-ready data/build/graph.json plus canonical tables.
"""

from __future__ import annotations

import json
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import networkx as nx

ROOT_DIR = Path(__file__).resolve().parent.parent
STAGE2_DIR = ROOT_DIR / "data" / "raw" / "stage2"
STAGE3_DIR = ROOT_DIR / "data" / "raw" / "stage3"
BUILD_DIR = ROOT_DIR / "data" / "build"


def load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, data: Any, *, compact: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if compact:
        path.write_text(
            json.dumps(data, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
    else:
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def find_stop_by_name(
    stops: list[dict[str, Any]], query: str, preferred_mode: str | None = None
) -> dict[str, Any] | None:
    q = query.lower()
    cands = [s for s in stops if q in s["name"].lower()]
    if preferred_mode:
        pref = [s for s in cands if s["mode"] == preferred_mode]
        if pref:
            cands = pref
    if not cands:
        return None
    # Prefer exact match
    exact = [s for s in cands if s["name"].lower() == q]
    return exact[0] if exact else cands[0]


def main() -> None:
    BUILD_DIR.mkdir(parents=True, exist_ok=True)
    STAGE3_DIR.mkdir(parents=True, exist_ok=True)

    stops: list[dict[str, Any]] = load_json(STAGE2_DIR / "stops.json")
    lines: list[dict[str, Any]] = load_json(STAGE2_DIR / "lines.json")
    line_stops: list[dict[str, Any]] = load_json(STAGE2_DIR / "line_stops.json")
    headways: list[dict[str, Any]] = load_json(STAGE2_DIR / "headways.json")
    transfers: list[dict[str, Any]] = load_json(STAGE2_DIR / "transfers.json")

    stop_by_id = {s["id"]: s for s in stops}
    line_by_id = {l["id"]: l for l in lines}

    # Kumpulkan lini yang melayani tiap stop
    lines_at_stop: dict[str, set[str]] = defaultdict(set)
    for ls in line_stops:
        lines_at_stop[ls["stop_id"]].add(ls["line_id"])

    G = nx.MultiDiGraph()
    for s in stops:
        G.add_node(
            s["id"],
            **s,
            lines=sorted(lines_at_stop.get(s["id"], set())),
        )

    # Kelompokkan line_stops berdasarkan (line_id, direction) lalu urutkan seq
    grouped_ls: dict[tuple[str, int], list[dict[str, Any]]] = defaultdict(list)
    for ls in line_stops:
        grouped_ls[(ls["line_id"], int(ls["direction"]))].append(ls)

    edges_out: list[dict[str, Any]] = []
    ride_edge_count = 0
    for (lid, direction), seq_rows in sorted(grouped_ls.items()):
        seq_rows.sort(key=lambda x: int(x["seq"]))
        line_info = line_by_id[lid]
        for i in range(1, len(seq_rows)):
            prev_row = seq_rows[i - 1]
            cur_row = seq_rows[i]
            u = prev_row["stop_id"]
            v = cur_row["stop_id"]
            w = float(cur_row["ride_min_from_prev"])
            stop_type = stop_by_id[v]["stop_type"]
            conf = cur_row["time_confidence"]

            G.add_edge(
                u,
                v,
                kind="ride",
                line_id=lid,
                direction=direction,
                mode=line_info["mode"],
                stop_type=stop_type,
                weight_min=w,
                time_confidence=conf,
            )
            edges_out.append(
                {
                    "u": u,
                    "v": v,
                    "kind": "ride",
                    "line_id": lid,
                    "dir": direction,
                    "mode": line_info["mode"],
                    "stop_type": stop_type,
                    "min": w,
                    "conf": conf,
                }
            )
            ride_edge_count += 1

    transfer_edge_count = 0
    for tr in transfers:
        u = tr["from_stop_id"]
        v = tr["to_stop_id"]
        w = float(tr["walk_min"])
        G.add_edge(
            u,
            v,
            kind="transfer",
            line_id=None,
            direction=None,
            mode="walk",
            stop_type="transfer",
            weight_min=w,
            time_confidence="manual",
        )
        edges_out.append(
            {
                "u": u,
                "v": v,
                "kind": "transfer",
                "line_id": None,
                "dir": None,
                "mode": "walk",
                "stop_type": "transfer",
                "min": w,
                "conf": "manual",
            }
        )
        transfer_edge_count += 1

    # Diagnostik konektivitas
    wccs = sorted(nx.weakly_connected_components(G), key=len, reverse=True)
    sccs = sorted(nx.strongly_connected_components(G), key=len, reverse=True)

    # Bangun graf sederhana ber-bobot minimum untuk sanity check Dijkstra
    DG = nx.DiGraph()
    for n in G.nodes:
        DG.add_node(n)
    for u, v, data in G.edges(data=True):
        w = float(data["weight_min"])
        # Beri penalti kecil 4 menit per transfer untuk sanity check jalur
        pen = 4.0 if data["kind"] == "transfer" else 0.0
        eff = w + pen
        if not DG.has_edge(u, v) or eff < DG[u][v]["weight"]:
            DG.add_edge(u, v, weight=eff, raw_min=w, kind=data["kind"], line_id=data["line_id"])

    sample_queries = [
        ("Rangkasbitung", "krl", "Bundaran HI", "mrt"),
        ("Cikarang", "krl", "Blok M", "mrt"),
        ("Bogor", "krl", "Jakarta Kota", "krl"),
        ("Harjamukti", "lrt_jabodebek", "Dukuh Atas", "mrt"),
        ("Puri Beta 2", "tj", "Monumen Nasional", "tj"),
        ("BSD", "tj_non_brt", "Monumen Nasional", "tj"),
        ("Ciputat", "tj_non_brt", "Blok M", "mrt"),
        ("Vida", "tj_non_brt", "Bundaran HI", "mrt"),
    ]
    sample_routes: list[dict[str, Any]] = []
    for o_q, o_mode, d_q, d_mode in sample_queries:
        orig = find_stop_by_name(stops, o_q, o_mode)
        dest = find_stop_by_name(stops, d_q, d_mode)
        if not orig or not dest:
            sample_routes.append(
                {
                    "origin": o_q,
                    "destination": d_q,
                    "status": "stop_not_found",
                }
            )
            continue
        try:
            path = nx.shortest_path(DG, orig["id"], dest["id"], weight="weight")
            raw_total = 0.0
            lines_used: list[str] = []
            transfers_used = 0
            for a, b in zip(path[:-1], path[1:]):
                edata = DG[a][b]
                raw_total += float(edata["raw_min"])
                if edata["kind"] == "transfer":
                    transfers_used += 1
                elif edata["line_id"] and (not lines_used or lines_used[-1] != edata["line_id"]):
                    lines_used.append(edata["line_id"])
            sample_routes.append(
                {
                    "origin": f"{orig['name']} ({orig['mode']})",
                    "destination": f"{dest['name']} ({dest['mode']})",
                    "status": "ok",
                    "hops": len(path) - 1,
                    "transfers": transfers_used,
                    "ride_plus_walk_min": round(raw_total, 1),
                    "lines_used": lines_used,
                }
            )
        except nx.NetworkXNoPath:
            sample_routes.append(
                {
                    "origin": f"{orig['name']} ({orig['mode']})",
                    "destination": f"{dest['name']} ({dest['mode']})",
                    "status": "no_path",
                }
            )

    # Tulis tabel kontrak ke data/build/
    write_json(BUILD_DIR / "stops.json", stops)
    write_json(BUILD_DIR / "lines.json", lines)
    write_json(BUILD_DIR / "line_stops.json", line_stops)
    write_json(BUILD_DIR / "headways.json", headways)
    write_json(BUILD_DIR / "transfers.json", transfers)

    # Bundel compact graph.json untuk frontend
    stops_with_lines = [
        {**s, "lines": sorted(lines_at_stop.get(s["id"], set()))} for s in stops
    ]
    graph_bundle = {
        "metadata": {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "scope": "Jabodetabek Rail + TransJakarta (BRT, Non-BRT, Transjabodetabek) + JakLingko Mikrotrans",
            "stops_count": len(stops),
            "lines_count": len(lines),
            "ride_edges": ride_edge_count,
            "transfer_edges": transfer_edge_count,
        },
        "stops": stops_with_lines,
        "lines": lines,
        "headways": headways,
        "edges": edges_out,
    }
    write_json(BUILD_DIR / "graph.json", graph_bundle, compact=True)

    validation = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "nodes": G.number_of_nodes(),
        "edges_total": G.number_of_edges(),
        "ride_edges": ride_edge_count,
        "transfer_edges": transfer_edge_count,
        "weakly_connected_components_count": len(wccs),
        "weakly_connected_component_sizes": [len(c) for c in wccs],
        "strongly_connected_components_count": len(sccs),
        "largest_scc_size": len(sccs[0]) if sccs else 0,
        "small_scc_details": [
            [f"{stop_by_id[nid]['mode']}:{stop_by_id[nid]['name']}" for nid in comp]
            for comp in sccs[1:]
        ],
        "sample_routes": sample_routes,
    }
    write_json(STAGE3_DIR / "graph_validation.json", validation)

    print("\n=== RINGKASAN TAHAP 3a (GRAF TRANSIT) ===")
    print(f"  Nodes               : {validation['nodes']}")
    print(f"  Ride edges          : {ride_edge_count}")
    print(f"  Transfer edges      : {transfer_edge_count}")
    print(f"  Weakly connected    : {len(wccs)} komponen (terbesar {len(wccs[0])})")
    print(f"  Strongly connected  : {len(sccs)} komponen (terbesar {len(sccs[0])})")
    for sr in sample_routes:
        print(f"  Sample {sr['origin']} -> {sr['destination']}: {sr}")


if __name__ == "__main__":
    main()
