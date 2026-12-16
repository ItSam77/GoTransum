"use client";

import React from "react";
import { ArrowRight, ChevronRight } from "lucide-react";
import {
  formatEstimatedBadgeLabel,
  formatRange,
  formatRupiahRange,
  isLightHexColor,
} from "@/lib/format";
import type {
  AccessMile,
  RouteLeg,
  RouteOption,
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

export function RideLineBadges({ leg }: { leg: RouteLeg }) {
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
    return (
      <span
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
  }

  const bg = leg.color || "#0284c7";
  const light = isLightHexColor(bg);
  const fg = leg.text_color || (light ? "#000000" : "#FFFFFF");
  const label =
    leg.alt_lines && leg.alt_lines.length > 1
      ? `${leg.mode === "lrt_jabodebek" ? "LRT" : "KRL"} ${leg.alt_lines
          .map((a) => a.code)
          .join(" / ")}`
      : shortLineCode(leg);
  return (
    <span
      style={{ backgroundColor: bg, color: fg }}
      className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-bold ${
        isEst ? "border border-dashed border-white/80" : ""
      }`}
    >
      {label}
    </span>
  );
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
        className="inline-flex items-center px-2 py-0.5 rounded bg-green-50 border border-dashed border-green-600 text-xs font-semibold text-green-900 tabular-nums"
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
        className="inline-flex items-center px-2 py-0.5 rounded bg-green-50 border border-dashed border-green-600 text-xs font-semibold text-green-900 tabular-nums"
      >
        Ojol ~{firstMile.ojol_min} mnt
      </span>
    );
  }

  route.legs.forEach((leg, i) => {
    if (leg.kind !== "ride") return;
    nodes.push(<RideLineBadges key={`leg-${i}`} leg={leg} />);
  });

  if (lastMile) {
    if (lastMile.tier === 3 || lastMile.mode === "ojol") {
      const ojolMin =
        lastMile.ojol_min ?? Math.max(5, Math.round((lastMile.walk_m || 0) / 300));
      nodes.push(
        <span
          key="lm-ojol"
          className="inline-flex items-center px-2 py-0.5 rounded bg-green-50 border border-dashed border-green-600 text-xs font-semibold text-green-900 tabular-nums"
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
  onSelect: () => void;
}

export function RouteCard({ index, option, isSelected, onSelect }: RouteCardProps) {
  const { fare, return_check: retCheck } = option;
  const fareText = formatRupiahRange(fare.total_low, fare.total_high);

  const tagClass = (tag: string) => {
    if (tag.includes("Ojol")) return "bg-green-50 text-green-900 border-dashed border-green-600";
    if (tag.includes("Tercepat")) return "bg-hud-cyan-tint text-hud-cyan-deep border-sky-300";
    if (tag.includes("Termurah")) return "bg-emerald-50 text-emerald-900 border-emerald-300";
    if (tag.includes("Minim")) return "bg-hud-inset text-hud-ink border-hud-border";
    if (tag.includes("Rel")) return "bg-indigo-50 text-indigo-900 border-indigo-200";
    return "bg-hud-inset text-hud-muted border-hud-border";
  };

  return (
    <article
      onClick={onSelect}
      className={`rounded-xl bg-white/95 p-3 sm:p-3.5 transition-all cursor-pointer border ${
        isSelected
          ? "border-hud-cyan ring-2 ring-hud-cyan/25 shadow-md"
          : "border-hud-border hover:border-slate-400"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="font-display text-[0.9375rem] font-bold text-hud-ink leading-snug flex items-center gap-1.5">
            <span className="rounded-full px-2.5 py-0.5 bg-hud-navy text-white text-xs font-bold tracking-wide">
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
          <span
            className={`text-xs font-bold px-2 py-0.5 rounded-md tabular-nums ${
              fare.has_estimated_fare
                ? "bg-sky-50 text-sky-900 border border-dashed border-sky-500"
                : "bg-emerald-100 text-emerald-950 border border-emerald-300"
            }`}
          >
            {fareText}
          </span>
          <span className="rounded-lg text-xs font-display font-bold px-2.5 py-0.5 bg-hud-navy text-hud-cyan-bright tabular-nums">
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
          <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-green-50 text-green-900 border border-dashed border-green-600">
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

      <div className="flex items-center justify-between pt-2 mt-2 border-t border-slate-100 text-xs font-bold text-hud-cyan-deep">
        <span className="md:hidden">Lihat visualisasi rute</span>
        <span className="hidden md:inline">
          {isSelected
            ? "Tampil di peta · Klik lagi untuk detail"
            : "Klik untuk lihat jalur di peta"}
        </span>
        <ChevronRight className="w-4 h-4 shrink-0" aria-hidden="true" />
      </div>
    </article>
  );
}
