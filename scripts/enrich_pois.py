#!/usr/bin/env python3
"""Offline POI enrichment pipeline for GoTransit.

Reads data/build/pois.json and writes data/build/pois_enriched.json with:
- vibe_tags: subset of ["ramah-laptop","indoor","outdoor","keluarga","cocok-malam","edukasi","kuliner","belanja"]
- est_visit_min: integer estimated visit duration in minutes
- short_desc_id: concise Indonesian description (1 sentence)

Supports:
- --offline: fast deterministic rule-based enrichment (zero API cost)
- default (when GEMINI_API_KEY is set): batch enrichment via Gemini REST API with rule fallback
- --dry-run, --limit N, --batch-size 25, --resume
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.request
from pathlib import Path
from typing import Any


VALID_TAGS = {
    "ramah-laptop",
    "indoor",
    "outdoor",
    "keluarga",
    "cocok-malam",
    "edukasi",
    "kuliner",
    "belanja",
}


def parse_tags_json(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            pass
    return {}


def rule_enrich_poi(poi: dict[str, Any]) -> dict[str, Any]:
    name = str(poi.get("name", "")).strip()
    cat = str(poi.get("category", "")).strip().lower()
    tags = parse_tags_json(poi.get("tags_json"))
    sub = str(tags.get("subcategory", "")).lower()
    oh = str(tags.get("opening_hours", "")).lower()

    vibe: list[str] = []
    if cat == "kafe":
        vibe.extend(["kuliner", "ramah-laptop", "indoor"])
        est_min = 75
        desc = f"{name} cocok untuk ngopi santai, bertemu teman, atau bekerja dengan laptop."
    elif cat == "kuliner":
        vibe.extend(["kuliner", "indoor"])
        est_min = 60
        desc = f"{name} menjadi pilihan tempat makan dan kuliner yang mudah dijangkau transit."
    elif cat == "museum":
        vibe.extend(["edukasi", "indoor", "keluarga"])
        est_min = 90
        desc = f"{name} menawarkan kunjungan edukatif dan koleksi sejarah/seni di ruang dalam."
    elif cat == "taman":
        vibe.extend(["outdoor", "keluarga"])
        est_min = 60
        desc = f"{name} merupakan ruang terbuka hijau yang pas untuk santai sore atau aktivitas keluarga."
    elif cat == "wisata":
        vibe.extend(["outdoor", "keluarga", "edukasi"])
        est_min = 90
        desc = f"{name} adalah destinasi wisata dan ikon kota yang cocok untuk rekreasi."
    elif cat == "mal_belanja":
        vibe.extend(["belanja", "indoor", "keluarga", "kuliner"])
        est_min = 120
        desc = f"{name} adalah pusat perbelanjaan lengkap dengan area makan dan fasilitas indoor."
    elif cat == "budaya":
        if sub == "cinema":
            vibe.extend(["indoor", "cocok-malam"])
            est_min = 120
            desc = f"{name} cocok untuk hiburan menonton film di dalam ruangan."
        elif sub == "theatre":
            vibe.extend(["indoor", "edukasi", "cocok-malam"])
            est_min = 110
            desc = f"{name} menghadirkan pertunjukan seni dan acara budaya indoor."
        else:
            vibe.extend(["indoor", "edukasi", "ramah-laptop"])
            est_min = 90
            desc = f"{name} merupakan ruang baca atau budaya yang tenang untuk belajar dan fokus."
    else:
        vibe.append("indoor")
        est_min = 60
        desc = f"{name} dapat dijangkau menggunakan jaringan transportasi umum Jabodetabek."

    if "24/7" in oh or "23:00" in oh or "24:00" in oh or "00:00" in oh or "01:00" in oh:
        if "cocok-malam" not in vibe:
            vibe.append("cocok-malam")

    vibe_clean = [t for t in dict.fromkeys(vibe) if t in VALID_TAGS][:4]
    return {
        "vibe_tags": vibe_clean,
        "est_visit_min": est_min,
        "short_desc_id": desc[:140],
        "enrichment_source": "rule",
    }


def gemini_enrich_batch(batch: list[dict[str, Any]], api_key: str, model: str) -> dict[str, dict[str, Any]]:
    compact = []
    for p in batch:
        t = parse_tags_json(p.get("tags_json"))
        compact.append(
            {
                "id": p["id"],
                "name": p["name"],
                "category": p.get("category", ""),
                "subcategory": t.get("subcategory", ""),
                "opening_hours": t.get("opening_hours", ""),
            }
        )
    sys_prompt = (
        "Perkaya metadata tempat di Jabodetabek menjadi JSON array. "
        "Untuk setiap item, kembalikan object: "
        '{"id": "...", "vibe_tags": [...maks 4 dari ramah-laptop,indoor,outdoor,keluarga,cocok-malam,edukasi,kuliner,belanja], '
        '"est_visit_min": integer 30..240, "short_desc_id": "1 kalimat ringkas Bahasa Indonesia maks 120 karakter"}. '
        "Jangan mengarang fakta spesifik seperti harga tiket atau menu."
    )
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    body = {
        "systemInstruction": {"parts": [{"text": sys_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": json.dumps(compact, ensure_ascii=False)}]}],
        "generationConfig": {
            "temperature": 0.2,
            "maxOutputTokens": 2048,
            "responseMimeType": "application/json",
        },
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
    )
    out: dict[str, dict[str, Any]] = {}
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        text = "".join(p.get("text", "") for p in data["candidates"][0]["content"]["parts"]).strip()
        if text.startswith("```"):
            text = text.strip("`")
            if text.lower().startswith("json"):
                text = text[4:]
        items = json.loads(text.strip())
        if isinstance(items, list):
            for it in items:
                pid = str(it.get("id", ""))
                if not pid:
                    continue
                vibe = [t for t in it.get("vibe_tags", []) if t in VALID_TAGS][:4]
                est = int(it.get("est_visit_min", 60))
                est = max(30, min(240, est))
                desc = str(it.get("short_desc_id", "")).strip()[:140]
                if vibe and desc:
                    out[pid] = {
                        "vibe_tags": vibe,
                        "est_visit_min": est,
                        "short_desc_id": desc,
                        "enrichment_source": "gemini",
                    }
    except Exception as exc:
        print(f"WARN: Gemini batch failed ({exc}); using rule fallback.", file=sys.stderr)
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description="Enrich GoTransit POIs offline")
    parser.add_argument("--input", default="data/build/pois.json")
    parser.add_argument("--output", default="data/build/pois_enriched.json")
    parser.add_argument("--offline", action="store_true", help="Use rule-based enrichment only")
    parser.add_argument("--dry-run", action="store_true", help="Do not write output file")
    parser.add_argument("--limit", type=int, default=0, help="Process only first N POIs (0=all)")
    parser.add_argument("--batch-size", type=int, default=25)
    parser.add_argument("--resume", action="store_true", help="Skip POIs already present in output")
    args = parser.parse_args()

    in_path = Path(args.input)
    out_path = Path(args.output)
    pois: list[dict[str, Any]] = json.loads(in_path.read_text(encoding="utf-8"))
    if args.limit > 0:
        pois = pois[: args.limit]

    existing: dict[str, dict[str, Any]] = {}
    if args.resume and out_path.is_file():
        for row in json.loads(out_path.read_text(encoding="utf-8")):
            if "id" in row:
                existing[row["id"]] = row

    api_key = "" if args.offline else os.environ.get("GEMINI_API_KEY", "").strip()
    model = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"

    pending = [p for p in pois if p["id"] not in existing]
    results = dict(existing)

    ai_count = 0
    rule_count = 0
    bs = max(1, min(50, args.batch_size))
    for i in range(0, len(pending), bs):
        chunk = pending[i : i + bs]
        ai_map = gemini_enrich_batch(chunk, api_key, model) if api_key else {}
        for p in chunk:
            pid = p["id"]
            if pid in ai_map:
                extra = ai_map[pid]
                ai_count += 1
            else:
                extra = rule_enrich_poi(p)
                rule_count += 1
            merged = dict(p)
            merged.update(extra)
            results[pid] = merged

    ordered = [results[p["id"]] for p in pois if p["id"] in results]
    print(f"Processed {len(ordered)} POIs (gemini={ai_count}, rule={rule_count}, resumed={len(existing)})")

    if args.dry_run:
        if ordered:
            print("Sample:", json.dumps(ordered[0], ensure_ascii=False))
        return 0

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(ordered, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Saved enriched POIs to {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
