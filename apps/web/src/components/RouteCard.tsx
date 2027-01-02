"use client";

import React from "react";
import { AlertTriangle, ArrowRight, ChevronRight } from "lucide-react";
import {
  formatRange,
  formatRupiahRange,
  isLightHexColor,
} from "@/lib/format";
import type {
  AccessMile,
  ActiveCommunityAlert,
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

export function RideLineBadges({
  leg,
  showAll = false,
}: {
  leg: RouteLeg;
  showAll?: boolean;
}) {
  const [expanded, setExpanded] = React.useState(false);
  React.useEffect(() => {
    setExpanded(false);
  }, [leg.line_id, leg.from_stop_id, leg.to_stop_id, leg.alt_lines?.length]);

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
    const extraCount = Math.max(0, alts.length - 3);
    const isShowingAll = showAll || expanded;
    const shown = isShowingAll ? alts : alts.slice(0, 3);
    const allMikro = alts.every((a) => a.mode === "mikrotrans");
    const allTransjabo = alts.every((a) => a.service_type === "transjabodetabek");
    const svcLabel = allMikro ? "JakLingko" : allTransjabo ? "Transjabo" : "TJ";
    return (
      <span
        title={
          alts.length > 1
            ? `Bisa naik salah satu (${alts.length} rute searah): ${alts.map((a) => a.code).join(" / ")}`
            : leg.line_name
        }
        className={`inline-flex flex-wrap items-center gap-1 px-1.5 py-0.5 rounded bg-hud-inset border ${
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
                title={alt.line_name || alt.code}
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
        {!showAll && extraCount > 0 && !expanded && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") e.stopPropagation();
            }}
            aria-expanded={false}
            aria-label={`Tampilkan ${extraCount} rute ${svcLabel} alternatif lainnya`}
            title={`Klik untuk lihat ${extraCount} rute ${svcLabel} lain yang searah: ${alts
              .slice(3)
              .map((a) => a.code)
              .join(", ")}`}
            className="px-1.5 py-0.5 rounded-full bg-white border border-sky-300 text-[11px] font-bold text-hud-cyan-deep hover:border-hud-cyan hover:bg-sky-50 transition-colors cursor-pointer tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hud-cyan"
          >
            +{extraCount} rute
          </button>
        )}
        <span className="text-xs font-bold text-hud-ink">{svcLabel}</span>
        {!showAll && extraCount > 0 && expanded && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") e.stopPropagation();
            }}
            aria-expanded={true}
            aria-label="Ringkas daftar rute alternatif"
            className="px-1.5 py-0.5 rounded-full bg-white border border-slate-300 text-[11px] font-semibold text-hud-muted hover:text-hud-ink hover:border-slate-400 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hud-cyan"
          >
            Ringkas
          </button>
        )}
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
  activeAlerts?: ActiveCommunityAlert[];
  onSelect: () => void;
  onOpenDetail?: () => void;
}

function getTagToneClass(tag: string): string {
  const low = tag.toLowerCase();
  if (low.includes("termurah") || low.includes("hemat")) {
    return "bg-emerald-50 border-emerald-200 text-emerald-900";
  }
  if (low.includes("tercepat")) {
    return "bg-sky-50 border-sky-200 text-[#0369a1]";
  }
  if (low.includes("ojol")) {
    return "bg-green-50 border-dashed border-green-500 text-green-900";
  }
  return "bg-slate-100 border-slate-200 text-slate-700";
}

export function RouteCard({
  index,
  option,
  isSelected,
  activeAlerts = [],
  onSelect,
  onOpenDetail,
}: RouteCardProps) {
  const { fare } = option;
  const fareText = formatRupiahRange(fare.total_low, fare.total_high);
  const transferLabel =
    option.direct_ojol_only || option.direct_walk_only
      ? "Langsung"
      : option.transit_route.transfers === 0
      ? "Tanpa pindah"
      : `${option.transit_route.transfers}x pindah`;
  const primaryTag = option.tags?.[0] ?? null;
  const firstRideLeg = option.transit_route.legs.find((l) => l.kind === "ride");

  return (
    <article
      aria-label={`Alternatif rute ${index + 1}`}
      onClick={onSelect}
      className={`rounded-xl bg-white p-3 transition-all cursor-pointer border ${
        isSelected
          ? "border-hud-cyan ring-1 ring-hud-cyan/25 shadow-[0_2px_10px_-3px_rgba(2,132,199,0.22)]"
          : "border-slate-200/90 hover:border-slate-400"
      }`}
    >
      <div className="flex items-center justify-between gap-2 tabular-nums">
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
          <span className="font-display text-base font-bold text-hud-navy leading-tight whitespace-nowrap">
            {formatRange(option.total_low, option.total_high)}
          </span>
          <span className="text-xs font-semibold text-hud-muted whitespace-nowrap">
            · {transferLabel}
          </span>
          {primaryTag && (
            <span
              className={`inline-flex items-center px-1.5 py-0.5 rounded border text-xs font-bold leading-none whitespace-nowrap ${getTagToneClass(
                primaryTag
              )}`}
            >
              {primaryTag}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <span
            className={`text-xs sm:text-sm font-extrabold px-2 py-0.5 rounded-md tabular-nums ${
              fare.has_estimated_fare
                ? "bg-green-50 text-green-900 border border-dashed border-green-600"
                : "bg-emerald-50 text-emerald-950 border border-emerald-300"
            }`}
          >
            {fareText}
          </span>
          {!isSelected && (
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
          )}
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

      {activeAlerts.length > 0 && (() => {
        const lead = activeAlerts[0];
        const isAdmin = lead.source === "verified_admin";
        return (
          <div
            className={`mt-1.5 rounded-lg border px-2.5 py-1 text-xs flex items-start gap-1.5 ${
              isAdmin
                ? "bg-rose-50 border-rose-300 text-rose-950"
                : "bg-amber-50 border-amber-200 text-amber-950"
            }`}
          >
            <AlertTriangle
              className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                isAdmin ? "text-rose-700" : "text-amber-700"
              }`}
              aria-hidden="true"
            />
            <span>
              <strong>
                {isAdmin
                  ? "Info gangguan terverifikasi:"
                  : `Info warga (${lead.report_count}x):`}
              </strong>{" "}
              {lead.issue_label} — {lead.summary_id}
            </span>
          </div>
        );
      })()}

      {isSelected && (
        <div className="mt-2 pt-2 border-t border-sky-100 flex items-center justify-between gap-2">
          <span className="text-xs text-hud-muted truncate">
            {firstRideLeg?.from_name
              ? `Naik dari ${firstRideLeg.from_name}`
              : "Rute ditampilkan di peta"}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              (onOpenDetail ?? onSelect)();
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0369a1] hover:bg-[#075985] text-white text-xs font-bold shrink-0 cursor-pointer transition-colors"
          >
            <span>{firstRideLeg ? "Detail & halte" : "Lihat detail"}</span>
            <ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </button>
        </div>
      )}
    </article>
  );
}
