"use client";

import React from "react";
import {
  formatEstimatedBadgeLabel,
  formatRange,
  formatRupiah,
  formatRupiahRange,
} from "@/lib/format";
import { TransitRibbon } from "./RouteCard";
import type { ItineraryStep, RecommendationItem } from "@/lib/types";

interface RecommendationsPanelProps {
  mode: "recommendations" | "itinerary";
  hasOrigin: boolean;
  loading: boolean;
  categories: { id: string; label: string }[];
  selectedCategory: string;
  onSelectCategory: (c: string) => void;
  tierFilter: string;
  onTierFilterChange: (t: string) => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  hideClosed: boolean;
  onHideClosedChange: (b: boolean) => void;
  recommendations: RecommendationItem[];
  selectedPoiId: string | null;
  onSelectPoi: (item: RecommendationItem) => void;
  onSetPoiAsDest: (item: RecommendationItem) => void;
  onUseDefaultOrigin: () => void;
  itineraryCount: number;
  onItineraryCountChange: (n: number) => void;
  itinerary: ItineraryStep[];
  onRefreshItinerary: () => void;
  onSelectItineraryStep: (step: ItineraryStep) => void;
}

export function RecommendationsPanel({
  mode,
  hasOrigin,
  loading,
  categories,
  selectedCategory,
  onSelectCategory,
  tierFilter,
  onTierFilterChange,
  searchQuery,
  onSearchQueryChange,
  hideClosed,
  onHideClosedChange,
  recommendations,
  selectedPoiId,
  onSelectPoi,
  onSetPoiAsDest,
  onUseDefaultOrigin,
  itineraryCount,
  onItineraryCountChange,
  itinerary,
  onRefreshItinerary,
  onSelectItineraryStep,
}: RecommendationsPanelProps) {
  if (mode === "itinerary") {
    return (
      <div className="space-y-2.5">
        <div className="hud-surface rounded-lg px-3 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <label htmlFor="itinerary-count" className="text-xs font-bold text-hud-ink">
              Jumlah tempat:
            </label>
            <select
              id="itinerary-count"
              value={itineraryCount}
              onChange={(e) => onItineraryCountChange(Number(e.target.value) || 4)}
              className="rounded border border-hud-border bg-hud-inset px-2 py-1 text-xs font-bold text-hud-ink"
            >
              <option value={3}>3 tempat</option>
              <option value={4}>4 tempat</option>
              <option value={5}>5 tempat</option>
            </select>
          </div>
          <button
            type="button"
            onClick={onRefreshItinerary}
            className="hud-chamfer px-3 py-1 bg-hud-cyan hover:bg-hud-cyan-deep text-white text-xs font-bold cursor-pointer"
          >
            Susun Rute Tercepat
          </button>
        </div>

        <p className="px-1 text-xs text-hud-ink/80 bg-white/85 rounded py-1.5 px-2.5 border border-hud-border leading-relaxed">
          Diurutkan menurut waktu tempuh transit terpendek antar-tempat dari{" "}
          <strong>Titik Asal (A)</strong>, bukan jarak garis lurus.
        </p>

        {!hasOrigin ? (
          <div className="hud-surface rounded-lg p-4 text-[0.8125rem] text-hud-muted">
            Tentukan <strong>Titik Asal (A)</strong> terlebih dahulu untuk menyusun itinerary 3–5
            tempat.
            <div className="mt-2.5">
              <button
                type="button"
                onClick={onUseDefaultOrigin}
                className="hud-chamfer px-3 py-1.5 bg-hud-navy text-white text-xs font-bold hover:bg-hud-cyan cursor-pointer"
              >
                Mulai dari Bundaran HI
              </button>
            </div>
          </div>
        ) : loading ? (
          <div className="space-y-2.5">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-28 rounded-lg bg-white/80 border border-hud-border animate-pulse" />
            ))}
          </div>
        ) : itinerary.length === 0 ? (
          <div className="hud-surface rounded-lg p-4 text-[0.8125rem] text-hud-muted">
            Tidak ada cukup tempat terbuka untuk menyusun itinerary dengan filter saat ini.
          </div>
        ) : (
          <div className="space-y-2.5">
            {itinerary.map((st) => (
              <article
                key={st.step}
                onClick={() => onSelectItineraryStep(st)}
                className="rounded-lg bg-white/95 border border-hud-border hover:border-hud-cyan p-3 cursor-pointer transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-display text-[0.9375rem] font-bold text-hud-ink flex items-center gap-2">
                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-sm bg-hud-navy text-hud-cyan-bright text-xs font-bold shrink-0 tabular-nums">
                      {st.step}
                    </span>
                    <span>{st.item.poi.name}</span>
                  </h3>
                  <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                    {st.leg_fare.jaklingko_applied && (
                      <s className="text-xs text-hud-muted">
                        {formatRupiah(st.leg_fare.regular_transit_total)}
                      </s>
                    )}
                    <span className="text-xs font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-950 border border-emerald-300">
                      {formatRupiah(st.leg_fare.transit_total)}
                    </span>
                    <span className="hud-chamfer text-xs font-display font-bold px-2.5 py-0.5 bg-hud-navy text-hud-cyan-bright">
                      {formatRange(st.leg_total_low, st.leg_total_high)}
                    </span>
                  </div>
                </div>

                <TransitRibbon
                  route={st.leg_route}
                  firstMile={st.step === 1 ? st.item.entry_access : null}
                  lastMile={{
                    stop: {
                      id: st.leg_access.stop_id,
                      name: st.leg_access.stop_name,
                      mode: "tj",
                      lat: st.leg_access.stop_lat,
                      lon: st.leg_access.stop_lon,
                    },
                    stop_id: st.leg_access.stop_id,
                    walk_m: st.leg_access.walk_m,
                    walk_min: st.leg_access.walk_min,
                    ojol_min: Math.max(5, Math.round(st.leg_access.walk_m / 300)),
                    access_min: st.leg_access.walk_min,
                    tier: st.leg_access.tier,
                    mode: st.leg_access.tier === 3 ? "ojol" : "walk",
                    converted_from_walk: false,
                  }}
                />

                <div className="flex items-center gap-1 flex-wrap mt-1">
                  <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-hud-inset border border-hud-border text-hud-muted">
                    {st.item.category_label}
                  </span>
                  <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-hud-inset border border-hud-border text-hud-ink">
                    Tier {st.leg_access.tier}
                  </span>
                  {st.leg_fare.jaklingko_applied && (
                    <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-hud-cyan-tint text-hud-cyan-deep border border-sky-300">
                      Tarif Integrasi
                    </span>
                  )}
                  {st.leg_route.has_estimated && (
                    <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-sky-50 text-sky-900 border border-dashed border-sky-500">
                      {formatEstimatedBadgeLabel(st.leg_route.legs)}
                    </span>
                  )}
                </div>

                <p className="mt-1.5 text-[0.8125rem] text-hud-muted leading-relaxed">
                  <strong className="text-hud-ink">
                    {st.step === 1 ? "Dari titik asal:" : `Dari tempat #${st.step - 1}:`}
                  </strong>{" "}
                  {st.leg_description}
                </p>
              </article>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Recommendations tab
  return (
    <div className="space-y-2.5">
      <div className="hud-surface rounded-lg p-2.5 space-y-2">
        <div className="flex items-center gap-1 flex-wrap" aria-label="Filter kategori tempat">
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => onSelectCategory(cat.id)}
              className={`px-2.5 py-1 rounded text-xs font-bold border transition-colors cursor-pointer ${
                selectedCategory === cat.id
                  ? "bg-hud-cyan text-white border-hud-cyan"
                  : "bg-hud-inset text-hud-ink border-hud-border hover:bg-hud-cyan-tint"
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <select
            value={tierFilter}
            onChange={(e) => onTierFilterChange(e.target.value)}
            aria-label="Filter jarak jalan kaki dari stasiun"
            className="rounded border border-hud-border bg-white px-2 py-1 text-xs font-semibold text-hud-ink"
          >
            <option value="all">Semua Akses (Tier 1–3)</option>
            <option value="1">Tier 1 (≤ 10 mnt jalan)</option>
            <option value="1-2">Tier 1–2 (≤ 20 mnt)</option>
          </select>
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="Filter nama tempat..."
            aria-label="Filter nama tempat"
            className="rounded border border-hud-border bg-white px-2 py-1 text-xs text-hud-ink placeholder:text-slate-500"
          />
        </div>

        <label className="flex items-center gap-2 text-xs font-medium text-hud-muted cursor-pointer select-none">
          <input
            type="checkbox"
            checked={hideClosed}
            onChange={(e) => onHideClosedChange(e.target.checked)}
            className="accent-sky-600"
          />
          <span>Sembunyikan tempat tutup &amp; cek ketersediaan transit pulang</span>
        </label>
      </div>

      {!hasOrigin ? (
        <div className="hud-surface rounded-lg p-4 text-[0.8125rem] text-hud-muted">
          Tentukan <strong>Titik Asal (A)</strong> (ketik nama jalan atau klik{" "}
          <strong>Pin A</strong> di peta) untuk melihat rekomendasi tempat DKI Jakarta.
          <div className="mt-2.5">
            <button
              type="button"
              onClick={onUseDefaultOrigin}
              className="hud-chamfer px-3 py-1.5 bg-hud-navy text-white text-xs font-bold hover:bg-hud-cyan cursor-pointer"
            >
              Mulai dari Bundaran HI
            </button>
          </div>
        </div>
      ) : loading ? (
        <div className="space-y-2.5">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-32 rounded-lg bg-white/80 border border-hud-border animate-pulse" />
          ))}
        </div>
      ) : recommendations.length === 0 ? (
        <div className="hud-surface rounded-lg p-4 text-[0.8125rem] text-hud-muted">
          Tidak ada tempat yang cocok dengan filter saat ini. Coba ubah kategori, tier akses, atau
          jam berangkat.
        </div>
      ) : (
        <div className="space-y-2.5">
          {recommendations.map((cand) => {
            const isSel = cand.poi.id === selectedPoiId;
            const fareDisplay =
              cand.fare.total_high === 0
                ? "Jalan kaki (Rp0)"
                : formatRupiahRange(cand.fare.total_low, cand.fare.total_high);
            const tierLabel =
              cand.access.tier === 1
                ? `Tier 1 · Jalan ${cand.access.walk_min} mnt`
                : cand.access.tier === 2
                ? `Tier 2 · Jalan ${cand.access.walk_min} mnt`
                : "Tier 3 · Butuh ojol";

            return (
              <article
                key={cand.poi.id}
                onClick={() => onSelectPoi(cand)}
                className={`rounded-lg bg-white/95 p-3 transition-all cursor-pointer border ${
                  isSel
                    ? "border-hud-cyan ring-2 ring-hud-cyan/25 shadow-md"
                    : "border-hud-border hover:border-slate-400"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-display text-[0.9375rem] font-bold text-hud-ink leading-snug">
                    {cand.poi.name}
                  </h3>
                  <span className="hud-chamfer text-xs font-display font-bold px-2.5 py-0.5 bg-hud-navy text-hud-cyan-bright shrink-0 tabular-nums">
                    Skor {cand.score}
                  </span>
                </div>

                <TransitRibbon
                  route={cand.route}
                  firstMile={cand.entry_access}
                  lastMile={{
                    stop: {
                      id: cand.access.stop_id,
                      name: cand.access.stop_name,
                      mode: "tj",
                      lat: cand.access.stop_lat,
                      lon: cand.access.stop_lon,
                    },
                    stop_id: cand.access.stop_id,
                    walk_m: cand.access.walk_m,
                    walk_min: cand.access.walk_min,
                    ojol_min: Math.max(5, Math.round(cand.access.walk_m / 300)),
                    access_min: cand.last_mile_min,
                    tier: cand.access.tier,
                    mode: cand.access.tier === 3 ? "ojol" : "walk",
                    converted_from_walk: false,
                  }}
                />

                <div className="flex items-center gap-1.5 flex-wrap tabular-nums">
                  {cand.fare.jaklingko_applied && (
                    <s className="text-xs text-hud-muted">
                      {formatRupiahRange(cand.fare.regular_total_low, cand.fare.regular_total_high)}
                    </s>
                  )}
                  <span className="text-xs font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-950 border border-emerald-300">
                    {fareDisplay}
                  </span>
                  <span className="text-xs font-bold px-2 py-0.5 rounded bg-hud-inset border border-hud-border text-hud-ink">
                    {formatRange(cand.total_low, cand.total_high)}
                  </span>
                  <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-hud-inset border border-hud-border text-hud-muted">
                    {cand.route.transfers}x pindah
                  </span>
                  <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-hud-inset border border-hud-border text-hud-muted">
                    {cand.category_label}
                  </span>
                </div>

                <div className="flex items-center gap-1 flex-wrap mt-1.5">
                  <span
                    className={`text-xs font-bold px-1.5 py-0.5 rounded border ${
                      cand.access.tier === 1
                        ? "bg-emerald-50 text-emerald-900 border-emerald-200"
                        : cand.access.tier === 2
                        ? "bg-amber-50 text-amber-900 border-amber-200"
                        : "bg-rose-50 text-rose-900 border-rose-200"
                    }`}
                  >
                    {tierLabel}
                  </span>
                  {cand.fare.jaklingko_applied && (
                    <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-hud-cyan-tint text-hud-cyan-deep border border-sky-300">
                      Tarif Integrasi
                    </span>
                  )}
                  {cand.route.has_estimated && (
                    <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-sky-50 text-sky-900 border border-dashed border-sky-500">
                      {formatEstimatedBadgeLabel(cand.route.legs)}
                    </span>
                  )}
                  {cand.open_status === "open" && (
                    <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-900 border border-emerald-200">
                      Buka saat tiba
                    </span>
                  )}
                  {cand.open_status === "closed" && (
                    <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-rose-50 text-rose-900 border border-rose-200">
                      Tutup saat tiba
                    </span>
                  )}
                  {!cand.return_check.ok && (
                    <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-rose-50 text-rose-900 border border-rose-200">
                      Pulang {cand.return_check.return_time_str}:{" "}
                      {cand.return_check.closed_lines[0]}
                    </span>
                  )}
                </div>

                <p className="mt-1.5 text-[0.8125rem] text-hud-muted leading-relaxed">
                  <strong className="text-hud-ink">Cara ke sana:</strong> {cand.route_text}
                </p>

                <div className="mt-2 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSetPoiAsDest(cand);
                    }}
                    className="text-xs font-bold text-hud-cyan hover:text-hud-cyan-deep hover:underline cursor-pointer"
                  >
                    Jadikan Tujuan (B) →
                  </button>
                  {cand.tags.opening_hours && (
                    <span className="text-xs text-hud-muted truncate max-w-[180px]">
                      Jam: {cand.tags.opening_hours}
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
