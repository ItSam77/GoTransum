"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bike,
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  Clock,
  CreditCard,
  ExternalLink,
  Footprints,
  Info,
  Waves,
  X,
} from "lucide-react";
import { fetchBanjirkuNearbyRoute } from "@/lib/api";
import {
  formatBanjirkuWib,
  formatKmId,
  formatStatusSiagaLabel,
  formatWaterCm,
} from "@/lib/banjirku-format";
import {
  formatDistance,
  formatModeLabel,
  formatRange,
  formatRupiah,
  formatRupiahRange,
  isLightHexColor,
} from "@/lib/format";
import type {
  ActiveCommunityAlert,
  BanjirkuNearbyPoint,
  BanjirkuNearbyRouteResponse,
  MapFocusSegment,
  RouteLeg,
  RouteOption,
  StreetSegmentResult,
} from "@/lib/types";
import { RideLineBadges } from "./RouteCard";
import { useCardGuide } from "./CardGuideProvider";

interface LatLonPoint {
  lat: number;
  lon: number;
}

interface RouteDetailSheetProps {
  routes: RouteOption[];
  selectedIdx: number;
  originLabel: string;
  destLabel: string;
  originCoords: LatLonPoint;
  destCoords: LatLonPoint;
  streetBySlot: Record<string, StreetSegmentResult | null>;
  activeAlerts?: ActiveCommunityAlert[];
  focusedSegmentId?: string | null;
  isSavedOffline?: boolean;
  onToggleSaveOffline?: () => void;
  onFocusSegment?: (seg: MapFocusSegment | null) => void;
  onSelectOption?: (idx: number) => void;
  onClose: () => void;
}

