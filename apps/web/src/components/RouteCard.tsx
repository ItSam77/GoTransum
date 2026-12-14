"use client";

import React from "react";
import { ArrowRight } from "lucide-react";
import {
  formatDistance,
  formatEstimatedBadgeLabel,
  formatModeLabel,
  formatRange,
  formatRupiah,
  formatRupiahRange,
  isLightHexColor,
} from "@/lib/format";
import type {
  AccessMile,
  RouteLeg,
  RouteOption,
  StreetSegmentResult,
  TransitRoute,
} from "@/lib/types";

function shortLineCode(leg: RouteLeg): string {
  const mode = leg.mode || "";
  if (mode === "krl") {
    const map: Record<string, string> = {
      KRL_B: "KRL Bogor",
      KRL_BN: "KRL Nambo",
      KRL_C: "KRL Cikarang",
      KRL_R: "KRL Rangkas",
      KRL_T: "KRL Tangerang",
      KRL_TP: "KRL Priok",
    };
    return (leg.line_id && map[leg.line_id]) || "KRL";
  }
  if (mode === "mrt") return "MRT";
  if (mode === "lrt_jakarta") return "LRT JKT";
  if (mode === "lrt_jabodebek") {
    return leg.line_id === "LRTJB_CB" ? "LRT Cibubur" : "LRT Bekasi";
  }
  if (leg.line_id === "TJ_12_FULL") {
    return "TJ 12 Penuh (est.)";
  }
  const code = String(leg.line_id || "").replace(/^TJ_/, "");
  if (mode === "tj") return `TJ ${code} (est.)`;
  if (mode === "tj_non_brt") {
    return leg.service_type === "transjabodetabek"
      ? `Transjabo ${code} (est.)`
      : `TJ ${code} (est.)`;
  }
  if (mode === "mikrotrans") {
    return `${code} (est.)`;
  }
  return leg.line_id || "";
}

