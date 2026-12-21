"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Loader2, Sparkles } from "lucide-react";
import { fetchAiPlan } from "@/lib/api";
import { formatRange, formatRupiah, formatRupiahRange, getJakartaNow } from "@/lib/format";
import type { AiPlanResponse, GeoPoint } from "@/lib/types";

const EXAMPLE_PROMPTS = [
  "Dari Pamulang ke Grand Indonesia jam 9 pagi",
  "Dari Blok M cari kafe dekat MRT budget 20 ribu",
  "Dari Bekasi ke SCBD pulang sebelum jam 8",
];

function buildMapDeepLink(orig: GeoPoint, dest: GeoPoint): string {
  const params = new URLSearchParams({
    fromLanding: "1",
    origLabel: orig.label,
    origLat: String(orig.lat),
    origLon: String(orig.lon),
    destLabel: dest.label,
    destLat: String(dest.lat),
    destLon: String(dest.lon),
  });
  if (orig.stop_id) params.set("origStopId", orig.stop_id);
  if (dest.stop_id) params.set("destStopId", dest.stop_id);
  return `/peta?${params.toString()}`;
}

export function AiTripPlanner() {
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AiPlanResponse | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const runPlan = async (textOverride?: string) => {
    const q = (textOverride ?? prompt).trim();
    if (q.length < 4) {
      setError("Tulis rencana perjalanan singkat terlebih dahulu.");
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const now = getJakartaNow();
      const resp = await fetchAiPlan(
        {
          prompt: q,
          depart_time: now.time,
          day_type: now.dayType,
        },
        controller.signal
      );
      if (controller.signal.aborted) return;
      setResult(resp);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Gagal memproses permintaan.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  return (
    <div className="space-y-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          runPlan();
        }}
        className="space-y-2.5"
      >
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            maxLength={240}
            placeholder="Contoh: Dari Pamulang ke Grand Indonesia jam 9 pagi..."
            aria-label="Rencana perjalanan bahasa natural"
            className="flex-1 min-w-0 rounded-xl border border-[#cbd9e8] bg-[#f8fbff] px-3.5 py-2.5 text-sm text-[#111c33] placeholder:text-[#64748b] focus:outline-none focus:border-[#0369a1] focus:ring-2 focus:ring-[#0369a1]/20"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0369a1] hover:bg-[#075985] disabled:opacity-60 text-white text-sm font-bold transition-colors cursor-pointer shrink-0"
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{loading ? "Menyusun..." : "Susun Rute"}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-xs font-semibold text-[#42546e] mr-0.5">Coba:</span>
          {EXAMPLE_PROMPTS.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => {
                setPrompt(chip);
                runPlan(chip);
              }}
              className="px-2.5 py-1 rounded-full bg-[#f1f6fb] border border-[#d8e5f2] text-xs font-medium text-[#1e324a] hover:bg-[#e3f1fc] hover:text-[#0369a1] hover:border-[#7cc4ec] transition-colors cursor-pointer text-left"
            >
              {chip}
            </button>
          ))}
        </div>
      </form>

      {error && (
        <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800">
          {error}
        </div>
      )}

      {result && (
        <div className="rounded-xl bg-[#f4f9fe] border border-[#d5e3f0] p-3.5 space-y-2.5">
          {/* Parsed Intent Badges */}
          <div className="flex items-center gap-1.5 flex-wrap text-xs">
            {result.parsed.origin_query && (
              <span className="px-2 py-0.5 rounded-full bg-white border border-[#cbd9e8] font-semibold text-[#111c33]">
                Asal: {result.parsed.origin_query}
              </span>
            )}
            {result.parsed.dest_query && (
              <span className="px-2 py-0.5 rounded-full bg-white border border-[#cbd9e8] font-semibold text-[#111c33]">
                Tujuan: {result.parsed.dest_query}
              </span>
            )}
            {result.parsed.category && (
              <span className="px-2 py-0.5 rounded-full bg-white border border-[#cbd9e8] font-semibold text-[#0369a1]">
                Kategori: {result.parsed.category.replace("_", " ")}
              </span>
            )}
            {result.parsed.depart_time && (
              <span className="px-2 py-0.5 rounded-full bg-white border border-[#cbd9e8] font-semibold text-[#42546e] tabular-nums">
                Jam {result.parsed.depart_time}
              </span>
            )}
            {result.parsed.budget_idr && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 font-semibold text-emerald-800 tabular-nums">
                Budget ≤ {formatRupiah(result.parsed.budget_idr)}
              </span>
            )}
            {result.parsed.return_before && (
              <span className="px-2 py-0.5 rounded-full bg-white border border-[#cbd9e8] font-semibold text-[#42546e] tabular-nums">
                Pulang ≤ {result.parsed.return_before}
              </span>
            )}
          </div>

          {result.summary && (
            <p className="text-xs sm:text-[0.8125rem] text-[#1e324a] leading-relaxed">
              {result.summary}
            </p>
          )}

          {result.mode === "needs_location" && (
            <p className="text-xs text-[#42546e] leading-relaxed">{result.message}</p>
          )}

          {result.mode === "route" && result.origin && result.dest && result.routes.length > 0 && (
            <div className="space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {result.routes.slice(0, 2).map((opt, idx) => (
                  <div
                    key={opt.signature + idx}
                    className="rounded-lg bg-white border border-[#dce6f2] px-3 py-2 flex items-center justify-between gap-2 text-xs tabular-nums"
                  >
                    <div className="min-w-0">
                      <span className="font-bold text-[#111c33] block truncate">
                        Opsi {idx + 1} · {formatRange(opt.total_low, opt.total_high)}
                      </span>
                      <span className="text-[#42546e]">
                        {opt.transit_route.transfers === 0
                          ? "Tanpa pindah"
                          : `${opt.transit_route.transfers}x pindah`}
                        {opt.tags[0] ? ` · ${opt.tags[0]}` : ""}
                      </span>
                    </div>
                    <span className="font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded shrink-0">
                      {formatRupiahRange(opt.fare.total_low, opt.fare.total_high)}
                    </span>
                  </div>
                ))}
              </div>
              <Link
                href={buildMapDeepLink(result.origin, result.dest)}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0369a1] hover:underline"
              >
                <span>Buka rincian rute di peta</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
          )}

          {result.mode === "explore" && result.origin && result.recommendations.length > 0 && (
            <div className="space-y-1.5">
              {result.recommendations.slice(0, 3).map((rec) => {
                const destPt: GeoPoint = {
                  label: rec.poi.name,
                  lat: rec.poi.lat,
                  lon: rec.poi.lon,
                  stop_id: null,
                };
                return (
                  <Link
                    key={rec.poi.id}
                    href={buildMapDeepLink(result.origin!, destPt)}
                    className="rounded-lg bg-white border border-[#dce6f2] hover:border-[#0369a1] px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors"
                  >
                    <div className="min-w-0">
                      <span className="font-bold text-[#111c33] block truncate">
                        {rec.poi.name}
                      </span>
                      <span className="text-[#42546e] tabular-nums">
                        {rec.category_label} · {formatRange(rec.total_low, rec.total_high)} ·{" "}
                        {formatRupiahRange(rec.fare.total_low, rec.fare.total_high)}
                      </span>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-[#0369a1] shrink-0" aria-hidden="true" />
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