function buildGoogleMapsDirHref(
  from: LatLonPoint,
  to: LatLonPoint,
  isOjol: boolean
): string {
  const params = new URLSearchParams({
    api: "1",
    origin: `${from.lat.toFixed(6)},${from.lon.toFixed(6)}`,
    destination: `${to.lat.toFixed(6)},${to.lon.toFixed(6)}`,
    travelmode: isOjol ? "driving" : "walking",
  });
  return `https://www.google.com/maps/dir/?${params.toString()}`;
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

const COLLAPSED_RATIO = 0.50;
const EXPANDED_RATIO = 0.88;
const SNAP_MID_RATIO = (COLLAPSED_RATIO + EXPANDED_RATIO) / 2;
const MIN_DRAG_RATIO = 0.36;
const MAX_DRAG_RATIO = 0.92;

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

function getSingleRouteDirection(leg: RouteLeg): string | null {
  const fromApi = leg.direction_label?.trim();
  if (fromApi) return fromApi;
  const raw = leg.line_name?.trim();
  if (!raw) return null;
  const afterColon = raw.includes(":") ? raw.split(":").slice(1).join(":").trim() : raw;
  return afterColon || null;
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
    <div className="grid grid-cols-[40px_18px_1fr] sm:grid-cols-[52px_22px_1fr] gap-x-1.5 sm:gap-x-2.5 items-center">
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
  tapNotice = null,
  isDirectWalk = false,
  title,
  distanceLabel,
  roadNames,
  gmapsHref = null,
  isFocused = false,
  onFocus,
}: {
  mins: number;
  isOjol: boolean;
  bridgeLabel?: string | null;
  tapNotice?: string | null;
  isDirectWalk?: boolean;
  title: string;
  distanceLabel: string;
  roadNames: string[];
  gmapsHref?: string | null;
  isFocused?: boolean;
  onFocus?: () => void;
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
    <div
      role={onFocus ? "button" : undefined}
      tabIndex={onFocus ? 0 : undefined}
      aria-pressed={onFocus ? isFocused : undefined}
      onClick={onFocus}
      onKeyDown={(e) => {
        if (onFocus && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onFocus();
        }
      }}
      title={onFocus ? "Klik untuk zoom jalur ini di peta" : undefined}
      className={`grid grid-cols-[40px_18px_1fr] sm:grid-cols-[52px_22px_1fr] gap-x-1.5 sm:gap-x-2.5 items-stretch transition-colors ${
        onFocus ? "cursor-pointer rounded-xl px-1 -mx-1" : ""
      } ${
        isFocused
          ? "ring-2 ring-hud-cyan bg-sky-50/70"
          : onFocus
          ? "hover:bg-slate-50"
          : ""
      }`}
    >
      <div className="text-right text-xs font-bold text-hud-muted tabular-nums self-center">
        {mins} mnt
      </div>
      <div className="flex flex-col items-center">
        <DashedRail color={railColor} />
      </div>
      <div className="py-1 flex flex-wrap items-center gap-1.5 min-w-0">
        <span
          className={`inline-flex flex-wrap items-center gap-1.5 max-w-full px-2.5 py-1 rounded-lg border text-xs font-semibold tabular-nums ${pillStyle}`}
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
        {tapNotice && (
          <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-xs font-semibold text-amber-900">
            {tapNotice}
          </span>
        )}
        {gmapsHref && (
          <a
            href={gmapsHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            title={`Buka panduan ${isOjol ? "ojol" : "jalan kaki"} di Google Maps`}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs font-bold transition-colors shrink-0 ${
              isOjol
                ? "bg-white border-green-600 text-green-800 hover:bg-green-600 hover:text-white"
                : "bg-white border-sky-300 text-hud-cyan-deep hover:bg-hud-cyan hover:text-white"
            }`}
          >
            <span>Google Maps</span>
            <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
          </a>
        )}
        {roadNames.slice(0, 2).map((road, idx) => (
          <span
            key={`${road}-${idx}`}
            className="px-2 py-0.5 rounded bg-slate-100 text-xs text-hud-muted truncate max-w-[155px] sm:max-w-[190px]"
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
  originCoords,
  destCoords,
  streetBySlot,
  activeAlerts = [],
  focusedSegmentId = null,
  isSavedOffline = false,
  onToggleSaveOffline,
  onFocusSegment,
  onSelectOption: _onSelectOption,
  onClose,
}: RouteDetailSheetProps) {
  const { openCardGuide } = useCardGuide();
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [dragHeightPx, setDragHeightPx] = useState<number | null>(null);
  const [expandedAltsLegs, setExpandedAltsLegs] = useState<Record<string, boolean>>({});
  const [expandedStopsLegs, setExpandedStopsLegs] = useState<Record<string, boolean>>({});
  const [nearbyWaterAlert, setNearbyWaterAlert] =
    useState<BanjirkuNearbyRouteResponse | null>(null);
  useEffect(() => {
    setExpandedAltsLegs({});
    setExpandedStopsLegs({});
  }, [selectedIdx]);
  const mobileExpandedRef = useRef(mobileExpanded);
  mobileExpandedRef.current = mobileExpanded;

  const sheetRef = useRef<HTMLElement>(null);
  const headerDragRef = useRef<HTMLDivElement>(null);
  const pillHandleRef = useRef<HTMLButtonElement>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);
  const suppressPillClickRef = useRef(false);
  const dragStateRef = useRef({
    active: false,
    decided: false,
    mode: "none" as "none" | "sheet" | "scroll",
    startY: 0,
    startHeight: 0,
    startScrollTop: 0,
    fromHeader: false,
    lastY: 0,
    lastTime: 0,
    velocityY: 0,
    latestHeight: 0,
    didMove: false,
  });

  const beginSheetDrag = useCallback((clientY: number, fromHeader: boolean, immediate: boolean) => {
    const sheet = sheetRef.current;
    if (!sheet || typeof window === "undefined" || window.innerWidth >= 768) return;
    const rect = sheet.getBoundingClientRect();
    const now = performance.now();
    dragStateRef.current = {
      active: true,
      decided: immediate,
      mode: immediate ? "sheet" : "none",
      startY: clientY,
      startHeight: rect.height,
      startScrollTop: bodyScrollRef.current?.scrollTop ?? 0,
      fromHeader,
      lastY: clientY,
      lastTime: now,
      velocityY: 0,
      latestHeight: rect.height,
      didMove: false,
    };
  }, []);

  const moveSheetDrag = useCallback((clientY: number): boolean => {
    const st = dragStateRef.current;
    if (!st.active) return false;
    const deltaY = clientY - st.startY;
    if (Math.abs(deltaY) > 4) st.didMove = true;

    if (!st.decided) {
      if (Math.abs(deltaY) < 5) return false;
      st.decided = true;
      if (st.fromHeader) {
        st.mode = "sheet";
      } else {
        const scrollTop = bodyScrollRef.current?.scrollTop ?? st.startScrollTop;
        if (!mobileExpandedRef.current && deltaY < 0) {
          st.mode = "sheet";
        } else if (
          mobileExpandedRef.current &&
          st.startScrollTop <= 2 &&
          scrollTop <= 2 &&
          deltaY > 0
        ) {
          st.mode = "sheet";
        } else {
          st.mode = "scroll";
        }
      }
    }

    if (st.mode !== "sheet") return false;

    const vh = window.innerHeight || 800;
    const rawH = st.startHeight - deltaY;
    const clamped = Math.max(vh * MIN_DRAG_RATIO, Math.min(vh * MAX_DRAG_RATIO, rawH));

    const now = performance.now();
    const dt = Math.max(1, now - st.lastTime);
    st.velocityY = (clientY - st.lastY) / dt;
    st.lastY = clientY;
    st.lastTime = now;
    st.latestHeight = clamped;

    setDragHeightPx(Math.round(clamped));
    return true;
  }, []);

  const finishSheetDrag = useCallback(() => {
    const st = dragStateRef.current;
    if (!st.active) return;
    const wasSheet = st.mode === "sheet" && st.didMove;
    const latestHeight = st.latestHeight;
    const velocityY = st.velocityY;
    st.active = false;
    st.mode = "none";

    if (wasSheet && latestHeight > 0 && typeof window !== "undefined") {
      suppressPillClickRef.current = true;
      setTimeout(() => {
        suppressPillClickRef.current = false;
      }, 150);
      const vh = window.innerHeight || 800;
      if (velocityY < -0.45) {
        setMobileExpanded(true);
      } else if (velocityY > 0.45) {
        setMobileExpanded(false);
      } else {
        setMobileExpanded(latestHeight / vh >= SNAP_MID_RATIO);
      }
    }
    setDragHeightPx(null);
  }, []);

  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;

    const onTouchStart = (e: TouchEvent) => {
      if (window.innerWidth >= 768) return;
      const touch = e.touches[0];
      if (!touch) return;
      const target = e.target as HTMLElement | null;
      const inHeader = Boolean(headerDragRef.current && target && headerDragRef.current.contains(target));
      const onPill = Boolean(pillHandleRef.current && target && pillHandleRef.current.contains(target));
      const onActionBtn = Boolean(!onPill && target && target.closest("button, a"));
      beginSheetDrag(touch.clientY, inHeader, inHeader && !onActionBtn);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!dragStateRef.current.active) return;
      const touch = e.touches[0];
      if (!touch) return;
      const hijacked = moveSheetDrag(touch.clientY);
      if (hijacked && e.cancelable) {
        e.preventDefault();
      }
    };

    const onTouchEnd = () => {
      finishSheetDrag();
    };

    const onResize = () => {
      if (window.innerWidth >= 768) {
        setDragHeightPx(null);
      }
    };

    sheet.addEventListener("touchstart", onTouchStart, { passive: true });
    sheet.addEventListener("touchmove", onTouchMove, { passive: false });
    sheet.addEventListener("touchend", onTouchEnd, { passive: true });
    sheet.addEventListener("touchcancel", onTouchEnd, { passive: true });
    window.addEventListener("resize", onResize);

    return () => {
      sheet.removeEventListener("touchstart", onTouchStart);
      sheet.removeEventListener("touchmove", onTouchMove);
      sheet.removeEventListener("touchend", onTouchEnd);
      sheet.removeEventListener("touchcancel", onTouchEnd);
      window.removeEventListener("resize", onResize);
    };
  }, [beginSheetDrag, moveSheetDrag, finishSheetDrag]);

  const option = routes[selectedIdx] ?? routes[0];
  const { fare } = option;

  const routeWaterCheckPoints = useMemo<BanjirkuNearbyPoint[]>(() => {
    const out: BanjirkuNearbyPoint[] = [];
    const seen = new Set<string>();
    const pushPoint = (lat: number, lon: number, label?: string) => {
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || out.length >= 50) return;
      const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(label ? { lat, lon, label } : { lat, lon });
    };

    for (const leg of option.transit_route.legs) {
      if (leg.kind !== "ride") continue;
      if (leg.coords.length >= 1) {
        pushPoint(leg.coords[0][0], leg.coords[0][1], leg.from_name);
      }
      if (leg.coords.length >= 2) {
        const last = leg.coords[leg.coords.length - 1];
        pushPoint(last[0], last[1], leg.to_name);
      }
    }

    pushPoint(originCoords.lat, originCoords.lon, originLabel);
    pushPoint(destCoords.lat, destCoords.lon, destLabel);

    for (const leg of option.transit_route.legs) {
      if (leg.kind !== "ride" || out.length >= 50) break;
      const step = Math.max(1, Math.ceil(leg.coords.length / 8));
      for (let i = step; i < leg.coords.length - 1 && out.length < 50; i += step) {
        pushPoint(leg.coords[i][0], leg.coords[i][1], leg.display_line_name || leg.line_name);
      }
    }

    return out;
  }, [option, originCoords.lat, originCoords.lon, originLabel, destCoords.lat, destCoords.lon, destLabel]);

  const waterPointsKey = useMemo(
    () =>
      routeWaterCheckPoints
        .map((p) => `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`)
        .join(";"),
    [routeWaterCheckPoints]
  );
  const waterPointsRef = useRef<BanjirkuNearbyPoint[]>(routeWaterCheckPoints);
  waterPointsRef.current = routeWaterCheckPoints;

  useEffect(() => {
    const pts = waterPointsRef.current;
    if (!waterPointsKey || pts.length === 0) {
      setNearbyWaterAlert(null);
      return;
    }
    const controller = new AbortController();
    fetchBanjirkuNearbyRoute(
      { radiusKm: 2.5, onlySiaga: true, points: pts },
      controller.signal
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        if (res.hasAlert && Array.isArray(res.matches) && res.matches.length > 0) {
          setNearbyWaterAlert(res);
        } else {
          setNearbyWaterAlert(null);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setNearbyWaterAlert(null);
      });
    return () => controller.abort();
  }, [waterPointsKey]);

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

  const toggleFocus = (seg: MapFocusSegment) => {
    if (!onFocusSegment) return;
    const willFocus = focusedSegmentId !== seg.id;
    if (willFocus) {
      setMobileExpanded(false);
    }
    onFocusSegment(willFocus ? seg : null);
  };

  return (
    <section
      ref={sheetRef}
      aria-label="Visualisasi detail rute perjalanan"
      style={dragHeightPx !== null ? { height: `${dragHeightPx}px` } : undefined}
      className={`fixed inset-x-0 bottom-0 ${
        dragHeightPx !== null
          ? "transition-none"
          : `${
              mobileExpanded ? "h-[88dvh]" : "h-[50dvh]"
            } transition-[height] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] md:transition-none`
      } rounded-t-2xl border-t border-slate-200 md:inset-y-0 md:left-0 md:right-auto md:w-1/2 md:min-w-[440px] md:max-w-[680px] md:rounded-none md:h-dvh md:border-t-0 md:border-r bg-white/98 backdrop-blur-md shadow-2xl z-30 flex flex-col`}
    >
      <div ref={headerDragRef} className="shrink-0 bg-white md:rounded-none rounded-t-2xl">
        <button
          ref={pillHandleRef}
          type="button"
          onPointerDown={(e) => {
            if (e.pointerType === "touch") return;
            e.currentTarget.setPointerCapture(e.pointerId);
            beginSheetDrag(e.clientY, true, true);
          }}
          onPointerMove={(e) => {
            if (e.pointerType === "touch") return;
            moveSheetDrag(e.clientY);
          }}
          onPointerUp={(e) => {
            if (e.pointerType === "touch") return;
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
            finishSheetDrag();
          }}
          onPointerCancel={(e) => {
            if (e.pointerType === "touch") return;
            finishSheetDrag();
          }}
          onClick={() => {
            if (suppressPillClickRef.current) return;
            setMobileExpanded((v) => !v);
          }}
          aria-expanded={mobileExpanded}
          aria-label={mobileExpanded ? "Perkecil panel detail rute" : "Perluas panel detail rute"}
          className="md:hidden w-full pt-2.5 pb-1.5 flex justify-center shrink-0 cursor-grab active:cursor-grabbing touch-none"
        >
          <span className="w-10 h-1.5 rounded-full bg-slate-300" aria-hidden="true" />
        </button>

        <div className="px-3 sm:px-4 pt-1 pb-2.5 sm:py-3 border-b border-slate-200 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep cursor-pointer transition-colors shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Daftar rute</span>
              <span className="sm:hidden">Rute</span>
            </button>

            <span className="font-display text-sm font-bold text-hud-navy truncate">
              Detail Perjalanan
            </span>

            <div className="flex items-center gap-1.5 shrink-0">
              {onToggleSaveOffline && (
                <button
                  type="button"
                  onClick={onToggleSaveOffline}
                  aria-pressed={isSavedOffline}
                  title={
                    isSavedOffline
                      ? "Hapus dari rute tersimpan offline"
                      : "Simpan rute untuk dibuka saat offline"
                  }
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-colors ${
                    isSavedOffline
                      ? "bg-emerald-50 border-emerald-300 text-emerald-900 hover:bg-emerald-100"
                      : "bg-hud-inset border-hud-border text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep"
                  }`}
                >
                  {isSavedOffline ? (
                    <BookmarkCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
                  ) : (
                    <Bookmark className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="hidden sm:inline">
                    {isSavedOffline ? "Tersimpan" : "Simpan Offline"}
                  </span>
                  <span className="sm:hidden">
                    {isSavedOffline ? "Tersimpan" : "Simpan"}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup detail rute"
                className="p-1.5 rounded-lg bg-hud-inset border border-hud-border text-hud-muted hover:text-hud-ink hover:border-slate-400 cursor-pointer transition-colors shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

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
      </div>

      <div
        ref={bodyScrollRef}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain slim-scroll p-3 sm:p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-3.5 sm:space-y-4"
      >
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          <div className="col-span-2 sm:col-span-1 rounded-xl bg-emerald-50/80 border border-emerald-200 px-3 py-2 sm:py-2.5 space-y-0.5">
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

          <div className="rounded-xl bg-hud-inset border border-hud-border px-3 py-2.5 space-y-0.5">
            <div className="text-xs font-semibold text-hud-muted">Transit</div>
            <div className="font-display text-base sm:text-lg font-bold text-hud-navy tabular-nums leading-tight">
              {transferText}
            </div>
            <div className="text-xs text-hud-muted">Sekali jalan</div>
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

        {activeAlerts.length > 0 && (() => {
          const lead = activeAlerts[0];
          const isAdmin = lead.source === "verified_admin";
          return (
            <div
              role="status"
              aria-live="polite"
              className={`rounded-xl border px-3 py-2 flex items-start gap-2 text-xs leading-relaxed ${
                isAdmin
                  ? "bg-rose-50/90 border-rose-300 text-rose-950"
                  : "bg-amber-50/90 border-amber-300 text-amber-950"
              }`}
            >
              <AlertTriangle
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  isAdmin ? "text-rose-700" : "text-amber-700"
                }`}
                aria-hidden="true"
              />
              <div className="min-w-0 space-y-0.5">
                <p>
                  <strong>
                    {isAdmin
                      ? "Info Gangguan Terverifikasi:"
                      : `Info Warga (${lead.report_count}x):`}
                  </strong>{" "}
                  {lead.line_name} — {lead.issue_label}. {lead.summary_id}
                </p>
                {activeAlerts.length > 1 && (
                  <ul className="text-[11px] opacity-90 space-y-0.5 list-disc list-inside">
                    {activeAlerts.slice(1, 3).map((extra) => (
                      <li key={`${extra.source || "c"}-${extra.line_id}-${extra.issue_type}`}>
                        {extra.line_name}: {extra.issue_label} — {extra.summary_id}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          );
        })()}

        {nearbyWaterAlert?.hasAlert && nearbyWaterAlert.matches.length > 0 && (() => {
          const lead = nearbyWaterAlert.matches[0];
          const extraMatches = nearbyWaterAlert.matches.slice(1, 3);
          const statusLabel = formatStatusSiagaLabel(lead.statusSiaga);
          const isHighAlert =
            lead.statusSiaga === "siaga_1" || lead.statusSiaga === "siaga_2";
          return (
            <div
              role="status"
              aria-live="polite"
              className={`rounded-xl border px-3 py-2 flex items-start gap-2 text-xs leading-relaxed ${
                isHighAlert
                  ? "bg-orange-50/90 border-orange-300 text-orange-950"
                  : "bg-sky-50/90 border-sky-300 text-sky-950"
              }`}
            >
              <Waves
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  isHighAlert ? "text-orange-700" : "text-sky-700"
                }`}
                aria-hidden="true"
              />
              <div className="min-w-0 space-y-1">
                <p>
                  <strong>Info Pintu Air Terdekat:</strong> {lead.nama} (
                  <span className="tabular-nums">{formatKmId(lead.minDistanceKm)} km</span>
                  {lead.nearestPointLabel ? ` dari ${lead.nearestPointLabel}` : ""}) berstatus{" "}
                  <strong>{statusLabel}</strong> —{" "}
                  <span className="tabular-nums">{formatWaterCm(lead.tinggiCm)}</span> (ukur{" "}
                  <span className="tabular-nums">
                    {formatBanjirkuWib(lead.measuredAt, true)}
                  </span>
                  ).
                </p>
                {extraMatches.length > 0 && (
                  <p className="text-[11px] opacity-90">
                    Pos Siaga lain:{" "}
                    {extraMatches
                      .map((m) => `${m.nama} (${formatStatusSiagaLabel(m.statusSiaga)})`)
                      .join(" · ")}
                    {nearbyWaterAlert.matches.length > 3
                      ? ` +${nearbyWaterAlert.matches.length - 3} pos`
                      : ""}
                  </p>
                )}
                {nearbyWaterAlert.meta?.isStale && (
                  <p className="text-[11px] font-semibold text-amber-900">
                    Data pintu air mungkin usang.
                  </p>
                )}
              </div>
            </div>
          );
        })()}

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
              aria-label="Grafik proporsi waktu per tahap perjalanan"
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

        <div className="rounded-xl bg-white border border-slate-200 p-3 sm:p-3.5 space-y-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <span className="text-xs font-bold text-hud-navy">Diagram Jalur &amp; Stasiun</span>
            {focusedSegmentId ? (
              <button
                type="button"
                onClick={() => onFocusSegment?.(null)}
                className="px-2 py-0.5 rounded-full bg-hud-cyan-tint border border-sky-300 text-xs font-bold text-hud-cyan-deep hover:bg-hud-cyan hover:text-white transition-colors cursor-pointer"
              >
                Lihat seluruh rute
              </button>
            ) : (
              <span className="text-xs text-hud-muted">
                Ketuk jalur untuk lihat halte/stasiun dilewati &amp; sorot peta
              </span>
            )}
          </div>

          {option.direct_walk_only ? (
            <>
              <PlaceNodeRow code="A" badgeClass="bg-hud-cyan text-white" label={originLabel} />
              {(() => {
                const seg = streetBySlot["direct-walk"];
                const mins = Math.round(seg ? seg.duration_min : option.direct_walk_min ?? 1);
                const dist = formatDistance(seg ? seg.distance_m : option.direct_walk_m ?? 0);
                const focusSeg: MapFocusSegment = {
                  id: "direct-walk",
                  label: "Jalan kaki langsung",
                  color: "#0284c7",
                  dashed: true,
                  coordinates:
                    seg?.geometry && seg.geometry.length >= 2
                      ? seg.geometry
                      : [
                          [originCoords.lon, originCoords.lat],
                          [destCoords.lon, destCoords.lat],
                        ],
                };
                return (
                  <AccessConnectorRow
                    mins={mins}
                    isOjol={false}
                    isDirectWalk
                    title="Jalan kaki langsung"
                    distanceLabel={dist}
                    roadNames={seg?.street_names ?? []}
                    gmapsHref={buildGoogleMapsDirHref(originCoords, destCoords, false)}
                    isFocused={focusedSegmentId === focusSeg.id}
                    onFocus={() => toggleFocus(focusSeg)}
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
                const focusSeg: MapFocusSegment = {
                  id: "direct-ojol",
                  label: "Ojol langsung",
                  color: "#16a34a",
                  dashed: true,
                  coordinates:
                    seg?.geometry && seg.geometry.length >= 2
                      ? seg.geometry
                      : [
                          [originCoords.lon, originCoords.lat],
                          [destCoords.lon, destCoords.lat],
                        ],
                };
                return (
                  <AccessConnectorRow
                    mins={mins}
                    isOjol
                    title="Ojol langsung (estimasi)"
                    distanceLabel={dist}
                    roadNames={seg?.street_names ?? []}
                    gmapsHref={buildGoogleMapsDirHref(originCoords, destCoords, true)}
                    isFocused={focusedSegmentId === focusSeg.id}
                    onFocus={() => toggleFocus(focusSeg)}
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
                  const focusSeg: MapFocusSegment = {
                    id: "first-mile",
                    label: isOjol ? "Ojol ke halte" : "Jalan ke halte",
                    color: isOjol ? "#16a34a" : "#d97706",
                    dashed: true,
                    coordinates:
                      seg?.geometry && seg.geometry.length >= 2
                        ? seg.geometry
                        : [
                            [originCoords.lon, originCoords.lat],
                            [fm.stop.lon, fm.stop.lat],
                          ],
                  };
                  return (
                    <AccessConnectorRow
                      mins={mins}
                      isOjol={isOjol}
                      title={isOjol ? "Ojol ke halte (estimasi)" : "Jalan ke halte"}
                      distanceLabel={dist}
                      roadNames={seg?.street_names ?? []}
                      gmapsHref={buildGoogleMapsDirHref(
                        originCoords,
                        { lat: fm.stop.lat, lon: fm.stop.lon },
                        isOjol
                      )}
                      isFocused={focusedSegmentId === focusSeg.id}
                      onFocus={() => toggleFocus(focusSeg)}
                    />
                  );
                })()}

              {option.transit_route.legs.map((leg, legIdx) => {
                if (leg.kind === "transfer") {
                  const seg = streetBySlot[`transfer-${legIdx}`];
                  const mins = Math.round(seg ? seg.duration_min : leg.walk_min);
                  const dist = seg ? formatDistance(seg.distance_m) : `~${Math.round(leg.walk_min * 75)} m`;
                  const isCurated = seg?.source === "curated_skybridge";
                  const isBrtToBrt =
                    leg.from_stop_type === "brt" && leg.to_stop_type === "brt";
                  const tapOutRequired = isCurated
                    ? (seg?.tap_out_required ??
                      (seg?.connector_type
                        ? seg.connector_type !== "paid_jpo"
                        : !isBrtToBrt))
                    : true;
                  const connectorType = isCurated
                    ? (seg?.connector_type ??
                      (tapOutRequired ? "skybridge" : "paid_jpo"))
                    : null;
                  const bridgeLabel = !isCurated
                    ? null
                    : connectorType === "paid_jpo" && !tapOutRequired
                    ? "JPO / Skybridge BRT · Tanpa tap ulang"
                    : connectorType === "skybridge"
                    ? "Skybridge · Tap out & tap in"
                    : connectorType === "tunnel"
                    ? "Terowongan · Tap out & tap in"
                    : connectorType === "underground"
                    ? "Akses Bawah Tanah · Tap out & tap in"
                    : connectorType === "jpo"
                    ? "JPO · Tap out & tap in"
                    : "Penghubung · Tap out & tap in";
                  const tapNotice = !isCurated ? "Tap out & tap in" : null;
                  const roadNames = seg?.street_names ?? [];
                  const transferTitle = isCurated
                    ? `Pindah ke ${leg.to_name}`
                    : isBrtToBrt
                    ? `Keluar halte, pindah ke ${leg.to_name}`
                    : `Keluar & pindah ke ${leg.to_name}`;
                  const gmapsHref =
                    !isCurated && leg.coords.length >= 2
                      ? buildGoogleMapsDirHref(
                          { lat: leg.coords[0][0], lon: leg.coords[0][1] },
                          {
                            lat: leg.coords[leg.coords.length - 1][0],
                            lon: leg.coords[leg.coords.length - 1][1],
                          },
                          false
                        )
                      : null;
                  const hasResolvedGeometry = Boolean(
                    seg?.geometry && seg.geometry.length >= 2
                  );
                  const focusSeg: MapFocusSegment | null =
                    hasResolvedGeometry && seg
                      ? {
                          id: `transfer-${legIdx}`,
                          label: transferTitle,
                          color: isCurated ? "#0284c7" : "#d97706",
                          dashed: true,
                          coordinates: seg.geometry,
                        }
                      : null;
                  return (
                    <AccessConnectorRow
                      key={`transfer-${legIdx}`}
                      mins={mins}
                      isOjol={false}
                      bridgeLabel={bridgeLabel}
                      tapNotice={tapNotice}
                      title={transferTitle}
                      distanceLabel={dist}
                      roadNames={roadNames}
                      gmapsHref={gmapsHref}
                      isFocused={Boolean(focusSeg && focusedSegmentId === focusSeg.id)}
                      onFocus={focusSeg ? () => toggleFocus(focusSeg) : undefined}
                    />
                  );
                }

                const legColor = leg.color || "#0284c7";
                const rideMin = Math.max(1, Math.round(leg.ride_min));
                const isEstimated = leg.conf === "estimated";
                const rideFocusSeg: MapFocusSegment = {
                  id: `ride-${legIdx}`,
                  label:
                    leg.display_line_name ||
                    leg.line_name ||
                    formatModeLabel(leg.mode),
                  color: legColor,
                  dashed: false,
                  coordinates:
                    leg.geometry && leg.geometry.length >= 2
                      ? leg.geometry
                      : leg.coords.map(([lat, lon]) => [lon, lat] as [number, number]),
                };
                const isRideFocused = focusedSegmentId === rideFocusSeg.id;
                const altKey = `${selectedIdx}-${legIdx}`;
                const isAltsOpen = Boolean(expandedAltsLegs[altKey]);
                const passStops = leg.pass_stops ?? [];
                const hasPassStops = passStops.length > 0;
                const isStopsOpen = Boolean(expandedStopsLegs[altKey]);
                const stopUnit =
                  leg.mode === "krl" ||
                  leg.mode === "mrt" ||
                  leg.mode === "lrt_jakarta" ||
                  leg.mode === "lrt_jabodebek"
                    ? "stasiun"
                    : leg.mode === "tj" ||
                      leg.mode === "tj_non_brt" ||
                      leg.mode === "mikrotrans"
                    ? "halte"
                    : "perhentian";
                const handleRideCardActivate = () => {
                  if (hasPassStops) {
                    const nextOpen = !isStopsOpen;
                    setExpandedStopsLegs((prev) => ({
                      ...prev,
                      [altKey]: nextOpen,
                    }));
                    if (onFocusSegment) {
                      onFocusSegment(nextOpen ? rideFocusSeg : isRideFocused ? null : null);
                    }
                    return;
                  }
                  toggleFocus(rideFocusSeg);
                };
                return (
                  <React.Fragment key={`ride-${legIdx}`}>
                    <div className="grid grid-cols-[40px_18px_1fr] sm:grid-cols-[52px_22px_1fr] gap-x-1.5 sm:gap-x-2.5 items-center">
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

                    <div className="grid grid-cols-[40px_18px_1fr] sm:grid-cols-[52px_22px_1fr] gap-x-1.5 sm:gap-x-2.5 items-stretch">
                      <div className="text-right text-xs font-bold text-hud-navy tabular-nums self-center">
                        {rideMin} mnt
                      </div>
                      <div className="flex justify-center">
                        <div
                          style={{ backgroundColor: legColor }}
                          className={`w-1.5 flex-1 min-h-[32px] ${
                            isStopsOpen && hasPassStops ? "rounded-t-full" : "rounded-full"
                          }`}
                        />
                      </div>
                      <div className="py-1 min-w-0">
                        <div
                          role="button"
                          tabIndex={0}
                          aria-expanded={hasPassStops ? isStopsOpen : undefined}
                          aria-pressed={!hasPassStops ? isRideFocused : undefined}
                          onClick={handleRideCardActivate}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              handleRideCardActivate();
                            }
                          }}
                          title={
                            hasPassStops
                              ? "Klik untuk lihat daftar halte/stasiun yang dilewati & sorot di peta"
                              : "Klik untuk sorot jalur ini di peta"
                          }
                          className={`rounded-xl border px-3 py-2 space-y-1.5 cursor-pointer transition-colors ${
                            isRideFocused
                              ? "border-hud-cyan ring-2 ring-hud-cyan/30 bg-sky-50/70"
                              : "bg-hud-inset/80 border-slate-200 hover:border-hud-cyan/70"
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <RideLineBadges leg={leg} showAll />
                            {leg.alt_lines.length <= 1 && (() => {
                              const directionLabel = getSingleRouteDirection(leg);
                              return directionLabel ? (
                                <span className="text-xs font-semibold text-hud-navy leading-snug">
                                  {directionLabel}
                                </span>
                              ) : null;
                            })()}
                            {leg.alt_lines.length > 1 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedAltsLegs((prev) => ({
                                    ...prev,
                                    [altKey]: !prev[altKey],
                                  }));
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.stopPropagation();
                                  }
                                }}
                                aria-expanded={isAltsOpen}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-sky-200 text-xs font-semibold text-hud-cyan-deep hover:border-hud-cyan hover:bg-sky-50 transition-colors cursor-pointer tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hud-cyan"
                              >
                                Bisa salah satu ({leg.alt_lines.length} rute)
                                <ChevronDown
                                  className={`w-3 h-3 transition-transform ${
                                    isAltsOpen ? "rotate-180" : ""
                                  }`}
                                  aria-hidden="true"
                                />
                              </button>
                            )}
                          </div>

                          {leg.alt_lines.length > 1 && isAltsOpen && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              onKeyDown={(e) => e.stopPropagation()}
                              className="rounded-lg bg-white border border-slate-200 p-2 space-y-1.5"
                            >
                              <div className="text-[11px] font-semibold text-hud-muted">
                                Semua rute searah dari {leg.from_name} ke {leg.to_name}:
                              </div>
                              <ul className="space-y-1">
                                {leg.alt_lines.map((alt, ai) => {
                                  const isWidePill =
                                    alt.mode === "mikrotrans" || alt.code.length > 4;
                                  const bg =
                                    alt.color ||
                                    (alt.mode === "mikrotrans" ? "#00609C" : "#2F489C");
                                  const light = isLightHexColor(bg);
                                  const fg =
                                    alt.text_color || (light ? "#000000" : "#FFFFFF");
                                  return (
                                    <li
                                      key={alt.line_id + ai}
                                      className="flex items-center gap-2 text-xs text-hud-ink"
                                    >
                                      <span
                                        style={{ backgroundColor: bg, color: fg }}
                                        className={`inline-flex items-center justify-center h-[20px] text-[11px] font-extrabold leading-none shrink-0 ${
                                          isWidePill
                                            ? "px-1.5 rounded"
                                            : "min-w-[20px] px-1 rounded-full"
                                        } ${light ? "ring-1 ring-slate-900/60" : ""}`}
                                      >
                                        {alt.code}
                                      </span>
                                      <span className="min-w-0 truncate">
                                        {alt.line_name || alt.code}
                                      </span>
                                    </li>
                                  );
                                })}
                              </ul>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
                            {hasPassStops ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const nextOpen = !isStopsOpen;
                                  setExpandedStopsLegs((prev) => ({
                                    ...prev,
                                    [altKey]: nextOpen,
                                  }));
                                  if (nextOpen) {
                                    onFocusSegment?.(rideFocusSeg);
                                  }
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.stopPropagation();
                                  }
                                }}
                                aria-expanded={isStopsOpen}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hud-cyan ${
                                  isStopsOpen
                                    ? "bg-sky-50 border-hud-cyan text-[#0369a1]"
                                    : "bg-white border-sky-200 text-[#0369a1] hover:border-hud-cyan hover:bg-sky-50"
                                }`}
                              >
                                <span>
                                  {leg.stops_count} {stopUnit} ·{" "}
                                  {isStopsOpen ? "Sembunyikan" : "Lihat dilewati"}
                                </span>
                                <ChevronDown
                                  className={`w-3 h-3 transition-transform ${
                                    isStopsOpen ? "rotate-180" : ""
                                  }`}
                                  aria-hidden="true"
                                />
                              </button>
                            ) : (
                              <span className="px-2 py-0.5 rounded bg-white border border-slate-200 font-semibold text-hud-ink">
                                {leg.stops_count} {stopUnit}
                                {leg.stops_count <= 1 ? " · Langsung" : ""}
                              </span>
                            )}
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

                    {isStopsOpen && hasPassStops && (
                      <div
                        role="list"
                        aria-label={`Daftar ${stopUnit} yang dilewati dari ${leg.from_name} ke ${leg.to_name}`}
                      >
                        {passStops.map((stopName, sIdx) => (
                          <div
                            key={`${altKey}-stop-${sIdx}`}
                            role="listitem"
                            className="grid grid-cols-[40px_18px_1fr] sm:grid-cols-[52px_22px_1fr] gap-x-1.5 sm:gap-x-2.5 items-stretch"
                          >
                            <div className="text-right text-xs text-hud-muted/80 tabular-nums self-center pr-0.5">
                              {sIdx + 1}
                            </div>
                            <div className="relative flex items-center justify-center">
                              <div
                                style={{ backgroundColor: legColor }}
                                className={`absolute inset-y-0 w-1.5 ${
                                  sIdx === passStops.length - 1 ? "rounded-b-full" : ""
                                }`}
                                aria-hidden="true"
                              />
                              <span
                                style={{ borderColor: legColor }}
                                className="relative z-10 w-2.5 h-2.5 rounded-full bg-white border-2 shrink-0"
                                aria-hidden="true"
                              />
                            </div>
                            <div className="py-1 min-w-0 flex items-center">
                              <span className="text-xs font-medium text-hud-ink truncate">
                                {stopName}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="grid grid-cols-[40px_18px_1fr] sm:grid-cols-[52px_22px_1fr] gap-x-1.5 sm:gap-x-2.5 items-center">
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
                  const focusSeg: MapFocusSegment = {
                    id: "last-mile",
                    label: isOjol ? "Ojol ke tujuan" : "Jalan ke tujuan",
                    color: isOjol ? "#16a34a" : "#d97706",
                    dashed: true,
                    coordinates:
                      seg?.geometry && seg.geometry.length >= 2
                        ? seg.geometry
                        : [
                            [lm.stop.lon, lm.stop.lat],
                            [destCoords.lon, destCoords.lat],
                          ],
                  };
                  return (
                    <AccessConnectorRow
                      mins={mins}
                      isOjol={isOjol}
                      title={isOjol ? "Ojol ke tujuan (estimasi)" : "Jalan ke tujuan"}
                      distanceLabel={dist}
                      roadNames={seg?.street_names ?? []}
                      gmapsHref={buildGoogleMapsDirHref(
                        { lat: lm.stop.lat, lon: lm.stop.lon },
                        destCoords,
                        isOjol
                      )}
                      isFocused={focusedSegmentId === focusSeg.id}
                      onFocus={() => toggleFocus(focusSeg)}
                    />
                  );
                })()}

              <PlaceNodeRow code="B" badgeClass="bg-rose-600 text-white" label={destLabel} />
            </>
          )}
        </div>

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

          {fare.jaklingko_applied && (fare.jaklingko_cashback ?? 0) > 0 && (
            <div className="rounded-lg bg-amber-50/90 border border-amber-300 px-2.5 py-2 space-y-1 text-xs text-amber-950 leading-relaxed">
              <div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
                <span>
                  Potongan awal kartu:{" "}
                  <strong>
                    {formatRupiah(
                      fare.jaklingko_tap_deducted ?? fare.jaklingko_integrated_part
                    )}
                  </strong>{" "}
                  (tap-out moda lanjutan Rp0)
                </span>
                <span className="px-2 py-0.5 rounded-full bg-amber-200/80 border border-amber-400 font-extrabold text-amber-950">
                  Cashback {formatRupiah(fare.jaklingko_cashback ?? 0)}
                </span>
              </div>
              <p className="text-[11px] text-amber-900">
                Daftarkan kartu (KUE) di <strong>Aplikasi JakLingko</strong> agar cashback selisih
                tarif integrasi dapat di-cashout ke e-wallet.
              </p>
            </div>
          )}

          <div className="pt-1 border-t border-slate-200/80">
            <button
              type="button"
              onClick={openCardGuide}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-hud-cyan-deep hover:underline cursor-pointer"
            >
              <CreditCard className="w-3.5 h-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
              <span>Kartu apa saja yang bisa dipakai?</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
