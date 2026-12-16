"use client";

import React, { useMemo } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bike,
  CheckCircle2,
  Clock,
  Footprints,
  Info,
  X,
} from "lucide-react";
import {
  formatDistance,
  formatModeLabel,
  formatRange,
  formatRupiah,
  formatRupiahRange,
} from "@/lib/format";
import type { RouteLeg, RouteOption, StreetSegmentResult } from "@/lib/types";
import { RideLineBadges } from "./RouteCard";

interface RouteDetailSheetProps {
  routes: RouteOption[];
  selectedIdx: number;
  originLabel: string;
  destLabel: string;
  streetBySlot: Record<string, StreetSegmentResult | null>;
  onSelectOption: (idx: number) => void;
  onClose: () => void;
}

interface TimeSegment {
  label: string;
  min: number;
  color: string;
}

const MODE_DOT_COLOR: Record<string, string> = {
  krl: "#D62126",
  mrt: "#E30613",
  lrt_jakarta: "#C2185B",
  lrt_jabodebek: "#0072BC",
  tj: "#2F489C",
  tj_non_brt: "#4CAC67",
  mikrotrans: "#00609C",
  ojol: "#16a34a",
};

function shortSegmentLabel(leg: RouteLeg): string {
  const mode = leg.mode || "";
  if (mode === "krl") return "KRL";
  if (mode === "mrt") return "MRT";
  if (mode === "lrt_jakarta") return "LRT JKT";
  if (mode === "lrt_jabodebek") return "LRT JB";
  if (mode === "mikrotrans") {
    return String(leg.line_id || "JAK").replace(/^TJ_/, "");
  }
  const code = String(leg.line_id || "").replace(/^TJ_/, "").replace(/_FULL$/, "");
  return code ? `TJ ${code}` : "TJ";
}

