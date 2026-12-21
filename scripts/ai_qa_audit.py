#!/usr/bin/env python3
"""Offline AI QA / Anomaly Detection audit script for GoTransit.

Checks representative Jabodetabek OD pairs against ROUTING_API_URL:
- Non-empty routes & Pareto cheapest-first ordering
- No same-line U-turn loops
- Realistic duration vs straight-line distance
- Street polyline resolution (including toll-road pin near Jalan Tol Serpong-Cinere)
- Geocode typo rewrite fallback sanity ("stasiun mgri", "gandaria sity")

Optional: pass --with-ai to summarize detected anomalies using Gemini REST API
when GEMINI_API_KEY is available in the environment.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any


OD_PAIRS: list[dict[str, Any]] = [
    {"name": "Blok M -> Monas", "o": (-6.2442, 106.8012), "d": (-6.1754, 106.8272)},
    {"name": "Lebak Bulus -> Bundaran HI", "o": (-6.2893, 106.7749), "d": (-6.1918, 106.8230)},
    {"name": "Dukuh Atas -> Blok M", "o": (-6.2008, 106.8228), "d": (-6.2442, 106.8012)},
    {"name": "Depok -> Sudirman", "o": (-6.3911, 106.8225), "d": (-6.2024, 106.8235)},
    {"name": "Bekasi -> SCBD", "o": (-6.2360, 106.9990), "d": (-6.2255, 106.8087)},
    {"name": "Bogor -> Sudirman", "o": (-6.5950, 106.7905), "d": (-6.2024, 106.8235)},
    {"name": "Tangerang -> Blok M", "o": (-6.1783, 106.6319), "d": (-6.2442, 106.8012)},
    {"name": "Benda Baru -> Blok M", "o": (-6.3420, 106.7160), "d": (-6.2442, 106.8012)},
    {"name": "Pamulang -> Monas", "o": (-6.3426, 106.7347), "d": (-6.1754, 106.8272)},
    {"name": "Ciputat -> Kuningan", "o": (-6.3118, 106.7475), "d": (-6.2248, 106.8331)},
    {"name": "Andara -> Blok M", "o": (-6.3105, 106.8035), "d": (-6.2442, 106.8012)},
    {"name": "GI -> PIK", "o": (-6.1950, 106.8200), "d": (-6.1090, 106.7405)},
    {"name": "Kelapa Gading -> SCBD", "o": (-6.1575, 106.9080), "d": (-6.2255, 106.8087)},
    {"name": "Cibubur -> Kuningan", "o": (-6.3728, 106.8935), "d": (-6.2248, 106.8331)},
    {"name": "Kemang -> Monas", "o": (-6.2605, 106.8135), "d": (-6.1754, 106.8272)},
    {"name": "Bintaro -> Sudirman", "o": (-6.2775, 106.7455), "d": (-6.2024, 106.8235)},
    {"name": "Kota Tua -> Blok M", "o": (-6.1376, 106.8147), "d": (-6.2442, 106.8012)},
    {"name": "AEON Tj Barat -> Blok M", "o": (-6.3061, 106.8404), "d": (-6.2442, 106.8012)},
]

GEOCODE_CHECKS: list[tuple[str, str]] = [
    ("stasiun mgri", "manggarai"),
    ("gandaria sity", "gandaria"),
    ("unpam", "pamulang"),
]


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(dlon / 2) ** 2
    )
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def http_json(url: str, payload: dict[str, Any] | None = None, timeout: int = 15) -> Any:
    data = None
    headers = {"User-Agent": "GoTransit-QA/1.0"}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def dominates(a: dict[str, Any], b: dict[str, Any]) -> bool:
    af, bf = a["fare"], b["fare"]
    not_worse = (
        af["total_low"] <= bf["total_low"]
        and af["total_high"] <= bf["total_high"]
        and a["total_mid"] <= b["total_mid"]
    )
    strictly_better = (
        af["total_low"] < bf["total_low"]
        or af["total_high"] < bf["total_high"]
        or a["total_mid"] < b["total_mid"]
        or a["transit_route"]["transfers"] < b["transit_route"]["transfers"]
    )
    return not_worse and strictly_better


def summarize_with_gemini(anomalies: list[str]) -> str | None:
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key or not anomalies:
        return None
    model = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    prompt = (
        "Ringkas akar masalah yang paling mungkin dan prioritas perbaikan untuk daftar "
        "anomali QA GoTransit berikut dalam 3-5 poin singkat Bahasa Indonesia:\n"
        + "\n".join(f"- {a}" for a in anomalies[:25])
    )
    body = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.2, "maxOutputTokens": 400},
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        parts = data["candidates"][0]["content"]["parts"]
        return "".join(p.get("text", "") for p in parts).strip() or None
    except Exception:
        return None


def main() -> int:
    parser = argparse.ArgumentParser(description="GoTransit offline QA & anomaly audit")
    parser.add_argument(
        "--base-url",
        default=os.environ.get("ROUTING_API_URL", "http://127.0.0.1:8080"),
        help="Base URL of routing-rs service",
    )
    parser.add_argument(
        "--out",
        default="scripts/qa_report.md",
        help="Output markdown report path",
    )
    parser.add_argument(
        "--skip-street",
        action="store_true",
        help="Skip external street polyline check (useful for offline CI)",
    )
    parser.add_argument(
        "--with-ai",
        action="store_true",
        help="Summarize anomalies using Gemini if GEMINI_API_KEY is set",
    )
    args = parser.parse_args()
    base = args.base_url.rstrip("/")

    critical: list[str] = []
    warnings: list[str] = []
    rows: list[str] = []

    # 1. Health check
    try:
        health = http_json(f"{base}/healthz", timeout=5)
        if health.get("status") != "ok":
            critical.append(f"Healthz returned non-ok status: {health}")
    except Exception as exc:
        critical.append(f"Cannot reach {base}/healthz: {exc}")
        print(f"ERROR: {critical[-1]}", file=sys.stderr)
        return 1

    # 2. OD Pair checks
    for pair in OD_PAIRS:
        olat, olon = pair["o"]
        dlat, dlon = pair["d"]
        dist_km = haversine_km(olat, olon, dlat, dlon)
        body = {
            "origin": {"label": pair["name"].split("->")[0].strip(), "lat": olat, "lon": olon},
            "dest": {"label": pair["name"].split("->")[1].strip(), "lat": dlat, "lon": dlon},
            "depart_time": "10:00",
            "day_type": "weekday",
            "period": "auto",
            "use_integration": False,
            "skip_remote_table": True,
            "max_routes": 3,
        }
        try:
            res = http_json(f"{base}/api/route", body)
        except Exception as exc:
            critical.append(f"[{pair['name']}] /api/route failed: {exc}")
            rows.append(f"| {pair['name']} | ERROR | - | - | {exc} |")
            continue

        routes = res.get("routes", [])
        if not routes:
            critical.append(f"[{pair['name']}] returned 0 routes")
            rows.append(f"| {pair['name']} | FAIL | 0 | - | Tidak ada rute |")
            continue

        r0 = routes[0]
        if "Termurah" not in r0.get("tags", []) and not r0.get("direct_walk_only"):
            warnings.append(f"[{pair['name']}] routes[0] missing 'Termurah' tag: {r0.get('tags')}")

        # Check Pareto ordering (no dominated route before non-dominated)
        dom_flags = [
            any(i != j and dominates(routes[j], routes[i]) for j in range(len(routes)))
            for i in range(len(routes))
        ]
        seen_dom = False
        for i, is_dom in enumerate(dom_flags):
            if is_dom:
                seen_dom = True
            elif seen_dom:
                critical.append(f"[{pair['name']}] non-dominated route #{i+1} placed after dominated route")

        # Check duplicate same-line loops & duration sanity
        for idx, rt in enumerate(routes):
            seen_lines: set[str] = set()
            for leg in rt["transit_route"]["legs"]:
                if leg["kind"] == "ride":
                    lid = leg.get("line_id") or ""
                    if lid in seen_lines:
                        critical.append(f"[{pair['name']}] route #{idx+1} boards same line {lid} twice")
                    seen_lines.add(lid)
            mid_min = rt["total_mid"]
            if dist_km > 1.0 and mid_min > max(120.0, dist_km * 9.5 + 45.0):
                warnings.append(f"[{pair['name']}] route #{idx+1} slow ({mid_min} mnt for {dist_km:.1f} km)")

        r0_fare = f"Rp{r0['fare']['total_low']:,}".replace(",", ".")
        r0_dur = f"{r0['total_low']:.0f}-{r0['total_high']:.0f} mnt"
        rows.append(f"| {pair['name']} | OK | {len(routes)} | {r0_fare} / {r0_dur} | {r0.get('signature', '')} |")

    # 3. Geocode typo checks
    for q, expect in GEOCODE_CHECKS:
        try:
            url = f"{base}/api/geocode?q={urllib.parse.quote(q)}&mode=full"
            g = http_json(url, timeout=10)
            hits = g.get("results", [])
            matched = any(expect in (h.get("label", "") + " " + h.get("sublabel", "")).lower() for h in hits)
            if not matched:
                warnings.append(f"[Geocode '{q}'] expected '{expect}' not found in {len(hits)} hits")
        except Exception as exc:
            warnings.append(f"[Geocode '{q}'] request failed: {exc}")

    # 4. Toll-road ojol polyline check
    if not args.skip_street:
        toll_payload = {
            "jobs": [
                {
                    "slot": "toll-ojol-check",
                    "from": {"lat": -6.335851, "lon": 106.7440146},
                    "to": {"lat": -6.331231, "lon": 106.74851},
                    "profile": "ojol",
                }
            ]
        }
        try:
            sb = http_json(f"{base}/api/street/batch", toll_payload, timeout=15)
            seg = (sb.get("results") or [None])[0]
            if seg is None:
                warnings.append("[Street toll-road check] returned null (ensure routing-rs uses latest build with Valhalla motorcycle fallback)")
        except Exception as exc:
            warnings.append(f"[Street toll-road check] failed: {exc}")

    ai_summary = summarize_with_gemini(critical + warnings) if args.with_ai else None

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    lines = [
        "# GoTransit QA & Anomaly Audit Report",
        "",
        f"- Endpoint: `{base}`",
        f"- OD Pairs tested: **{len(OD_PAIRS)}**",
        f"- Critical anomalies: **{len(critical)}**",
        f"- Warnings: **{len(warnings)}**",
        "",
        "| Rute | Status | Opsi | Opsi #1 | Signature |",
        "| --- | --- | --- | --- | --- |",
        *rows,
        "",
    ]
    if critical:
        lines.extend(["## Critical Anomalies", *[f"- {c}" for c in critical], ""])
    if warnings:
        lines.extend(["## Warnings", *[f"- {w}" for w in warnings], ""])
    if ai_summary:
        lines.extend(["## Ringkasan AI (Gemini)", ai_summary, ""])

    out_path.write_text("\n".join(lines), encoding="utf-8")
    print(f"QA report saved to {out_path} (critical={len(critical)}, warnings={len(warnings)})")
    return 1 if critical else 0


if __name__ == "__main__":
    raise SystemExit(main())