export function TransitRibbon({
  route,
  firstMile,
  lastMile,
  directWalkOnly = false,
  directWalkMin = 0,
  directOjolOnly = false,
  directOjolLow = 0,
  directOjolHigh = 0,
}: {
  route: TransitRoute;
  firstMile?: AccessMile | null;
  lastMile?: AccessMile | null;
  directWalkOnly?: boolean;
  directWalkMin?: number;
  directOjolOnly?: boolean;
  directOjolLow?: number;
  directOjolHigh?: number;
}) {
  const nodes: React.ReactNode[] = [];

  if (directWalkOnly) {
    nodes.push(
      <span
        key="direct-walk"
        className="inline-flex items-center px-2 py-0.5 rounded bg-hud-inset border border-hud-border text-xs font-semibold text-hud-ink tabular-nums"
      >
        Jalan {Math.round(directWalkMin)} mnt
      </span>
    );
    return (
      <div className="flex items-center gap-1 flex-wrap my-2" aria-label="Ringkasan rantai transit">
        {nodes}
      </div>
    );
  }

  if (directOjolOnly) {
    nodes.push(
      <span
        key="direct-ojol"
        className="inline-flex items-center px-2 py-0.5 rounded bg-amber-50 border border-dashed border-amber-500 text-xs font-semibold text-amber-950 tabular-nums"
      >
        Ojol {formatRange(directOjolLow, directOjolHigh)}
      </span>
    );
    return (
      <div className="flex items-center gap-1 flex-wrap my-2" aria-label="Ringkasan rantai transit">
        {nodes}
      </div>
    );
  }

  if (firstMile && firstMile.mode === "walk") {
    nodes.push(
      <span
        key="fm-walk"
        className="inline-flex items-center px-2 py-0.5 rounded bg-hud-inset border border-hud-border text-xs font-semibold text-hud-ink tabular-nums"
      >
        Jalan {Math.round(firstMile.walk_min)} mnt
      </span>
    );
  } else if (firstMile && firstMile.mode === "ojol") {
    nodes.push(
      <span
        key="fm-ojol"
        className="inline-flex items-center px-2 py-0.5 rounded bg-amber-50 border border-dashed border-amber-500 text-xs font-semibold text-amber-900 tabular-nums"
      >
        Ojol ~{firstMile.ojol_min} mnt
      </span>
    );
  }

  route.legs.forEach((leg, i) => {
    if (leg.kind !== "ride") return;
    const isEst = leg.conf === "estimated";
    if (leg.mode === "tj" || leg.mode === "tj_non_brt" || leg.mode === "mikrotrans") {
      const alts =
        leg.alt_lines && leg.alt_lines.length > 0
          ? leg.alt_lines
          : [
              {
                line_id: leg.line_id || "",
                code: String(leg.line_id || "").replace(/^TJ_/, "").replace(/_FULL$/, " Penuh"),
                line_name: leg.line_name || "",
                mode: leg.mode || "tj",
                service_type: leg.service_type,
                color: leg.color || (leg.mode === "mikrotrans" ? "#00609C" : "#2F489C"),
                text_color: leg.text_color || "#FFFFFF",
              },
            ];
      const shown = alts.slice(0, 3);
      const allMikro = alts.every((a) => a.mode === "mikrotrans");
      const allTransjabo = alts.every((a) => a.service_type === "transjabodetabek");
      const svcLabel = allMikro ? "JakLingko" : allTransjabo ? "Transjabo" : "TJ";
      nodes.push(
        <span
          key={`leg-${i}`}
          title={
            alts.length > 1
              ? `Bisa naik: ${alts.map((a) => a.code).join(" / ")}`
              : leg.line_name
          }
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-hud-inset border ${
            isEst ? "border-dashed border-sky-500" : "border-hud-border"
          }`}
        >
          {shown.map((alt, ai) => {
            const isWidePill = alt.mode === "mikrotrans" || alt.code.length > 4;
            const bg = alt.color || (alt.mode === "mikrotrans" ? "#00609C" : "#2F489C");
            const light = isLightHexColor(bg);
            const fg = alt.text_color || (light ? "#000000" : "#FFFFFF");
            return (
              <React.Fragment key={alt.line_id + ai}>
                {ai > 0 && <span className="text-xs font-bold text-hud-muted">/</span>}
                <span
                  style={{ backgroundColor: bg, color: fg }}
                  className={`inline-flex items-center justify-center h-[22px] text-xs font-extrabold leading-none ${
                    isWidePill ? "px-1.5 rounded" : "min-w-[22px] px-1 rounded-full"
                  } ${light ? "ring-1 ring-slate-900/60" : ""}`}
                >
                  {alt.code}
                </span>
              </React.Fragment>
            );
          })}
          {alts.length > 3 && (
            <span className="text-xs font-semibold text-hud-muted">+{alts.length - 3}</span>
          )}
          <span className="text-xs font-bold text-hud-ink">{svcLabel}</span>
        </span>
      );
    } else {
      const bg = leg.color || "#0284c7";
      const light = isLightHexColor(bg);
      const fg = leg.text_color || (light ? "#000000" : "#FFFFFF");
      const label =
        leg.alt_lines && leg.alt_lines.length > 1
          ? `${leg.mode === "lrt_jabodebek" ? "LRT" : "KRL"} ${leg.alt_lines
              .map((a) => a.code)
              .join(" / ")}`
          : shortLineCode(leg);
      nodes.push(
        <span
          key={`leg-${i}`}
          style={{ backgroundColor: bg, color: fg }}
          className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-bold ${
            isEst ? "border border-dashed border-white/80" : ""
          }`}
        >
          {label}
        </span>
      );
    }
  });

  if (lastMile) {
    if (lastMile.tier === 3 || lastMile.mode === "ojol") {
      const ojolMin =
        lastMile.ojol_min ?? Math.max(5, Math.round((lastMile.walk_m || 0) / 300));
      nodes.push(
        <span
          key="lm-ojol"
          className="inline-flex items-center px-2 py-0.5 rounded bg-amber-50 border border-dashed border-amber-500 text-xs font-semibold text-amber-900 tabular-nums"
        >
          Ojol ~{ojolMin} mnt
        </span>
      );
    } else if (lastMile.mode !== "none") {
      nodes.push(
        <span
          key="lm-walk"
          className="inline-flex items-center px-2 py-0.5 rounded bg-hud-inset border border-hud-border text-xs font-semibold text-hud-ink tabular-nums"
        >
          Jalan {Math.round(lastMile.walk_min)} mnt
        </span>
      );
    }
  }

  return (
    <div className="flex items-center gap-1 flex-wrap my-2" aria-label="Ringkasan rantai transit">
      {nodes.map((node, idx) => (
        <React.Fragment key={idx}>
          {idx > 0 && <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />}
          {node}
        </React.Fragment>
      ))}
    </div>
  );
}