function DashedRail({ color }: { color: string }) {
  return (
    <div className="relative flex-1 w-1 min-h-[22px]" aria-hidden="true">
      <svg className="absolute inset-0 w-full h-full" preserveAspectRatio="none">
        <line
          x1="2"
          y1="0"
          x2="2"
          y2="100%"
          stroke={color}
          strokeWidth="2.5"
          strokeDasharray="4 4"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}

function PlaceNodeRow({
  code,
  badgeClass,
  label,
  trailing,
}: {
  code: "A" | "B";
  badgeClass: string;
  label: string;
  trailing?: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[52px_22px_1fr] gap-x-2.5 items-center">
      <div />
      <div className="flex justify-center">
        <span
          className={`w-5 h-5 rounded-full text-xs font-extrabold flex items-center justify-center shrink-0 ${badgeClass}`}
        >
          {code}
        </span>
      </div>
      <div className="flex items-center justify-between gap-2 min-w-0 py-0.5">
        <span className="text-sm font-bold text-hud-navy truncate">{label}</span>
        {trailing}
      </div>
    </div>
  );
}

function AccessConnectorRow({
  mins,
  isOjol,
  bridgeLabel = null,
  isDirectWalk = false,
  title,
  distanceLabel,
  roadNames,
}: {
  mins: number;
  isOjol: boolean;
  bridgeLabel?: string | null;
  isDirectWalk?: boolean;
  title: string;
  distanceLabel: string;
  roadNames: string[];
}) {
  const railColor = isOjol
    ? "#16a34a"
    : bridgeLabel || isDirectWalk
    ? "#0284c7"
    : "#d97706";
  const pillStyle = isOjol
    ? "bg-green-50 border-dashed border-green-600 text-green-900"
    : bridgeLabel
    ? "bg-sky-50 border-sky-300 text-hud-cyan-deep"
    : "bg-hud-inset border-hud-border text-hud-ink";

  return (
    <div className="grid grid-cols-[52px_22px_1fr] gap-x-2.5 items-stretch">
      <div className="text-right text-xs font-bold text-hud-muted tabular-nums self-center">
        {mins} mnt
      </div>
      <div className="flex flex-col items-center">
        <DashedRail color={railColor} />
      </div>
      <div className="py-1 flex flex-wrap items-center gap-1.5 min-w-0">
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold tabular-nums ${pillStyle}`}
        >
          {isOjol ? (
            <Bike className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <Footprints className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>{title}</span>
          <span className="opacity-80">· {distanceLabel}</span>
        </span>
        {bridgeLabel && (
          <span className="px-2 py-0.5 rounded-full bg-hud-cyan-tint border border-sky-300 text-xs font-bold text-hud-cyan-deep">
            {bridgeLabel}
          </span>
        )}
        {roadNames.slice(0, 2).map((road, idx) => (
          <span
            key={`${road}-${idx}`}
            className="px-2 py-0.5 rounded bg-slate-100 text-xs text-hud-muted truncate max-w-[190px]"
          >
            {road}
          </span>
        ))}
      </div>
    </div>
  );
}

export function RouteDetailSheet({
  routes,
  selectedIdx,
  originLabel,
  destLabel,
  streetBySlot,
  onSelectOption,
  onClose,
}: RouteDetailSheetProps) {
  const option = routes[selectedIdx] ?? routes[0];
  const { fare, return_check: retCheck } = option;

  const timeSegments = useMemo<TimeSegment[]>(() => {
    if (option.direct_walk_only) {
      const seg = streetBySlot["direct-walk"];
      const min = Math.max(
        1,
        Math.round(seg ? seg.duration_min : option.direct_walk_min ?? option.total_mid)
      );
      return [{ label: "Jalan kaki", min, color: "#0284c7" }];
    }

    if (option.direct_ojol_only) {
      const seg = streetBySlot["direct-ojol"];
      const min = Math.max(1, Math.round(seg ? seg.duration_min : option.total_mid));
      return [{ label: "Ojol", min, color: "#16a34a" }];
    }

    const segments: TimeSegment[] = [];
    if (option.first_mile && option.first_mile.mode !== "none") {
      const seg = streetBySlot["first-mile"];
      const isOjol = option.first_mile.mode === "ojol";
      const min = Math.max(
        1,
        Math.round(
          seg
            ? seg.duration_min
            : isOjol
            ? option.first_mile.ojol_min
            : option.first_mile.walk_min
        )
      );
      segments.push({
        label: isOjol ? "Ojol awal" : "Jalan awal",
        min,
        color: isOjol ? "#16a34a" : "#d97706",
      });
    }

    let waitAvgTotal = 0;
    for (const leg of option.transit_route.legs) {
      if (leg.kind === "transfer") {
        segments.push({
          label: "Pindah",
          min: Math.max(1, Math.round(leg.walk_min)),
          color: "#f59e0b",
        });
      } else {
        waitAvgTotal += (leg.wait_low + leg.wait_high) / 2;
        segments.push({
          label: shortSegmentLabel(leg),
          min: Math.max(1, Math.round(leg.ride_min)),
          color: leg.color || "#0284c7",
        });
      }
    }

    if (Math.round(waitAvgTotal) > 0) {
      segments.push({
        label: "Tunggu",
        min: Math.max(1, Math.round(waitAvgTotal)),
        color: "#94a3b8",
      });
    }

    if (option.last_mile && option.last_mile.mode !== "none") {
      const seg = streetBySlot["last-mile"];
      const isOjol = option.last_mile.mode === "ojol";
      const min = Math.max(
        1,
        Math.round(
          seg
            ? seg.duration_min
            : isOjol
            ? option.last_mile.ojol_min
            : option.last_mile.walk_min
        )
      );
      segments.push({
        label: isOjol ? "Ojol akhir" : "Jalan akhir",
        min,
        color: isOjol ? "#16a34a" : "#d97706",
      });
    }

    return segments;
  }, [option, streetBySlot]);

  const fareText = formatRupiahRange(fare.total_low, fare.total_high);
  const transferText =
    option.direct_walk_only || option.direct_ojol_only
      ? "Langsung"
      : `${option.transit_route.transfers}x pindah`;

  return (
    <section
      aria-label="Visualisasi detail rute perjalanan"
      className="fixed inset-x-0 bottom-0 h-[56dvh] rounded-t-2xl border-t border-slate-200 md:inset-y-0 md:left-0 md:right-auto md:w-1/2 md:min-w-[440px] md:max-w-[680px] md:rounded-none md:h-dvh md:border-t-0 md:border-r bg-white/98 backdrop-blur-md shadow-2xl z-30 flex flex-col"
    >
      {/* Mobile Bottom Sheet Pill Handle */}
      <div className="w-10 h-1 rounded-full bg-slate-300 mx-auto mt-2 mb-0.5 md:hidden shrink-0" />

      {/* Sticky Header */}
      <div className="px-4 py-3 border-b border-slate-200 shrink-0 space-y-2.5 bg-white md:rounded-none rounded-t-2xl">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep cursor-pointer transition-colors shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Daftar rute</span>
          </button>

          <div className="flex items-center gap-1 overflow-x-auto slim-scroll">
            {routes.map((opt, idx) => (
              <button
                key={opt.signature + idx}
                type="button"
                onClick={() => onSelectOption(idx)}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer tabular-nums shrink-0 ${
                  idx === selectedIdx
                    ? "bg-hud-navy text-white border-hud-navy"
                    : "bg-hud-inset text-hud-muted border-hud-border hover:text-hud-ink"
                }`}
              >
                Opsi {idx + 1}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail rute"
            className="p-1.5 rounded-lg bg-hud-inset border border-hud-border text-hud-muted hover:text-hud-ink hover:border-slate-400 cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Compact A -> B Strip */}
        <div className="flex items-center gap-2 text-xs font-semibold text-hud-ink min-w-0 bg-hud-inset border border-hud-border rounded-xl px-2.5 py-1.5">
          <span className="w-4 h-4 rounded-full bg-hud-cyan text-white text-xs font-bold flex items-center justify-center shrink-0">
            A
          </span>
          <span className="truncate">{originLabel}</span>
          <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
          <span className="w-4 h-4 rounded-full bg-rose-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
            B
          </span>
          <span className="truncate">{destLabel}</span>
        </div>
      </div>

      {/* Scrollable Visual Body */}
      <div className="flex-1 min-h-0 overflow-y-auto slim-scroll p-4 space-y-4">
        {/* 1. Visual KPI Tiles */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl bg-emerald-50/80 border border-emerald-200 px-3 py-2.5 space-y-0.5">
            <div className="text-xs font-semibold text-emerald-900">Tarif</div>
            <div className="font-display text-base sm:text-lg font-bold text-hud-navy tabular-nums leading-tight">
              {fareText}
            </div>
          </div>

          <div className="rounded-xl bg-hud-inset border border-hud-border px-3 py-2.5 space-y-0.5">
            <div className="text-xs font-semibold text-hud-muted">Estimasi</div>
            <div className="font-display text-base sm:text-lg font-bold text-hud-navy tabular-nums leading-tight">
              {formatRange(option.total_low, option.total_high)}
            </div>
            <div className="text-xs text-hud-muted tabular-nums">
              {option.has_estimated ? "Jadwal estimasi" : "Jadwal aktif"}
            </div>
          </div>

          <div className="rounded-xl bg-hud-inset border border-hud-border px-3 py-2.5 space-y-1">
            <div className="text-xs font-semibold text-hud-muted">Transit</div>
            <div className="font-display text-base sm:text-lg font-bold text-hud-navy tabular-nums leading-tight">
              {transferText}
            </div>
            <span
              className={`inline-flex items-center px-1.5 py-0.5 rounded text-xs font-bold border ${
                retCheck.ok
                  ? "bg-emerald-50 text-emerald-900 border-emerald-200"
                  : "bg-rose-50 text-rose-900 border-rose-200"
              }`}
            >
              {retCheck.ok ? "Pulang OK" : "Pulang tutup"}
            </span>
          </div>
        </div>

        <div className="rounded-xl bg-amber-50/80 border border-dashed border-amber-400 px-3 py-2 flex items-start gap-2 text-xs text-amber-950 leading-relaxed">
          <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Waktu tempuh di atas hanyalah <strong>estimasi</strong> (bukan waktu pasti), sehingga
            perjalanan bisa lebih cepat atau lebih lambat mengikuti kondisi lalu lintas dan jadwal
            armada.
          </span>
        </div>

        {/* 2. Proportional Stacked Time Bar */}
        {timeSegments.length > 0 && (
          <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-hud-ink">
              <span className="inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-hud-cyan" aria-hidden="true" />
                <span>Proporsi Waktu Perjalanan</span>
              </span>
              <span className="text-hud-muted tabular-nums">
                {formatRange(option.total_low, option.total_high)}
              </span>
            </div>

            <div
              className="h-3 w-full rounded-full overflow-hidden flex gap-0.5 bg-slate-100"
              role="img"
              aria-label="Grafik proporsi waktu per segmen perjalanan"
            >
              {timeSegments.map((seg, idx) => (
                <div
                  key={`${seg.label}-${idx}`}
                  title={`${seg.label}: ${seg.min} mnt`}
                  style={{ flexGrow: seg.min, backgroundColor: seg.color }}
                  className="h-full min-w-[6px]"
                />
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {timeSegments.map((seg, idx) => (
                <span
                  key={`${seg.label}-chip-${idx}`}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-hud-inset border border-hud-border text-xs font-semibold text-hud-ink tabular-nums"
                >
                  <span
                    style={{ backgroundColor: seg.color }}
                    className="w-2 h-2 rounded-full shrink-0"
                    aria-hidden="true"
                  />
                  <span>{seg.label}</span>
                  <strong className="text-hud-navy">{seg.min} mnt</strong>
                </span>
              ))}
            </div>
          </div>
        )}

        {/* 3. Metro-Style Vertical Transit Line Diagram */}
        <div className="rounded-xl bg-white border border-slate-200 p-3.5 space-y-0">
          <div className="text-xs font-bold text-hud-navy mb-2">Diagram Jalur &amp; Stasiun</div>

          {option.direct_walk_only ? (
            <>
              <PlaceNodeRow code="A" badgeClass="bg-hud-cyan text-white" label={originLabel} />
              {(() => {
                const seg = streetBySlot["direct-walk"];
                const mins = Math.round(seg ? seg.duration_min : option.direct_walk_min ?? 1);
                const dist = formatDistance(seg ? seg.distance_m : option.direct_walk_m ?? 0);
                return (
                  <AccessConnectorRow
                    mins={mins}
                    isOjol={false}
                    isDirectWalk
                    title="Jalan kaki langsung"
                    distanceLabel={dist}
                    roadNames={seg?.street_names ?? []}
                  />
                );
              })()}
              <PlaceNodeRow code="B" badgeClass="bg-rose-600 text-white" label={destLabel} />
            </>
          ) : option.direct_ojol_only ? (
            <>
              <PlaceNodeRow code="A" badgeClass="bg-hud-cyan text-white" label={originLabel} />
              {(() => {
                const seg = streetBySlot["direct-ojol"];
                const mins = Math.round(seg ? seg.duration_min : option.total_mid);
                const dist = formatDistance(seg ? seg.distance_m : option.direct_walk_m ?? 0);
                return (
                  <AccessConnectorRow
                    mins={mins}
                    isOjol
                    title="Ojol langsung (estimasi)"
                    distanceLabel={dist}
                    roadNames={seg?.street_names ?? []}
                  />
                );
              })()}
              <PlaceNodeRow code="B" badgeClass="bg-rose-600 text-white" label={destLabel} />
            </>
          ) : (
            <>
              <PlaceNodeRow code="A" badgeClass="bg-hud-cyan text-white" label={originLabel} />

              {option.first_mile &&
                option.first_mile.mode !== "none" &&
                (() => {
                  const fm = option.first_mile!;
                  const seg = streetBySlot["first-mile"];
                  const isOjol = fm.mode === "ojol";
                  const mins = Math.round(
                    seg ? seg.duration_min : isOjol ? fm.ojol_min : fm.walk_min
                  );
                  const dist = seg ? formatDistance(seg.distance_m) : formatDistance(fm.walk_m);
                  return (
                    <AccessConnectorRow
                      mins={mins}
                      isOjol={isOjol}
                      title={isOjol ? "Ojol ke halte (estimasi)" : "Jalan ke halte"}
                      distanceLabel={dist}
                      roadNames={seg?.street_names ?? []}
                    />
                  );
                })()}

              {option.transit_route.legs.map((leg, legIdx) => {
                if (leg.kind === "transfer") {
                  const seg = streetBySlot[`transfer-${legIdx}`];
                  const mins = Math.round(seg ? seg.duration_min : leg.walk_min);
                  const dist = seg ? formatDistance(seg.distance_m) : `~${Math.round(leg.walk_min * 75)} m`;
                  const isSkybridge = seg?.source === "curated_skybridge";
                  const isBrtToBrt =
                    (leg.from_stop_type === "brt" && leg.to_stop_type === "brt") ||
                    Boolean(
                      seg?.street_names.some((n) =>
                        n.toLowerCase().includes("penghubung halte")
                      )
                    );
                  const bridgeLabel = isSkybridge
                    ? isBrtToBrt
                      ? "JPO Transit BRT (tanpa tap ulang)"
                      : "Skybridge Antar-Moda"
                    : null;
                  const roadNames = (seg?.street_names ?? []).filter((n) => {
                    if (!bridgeLabel) return true;
                    const nl = n.trim().toLowerCase();
                    return (
                      nl !== "jpo penghubung halte" &&
                      nl !== "jpo / skybridge integrasi"
                    );
                  });
                  return (
                    <AccessConnectorRow
                      key={`transfer-${legIdx}`}
                      mins={mins}
                      isOjol={false}
                      bridgeLabel={bridgeLabel}
                      title={`Pindah ke ${leg.to_name}`}
                      distanceLabel={dist}
                      roadNames={roadNames}
                    />
                  );
                }

                const legColor = leg.color || "#0284c7";
                const rideMin = Math.max(1, Math.round(leg.ride_min));
                const isEstimated = leg.conf === "estimated";
                return (
                  <React.Fragment key={`ride-${legIdx}`}>
                    {/* Boarding Node */}
                    <div className="grid grid-cols-[52px_22px_1fr] gap-x-2.5 items-center">
                      <div />
                      <div className="flex justify-center">
                        <span
                          style={{ borderColor: legColor }}
                          className="w-3.5 h-3.5 rounded-full bg-white border-[3px] shrink-0"
                          aria-hidden="true"
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2 py-1 min-w-0">
                        <span className="text-sm font-bold text-hud-navy truncate">
                          {leg.from_name}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-hud-inset border border-hud-border text-xs font-semibold text-hud-muted shrink-0">
                          {formatModeLabel(leg.mode)}
                        </span>
                      </div>
                    </div>

                    {/* Solid Rail + Visual Leg Card */}
                    <div className="grid grid-cols-[52px_22px_1fr] gap-x-2.5 items-stretch">
                      <div className="text-right text-xs font-bold text-hud-navy tabular-nums self-center">
                        {rideMin} mnt
                      </div>
                      <div className="flex justify-center">
                        <div
                          style={{ backgroundColor: legColor }}
                          className="w-1.5 flex-1 rounded-full min-h-[32px]"
                        />
                      </div>
                      <div className="py-1 min-w-0">
                        <div className="rounded-xl bg-hud-inset/80 border border-slate-200 px-3 py-2 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <RideLineBadges leg={leg} />
                            {leg.alt_lines.length > 1 && (
                              <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-xs font-semibold text-hud-muted">
                                Bisa salah satu
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
                            <span className="px-2 py-0.5 rounded bg-white border border-slate-200 font-semibold text-hud-ink">
                              {leg.stops_count} segmen
                            </span>
                            {leg.wait_high > 0 && (
                              <span
                                className={`px-2 py-0.5 rounded border font-semibold ${
                                  isEstimated
                                    ? "bg-sky-50 border-dashed border-sky-400 text-sky-900"
                                    : "bg-white border-slate-200 text-hud-muted"
                                }`}
                              >
                                Tunggu {formatRange(leg.wait_low, leg.wait_high)}
                              </span>
                            )}
                            {leg.schedule_note && (
                              <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-300 font-semibold text-amber-950">
                                {leg.schedule_note}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Alighting Node */}
                    <div className="grid grid-cols-[52px_22px_1fr] gap-x-2.5 items-center">
                      <div />
                      <div className="flex justify-center">
                        <span
                          style={{ borderColor: legColor }}
                          className="w-3.5 h-3.5 rounded-full bg-white border-[3px] shrink-0"
                          aria-hidden="true"
                        />
                      </div>
                      <div className="py-1 min-w-0">
                        <span className="text-sm font-bold text-hud-navy truncate block">
                          {leg.to_name}
                        </span>
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}

              {option.last_mile &&
                option.last_mile.mode !== "none" &&
                (() => {
                  const lm = option.last_mile!;
                  const seg = streetBySlot["last-mile"];
                  const isOjol = lm.mode === "ojol";
                  const mins = Math.round(
                    seg ? seg.duration_min : isOjol ? lm.ojol_min : lm.walk_min
                  );
                  const dist = seg ? formatDistance(seg.distance_m) : formatDistance(lm.walk_m);
                  return (
                    <AccessConnectorRow
                      mins={mins}
                      isOjol={isOjol}
                      title={isOjol ? "Ojol ke tujuan (estimasi)" : "Jalan ke tujuan"}
                      distanceLabel={dist}
                      roadNames={seg?.street_names ?? []}
                    />
                  );
                })()}

              <PlaceNodeRow code="B" badgeClass="bg-rose-600 text-white" label={destLabel} />
            </>
          )}
        </div>

        {/* 4. Compact Visual Fare Breakdown Card */}
        <div className="rounded-xl bg-hud-inset border border-hud-border p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs font-bold text-hud-navy">
            <span>Rincian Tarif</span>
            <span className="tabular-nums">{fareText}</span>
          </div>

          <div className="space-y-1.5 text-xs tabular-nums">
            {fare.items.map((it, idx) => {
              const priceStr =
                it.amount_low !== undefined && it.amount_high !== undefined
                  ? formatRupiahRange(it.amount_low, it.amount_high)
                  : (it.amount ?? 0) < 0
                  ? `-${formatRupiah(Math.abs(it.amount ?? 0))}`
                  : formatRupiah(it.amount ?? 0);
              const dotColor = it.is_discount
                ? "#0284c7"
                : MODE_DOT_COLOR[it.mode] || "#475569";
              return (
                <div
                  key={idx}
                  className={`flex items-center justify-between gap-2 ${
                    it.is_discount ? "text-hud-cyan-deep font-bold" : "text-hud-ink"
                  }`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <span
                      style={{ backgroundColor: dotColor }}
                      className="w-2 h-2 rounded-full shrink-0"
                      aria-hidden="true"
                    />
                    <span className="truncate">{it.label}</span>
                  </span>
                  <strong className="shrink-0 tabular-nums">{priceStr}</strong>
                </div>
              );
            })}
          </div>

          {fare.jaklingko_applied ? (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-hud-cyan-tint border border-sky-300 text-xs font-semibold text-hud-cyan-deep w-full">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">
                Tarif Integrasi aktif · hemat {formatRupiah(fare.jaklingko_savings)}
              </span>
            </div>
          ) : fare.jaklingko_eligible ? (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-xs font-semibold text-hud-cyan-deep w-full">
              <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">
                Bisa hemat {formatRupiah(fare.jaklingko_savings)} jika Integrasi aktif
              </span>
            </div>
          ) : fare.jaklingko_blocked_non_brt_tap_out ? (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-dashed border-amber-400 text-xs font-semibold text-amber-950 w-full">
              <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">
                Tarif Integrasi nonaktif (tap-out Non-BRT)
              </span>
            </div>
          ) : fare.jaklingko_expired_180 ? (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-dashed border-amber-400 text-xs font-semibold text-amber-950 w-full">
              <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Tarif Integrasi hangus (&gt; 180 mnt)</span>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