interface RouteCardProps {
  index: number;
  option: RouteOption;
  isSelected: boolean;
  destLabel: string;
  streetBySlot: Record<string, StreetSegmentResult | null>;
  onSelect: () => void;
}

export function RouteCard({
  index,
  option,
  isSelected,
  destLabel,
  streetBySlot,
  onSelect,
}: RouteCardProps) {
  const { fare, return_check: retCheck } = option;
  const fareText = formatRupiahRange(fare.total_low, fare.total_high);

  const tagClass = (tag: string) => {
    if (tag.includes("Ojol")) return "bg-amber-50 text-amber-950 border-dashed border-amber-500";
    if (tag.includes("Tercepat")) return "bg-hud-cyan-tint text-hud-cyan-deep border-sky-300";
    if (tag.includes("Termurah")) return "bg-emerald-50 text-emerald-900 border-emerald-300";
    if (tag.includes("Minim")) return "bg-hud-inset text-hud-ink border-hud-border";
    if (tag.includes("Rel")) return "bg-indigo-50 text-indigo-900 border-indigo-200";
    return "bg-hud-inset text-hud-muted border-hud-border";
  };

  return (
    <article
      onClick={onSelect}
      className={`rounded-lg bg-white/95 p-3 transition-all cursor-pointer border ${
        isSelected
          ? "border-hud-cyan ring-2 ring-hud-cyan/25 shadow-md"
          : "border-hud-border hover:border-slate-400"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="font-display text-[0.9375rem] font-bold text-hud-ink leading-snug flex items-center gap-1.5">
            <span className="hud-chamfer px-2 py-0.5 bg-hud-navy text-white text-xs font-bold tracking-wide">
              Opsi {index + 1}
            </span>
            <span className="text-hud-muted font-sans text-xs font-bold">
              {option.direct_ojol_only || option.direct_walk_only
                ? "Langsung"
                : `${option.transit_route.transfers}x pindah`}
            </span>
          </h3>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
          {fare.jaklingko_applied && (
            <s className="text-xs text-hud-muted">
              {formatRupiahRange(fare.regular_total_low, fare.regular_total_high)}
            </s>
          )}
          <span
            className={`text-xs font-bold px-2 py-0.5 rounded tabular-nums ${
              fare.has_estimated_fare
                ? "bg-sky-50 text-sky-900 border border-dashed border-sky-500"
                : "bg-emerald-100 text-emerald-950 border border-emerald-300"
            }`}
          >
            {fareText}
          </span>
          <span className="hud-chamfer text-xs font-display font-bold px-2.5 py-0.5 bg-hud-navy text-hud-cyan-bright tabular-nums">
            {formatRange(option.total_low, option.total_high)}
          </span>
        </div>
      </div>

      <TransitRibbon
        route={option.transit_route}
        firstMile={option.first_mile}
        lastMile={option.last_mile}
        directWalkOnly={option.direct_walk_only}
        directWalkMin={option.direct_walk_min}
        directOjolOnly={Boolean(option.direct_ojol_only)}
        directOjolLow={option.total_low}
        directOjolHigh={option.total_high}
      />

      <div className="flex items-center gap-1 flex-wrap mt-1">
        {option.tags.map((t) => (
          <span
            key={t}
            className={`text-xs font-bold px-1.5 py-0.5 rounded border ${tagClass(t)}`}
          >
            {t}
          </span>
        ))}
        {fare.jaklingko_applied && (
          <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-hud-cyan-tint text-hud-cyan-deep border border-sky-300">
            Tarif Integrasi
          </span>
        )}
        {option.has_estimated && (
          <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-sky-50 text-sky-900 border border-dashed border-sky-500">
            {formatEstimatedBadgeLabel(option.transit_route.legs)}
          </span>
        )}
        {fare.has_estimated_fare && (
          <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-dashed border-amber-500">
            estimasi ojol
          </span>
        )}
        {retCheck.ok ? (
          <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-900 border border-emerald-200">
            Pulang tersedia
          </span>
        ) : (
          <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-rose-50 text-rose-900 border border-rose-200">
            Pulang {retCheck.return_time_str}: {retCheck.closed_lines[0]}
          </span>
        )}
      </div>

      <p className="mt-2 text-[0.8125rem] text-hud-muted leading-relaxed">
        {option.summary_text}
      </p>

      {isSelected ? (
        <div className="mt-2.5 space-y-2.5" onClick={(e) => e.stopPropagation()}>
          {/* Inset Fare Ledger */}
          <div className="rounded-md bg-hud-inset border border-hud-border px-2.5 py-2 space-y-1 text-xs tabular-nums">
            {fare.items.map((it, idx) => {
              const priceStr =
                it.amount_low !== undefined && it.amount_high !== undefined
                  ? formatRupiahRange(it.amount_low, it.amount_high)
                  : (it.amount ?? 0) < 0
                  ? `-${formatRupiah(Math.abs(it.amount ?? 0))}`
                  : formatRupiah(it.amount ?? 0);
              return (
                <div
                  key={idx}
                  className={`flex items-center justify-between gap-2 ${
                    it.is_discount ? "text-hud-cyan-deep font-bold" : "text-hud-ink"
                  }`}
                >
                  <span>{it.label}</span>
                  <strong className="shrink-0 tabular-nums">{priceStr}</strong>
                </div>
              );
            })}
          </div>

          {fare.jaklingko_applied && (
            <div className="rounded-md bg-hud-cyan-tint/70 border border-sky-300 px-2.5 py-2 text-xs text-hud-ink leading-relaxed">
              Tarif Integrasi JakLingko ({fare.jaklingko_modes.join(" + ")}, ~
              {fare.jaklingko_km.toFixed(1)} km ≤ 180 mnt): bagian integrasi menjadi{" "}
              <strong className="tabular-nums">{formatRupiah(fare.jaklingko_integrated_part)}</strong>
              {fare.jaklingko_integrated_part >= 10000 ? " · plafon maks Rp10.000" : ""} (hemat{" "}
              <strong className="tabular-nums">{formatRupiah(fare.jaklingko_savings)}</strong> dari reguler{" "}
              {formatRupiah(fare.jaklingko_part)})
              {fare.non_integrated_modes.length > 0
                ? ` (${fare.non_integrated_modes.join(" / ")} tarif terpisah)`
                : ""}{" "}
              via Aplikasi/Kartu JakLingko.
            </div>
          )}

          {!fare.jaklingko_applied && fare.jaklingko_eligible && (
            <div className="rounded-md bg-hud-cyan-tint/60 border border-sky-300 px-2.5 py-2 text-xs text-hud-ink leading-relaxed">
              Tersedia Tarif Integrasi JakLingko ({fare.jaklingko_modes.join(" + ")}): aktifkan centang{" "}
              <strong>Integrasi</strong> di atas untuk hemat{" "}
              <strong>{formatRupiah(fare.jaklingko_savings)}</strong> (total transit{" "}
              {formatRupiah(fare.jaklingko_total ?? fare.transit_total)}).
            </div>
          )}

          {fare.jaklingko_expired_180 && (
            <div className="rounded-md bg-amber-50 border border-amber-300 px-2.5 py-2 text-xs text-amber-950 leading-relaxed">
              Kombinasi {fare.jaklingko_modes.join(" + ")} melebihi batas waktu Tarif Integrasi 180
              menit, sehingga berlaku tarif reguler per moda.
            </div>
          )}

          {fare.jaklingko_blocked_non_brt_tap_out && (
            <div className="rounded-md bg-amber-50 border border-amber-300 px-2.5 py-2 text-xs text-amber-950 leading-relaxed">
              Tarif Integrasi tidak berlaku karena turun/tap-out TransJakarta di Bus Stop Non-BRT
              (wajib tap-out di Halte BRT besar).
            </div>
          )}

          {/* Step-by-step timeline (flex indicator nodes, no border-left box bar) */}
          <ol className="space-y-2 pt-1 text-[0.8125rem] text-hud-ink">
            {option.direct_walk_only ? (
              <li className="flex items-start gap-2.5">
                <span className="mt-1.5 w-2.5 h-2.5 rounded-sm bg-hud-cyan shrink-0" aria-hidden="true" />
                <span>
                  {streetBySlot["direct-walk"] ? (
                    <>
                      Jalan kaki langsung{" "}
                      <strong>{Math.round(streetBySlot["direct-walk"]!.duration_min)} mnt</strong> (
                      {formatDistance(streetBySlot["direct-walk"]!.distance_m)}
                      {streetBySlot["direct-walk"]!.street_names.length > 0
                        ? ` via ${streetBySlot["direct-walk"]!.street_names.join(" → ")}`
                        : ""}
                      )
                    </>
                  ) : (
                    <>
                      Jalan kaki langsung{" "}
                      <strong>{Math.round(option.direct_walk_min ?? 1)} mnt</strong> (
                      {option.direct_walk_m ?? 0} m)
                    </>
                  )}
                </span>
              </li>
            ) : option.direct_ojol_only ? (
              <li className="flex items-start gap-2.5">
                <span
                  className="mt-1.5 w-2.5 h-2.5 rounded-sm bg-amber-500 border border-dashed border-amber-700 shrink-0"
                  aria-hidden="true"
                />
                <span>
                  {streetBySlot["direct-ojol"] ? (
                    <>
                      Naik ojol langsung ke <strong>{destLabel}</strong>{" "}
                      <strong>{Math.round(streetBySlot["direct-ojol"]!.duration_min)} mnt</strong> (
                      {formatDistance(streetBySlot["direct-ojol"]!.distance_m)}
                      {streetBySlot["direct-ojol"]!.street_names.length > 0
                        ? ` via ${streetBySlot["direct-ojol"]!.street_names.join(" → ")}`
                        : ""}
                      )
                    </>
                  ) : (
                    <>
                      Naik ojol langsung ke <strong>{destLabel}</strong>{" "}
                      <strong>{formatRange(option.total_low, option.total_high)}</strong> (
                      {formatDistance(option.direct_walk_m ?? 0)}, estimasi)
                    </>
                  )}
                </span>
              </li>
            ) : (
              <>
                {option.first_mile && option.first_mile.mode !== "none" && (
                  <li className="flex items-start gap-2.5">
                    <span
                      className={`mt-1.5 w-2.5 h-2.5 rounded-sm shrink-0 ${
                        option.first_mile.mode === "ojol" ? "bg-rose-600" : "bg-amber-600"
                      }`}
                      aria-hidden="true"
                    />
                    <span>
                      {(() => {
                        const seg = streetBySlot["first-mile"];
                        const via =
                          seg && seg.street_names.length > 0
                            ? ` via ${seg.street_names.join(" → ")}`
                            : "";
                        if (option.first_mile.mode === "ojol") {
                          const mins = seg ? Math.round(seg.duration_min) : option.first_mile.ojol_min;
                          const dist = seg
                            ? formatDistance(seg.distance_m)
                            : `~${(option.first_mile.walk_m / 1000).toFixed(1)} km`;
                          return (
                            <>
                              Ojol sekitar <strong>{mins} mnt</strong> ({dist}, estimasi{via}) ke{" "}
                              <strong>{option.first_mile.stop.name}</strong> (
                              {formatModeLabel(option.first_mile.stop.mode)})
                            </>
                          );
                        }
                        const mins = seg
                          ? Math.round(seg.duration_min)
                          : Math.round(option.first_mile.walk_min);
                        const dist = seg
                          ? formatDistance(seg.distance_m)
                          : `${option.first_mile.walk_m} m`;
                        return (
                          <>
                            Jalan kaki <strong>{mins} mnt</strong> ({dist}
                            {via}) ke <strong>{option.first_mile.stop.name}</strong> (
                            {formatModeLabel(option.first_mile.stop.mode)})
                          </>
                        );
                      })()}
                    </span>
                  </li>
                )}

                {option.transit_route.legs.map((leg, legIdx) => {
                  if (leg.kind === "transfer") {
                    const seg = streetBySlot[`transfer-${legIdx}`];
                    const mins = seg ? Math.round(seg.duration_min) : Math.round(leg.walk_min);
                    const dist = seg ? `, ${formatDistance(seg.distance_m)}` : "";
                    const via =
                      seg && seg.street_names.length > 0
                        ? ` via ${seg.street_names.join(" → ")}`
                        : "";
                    return (
                      <li key={legIdx} className="flex items-start gap-2.5">
                        <span className="mt-1.5 w-2.5 h-2.5 rounded-sm bg-amber-500 shrink-0" aria-hidden="true" />
                        <span>
                          Pindah jalan kaki ke <strong>{leg.to_name}</strong> ({mins} mnt{dist}
                          {via})
                        </span>
                      </li>
                    );
                  }

                  const waitTxt =
                    leg.wait_high > 0 ? ` · tunggu ${formatRange(leg.wait_low, leg.wait_high)}` : "";
                  return (
                    <li key={legIdx} className="flex items-start gap-2.5">
                      <span
                        style={{ backgroundColor: leg.color || "#0284c7" }}
                        className="mt-1.5 w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-slate-800/30"
                        aria-hidden="true"
                      />
                      <span>
                        <strong>{leg.display_line_name || leg.line_name}</strong>
                        {leg.alt_lines.length > 1 ? " (bisa naik salah satu)" : ""}:{" "}
                        {leg.from_name} → {leg.to_name} ({leg.stops_count} segmen,{" "}
                        {Math.round(leg.ride_min)} mnt{waitTxt}
                        {leg.conf === "estimated" ? " · estimasi" : ""}
                        {leg.schedule_note ? ` · ${leg.schedule_note}` : ""})
                      </span>
                    </li>
                  );
                })}

                {option.last_mile && option.last_mile.mode !== "none" && (
                  <li className="flex items-start gap-2.5">
                    <span
                      className={`mt-1.5 w-2.5 h-2.5 rounded-sm shrink-0 ${
                        option.last_mile.mode === "ojol" ? "bg-rose-600" : "bg-amber-600"
                      }`}
                      aria-hidden="true"
                    />
                    <span>
                      {(() => {
                        const seg = streetBySlot["last-mile"];
                        const via =
                          seg && seg.street_names.length > 0
                            ? ` via ${seg.street_names.join(" → ")}`
                            : "";
                        if (option.last_mile.mode === "ojol") {
                          const mins = seg ? Math.round(seg.duration_min) : option.last_mile.ojol_min;
                          const dist = seg
                            ? formatDistance(seg.distance_m)
                            : `~${(option.last_mile.walk_m / 1000).toFixed(1)} km`;
                          return (
                            <>
                              Butuh ojol dari <strong>{option.last_mile.stop.name}</strong>, sekitar{" "}
                              <strong>{mins} mnt</strong> ({dist}, estimasi{via}) ke{" "}
                              <strong>{destLabel}</strong>
                            </>
                          );
                        }
                        const mins = seg
                          ? Math.round(seg.duration_min)
                          : Math.round(option.last_mile.walk_min);
                        const dist = seg
                          ? formatDistance(seg.distance_m)
                          : `${option.last_mile.walk_m} m`;
                        return (
                          <>
                            Jalan kaki <strong>{mins} mnt</strong> ({dist}
                            {via}) ke <strong>{destLabel}</strong>
                          </>
                        );
                      })()}
                    </span>
                  </li>
                )}
              </>
            )}
          </ol>
        </div>
      ) : (
        <div className="mt-2 text-xs font-bold text-hud-cyan">
          Klik untuk tampilkan di peta &amp; rincian tarif →
        </div>
      )}
    </article>
  );
}
