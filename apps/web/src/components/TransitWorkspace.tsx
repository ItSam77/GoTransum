"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Bookmark,
  ChevronDown,
  Clock,
  History,
  Home,
  Info,
  List,
  Loader2,
  Map as MapIcon,
  PanelLeftOpen,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  fetchActiveCommunityAlerts,
  fetchAiExplainRoute,
  fetchMeta,
  fetchReverse,
  fetchRoutes,
  fetchStreetBatch,
} from "@/lib/api";
import { getJakartaNow, getJakartaTodayIso } from "@/lib/format";
import {
  buildRouteClientCacheKey,
  buildStreetBatchCacheKey,
  readRouteClientCache,
  readStreetBatchCache,
  writeRouteClientCache,
  writeStreetBatchCache,
} from "@/lib/route-cache";
import { preloadStopsIndex } from "@/lib/stops-index";
import {
  buildSavedRouteId,
  deleteOfflineRoute,
  loadLastRouteCache,
  loadSavedOfflineRoutes,
  saveLastRouteCache,
  saveOfflineRoute,
  type SavedOfflineRoute,
} from "@/lib/offline-routes";
import { usePwa } from "./PwaProvider";
import type {
  ActiveCommunityAlert,
  GeoPoint,
  MapFocusSegment,
  MetaResponse,
  RouteOption,
  RouteResponse,
  StreetJobInput,
  StreetSegmentResult,
} from "@/lib/types";
import { RouteComposer } from "./RouteComposer";
import { RouteCard } from "./RouteCard";
import { RouteDetailSheet } from "./RouteDetailSheet";
import { SchedulePickerModal } from "./SchedulePickerModal";
import { GoTransitMark, PreloaderOverlay, WelcomeModal } from "./WelcomeFlow";

const TransitMap = dynamic(() => import("./TransitMap"), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center bg-hud-ground text-xs font-bold text-hud-muted">
      Memuat peta interaktif Jabodetabek...
    </div>
  ),
});

export function TransitWorkspace() {
  const searchParams = useSearchParams();
  const { isOnline } = usePwa();
  const initialOrigin = useMemo<GeoPoint | null>(() => {
    const label = searchParams.get("origLabel");
    const lat = Number(searchParams.get("origLat"));
    const lon = Number(searchParams.get("origLon"));
    const stopId = searchParams.get("origStopId");
    if (label && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) > 0.01) {
      return { label, lat, lon, stop_id: stopId || null };
    }
    return null;
  }, [searchParams]);
  const initialDest = useMemo<GeoPoint | null>(() => {
    const label = searchParams.get("destLabel");
    const lat = Number(searchParams.get("destLat"));
    const lon = Number(searchParams.get("destLon"));
    const stopId = searchParams.get("destStopId");
    if (label && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) > 0.01) {
      return { label, lat, lon, stop_id: stopId || null };
    }
    return null;
  }, [searchParams]);
  const fromLandingParam = searchParams.get("fromLanding") === "1";

  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [mapReady, setMapReady] = useState(fromLandingParam);
  const [minSplashElapsed, setMinSplashElapsed] = useState(fromLandingParam);

  const [welcomeStep, setWelcomeStep] = useState<"dest" | "origin" | "done">(
    initialOrigin && initialDest ? "done" : initialDest ? "origin" : "dest"
  );
  const [manualComposerOpen, setManualComposerOpen] = useState(false);

  const [departTime, setDepartTime] = useState("10:00");
  const [dayType, setDayType] = useState("weekday");
  const [clockSynced, setClockSynced] = useState(false);
  const [isRealtimeClock, setIsRealtimeClock] = useState(true);
  const [liveClock, setLiveClock] = useState<{
    time: string;
    dayType: "weekday" | "saturday" | "sunday";
  } | null>(null);
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [selectedDateIso, setSelectedDateIso] = useState<string>(() => getJakartaTodayIso());
  const [selectedDateShortLabel, setSelectedDateShortLabel] = useState<string>("Hari ini");

  const [mobileSheetSnap, setMobileSheetSnap] = useState<"peek" | "half" | "full">("half");
  const [mobileSheetDragPx, setMobileSheetDragPx] = useState<number | null>(null);
  const mobileSheetSnapRef = useRef(mobileSheetSnap);
  mobileSheetSnapRef.current = mobileSheetSnap;

  const routeSheetRef = useRef<HTMLDivElement>(null);
  const routeSheetHeaderRef = useRef<HTMLDivElement>(null);
  const routeSheetPillRef = useRef<HTMLButtonElement>(null);
  const routeSheetScrollRef = useRef<HTMLDivElement>(null);
  const suppressSheetPillClickRef = useRef(false);
  const routeSheetDragRef = useRef({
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

  const [mobileEditing, setMobileEditing] = useState(false);
  const [hudExpanded, setHudExpanded] = useState(true);
  const [detailOpen, setDetailOpen] = useState(false);
  const [focusedSegment, setFocusedSegment] = useState<MapFocusSegment | null>(null);

  const [origin, setOrigin] = useState<GeoPoint | null>(initialOrigin);
  const [dest, setDest] = useState<GeoPoint | null>(initialDest);
  const [pickMode, setPickMode] = useState<"origin" | "dest" | null>(null);

  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [routeResp, setRouteResp] = useState<RouteResponse | null>(null);
  const [selectedRouteIdx, setSelectedRouteIdx] = useState(0);

  useEffect(() => {
    setFocusedSegment(null);
  }, [detailOpen, selectedRouteIdx, origin, dest]);

  useEffect(() => {
    if (origin && dest && routeResp && routeResp.routes.length > 0) {
      setMobileEditing(false);
    }
  }, [origin?.lat, origin?.lon, dest?.lat, dest?.lon, routeResp]);

  const [streetSegments, setStreetSegments] = useState<Record<string, StreetSegmentResult | null>>({});
  const [streetLoading, setStreetLoading] = useState(false);
  const [streetError, setStreetError] = useState<string | null>(null);
  const [boundaryWarning, setBoundaryWarning] = useState<string | null>(null);

  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);
  const [routeInsight, setRouteInsight] = useState<string | null>(null);
  const [communityAlerts, setCommunityAlerts] = useState<ActiveCommunityAlert[]>([]);
  const [savedRoutes, setSavedRoutes] = useState<SavedOfflineRoute[]>([]);
  const [lastCachedRoute, setLastCachedRoute] = useState<SavedOfflineRoute | null>(null);

  const routeAbortRef = useRef<AbortController | null>(null);
  const streetAbortRef = useRef<AbortController | null>(null);
  const insightAbortRef = useRef<AbortController | null>(null);
  const reverseAbortRef = useRef<{ origin?: AbortController; dest?: AbortController }>({});
  const skipNextRouteFetchRef = useRef(false);
  const detailOpenRef = useRef(detailOpen);
  detailOpenRef.current = detailOpen;
  const originRef = useRef<GeoPoint | null>(origin);
  originRef.current = origin;
  const destRef = useRef<GeoPoint | null>(dest);
  destRef.current = dest;
  const originLat = origin?.lat ?? null;
  const originLon = origin?.lon ?? null;
  const originStopId = origin?.stop_id ?? null;
  const destLat = dest?.lat ?? null;
  const destLon = dest?.lon ?? null;
  const destStopId = dest?.stop_id ?? null;

  const parseTimeMinutes = useCallback((hhmm: string) => {
    const [hStr, mStr] = hhmm.split(":");
    const h = Number(hStr);
    const m = Number(mStr);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return 600;
    return h * 60 + m;
  }, []);

  const refreshClockIfLive = useCallback(() => {
    if (!isRealtimeClock) return;
    const now = getJakartaNow();
    setLiveClock(now);
    setDepartTime(now.time);
    setDayType(now.dayType);
    setSelectedDateIso(getJakartaTodayIso());
    setSelectedDateShortLabel("Hari ini");
  }, [isRealtimeClock]);

  useEffect(() => {
    setSavedRoutes(loadSavedOfflineRoutes());
    setLastCachedRoute(loadLastRouteCache());
  }, []);

  useEffect(() => {
    const now = getJakartaNow();
    setLiveClock(now);
    setDepartTime(now.time);
    setDayType(now.dayType);
    setClockSynced(true);

    fetchMeta()
      .then((m) => setMeta(m))
      .catch(() => {});
    preloadStopsIndex().catch(() => {});

    let lastAlertFetchAt = 0;
    const refreshAlerts = (ignoreHidden = false) => {
      if (!ignoreHidden && typeof document !== "undefined" && document.hidden) return;
      lastAlertFetchAt = Date.now();
      fetchActiveCommunityAlerts()
        .then((res) => setCommunityAlerts(res.alerts))
        .catch(() => {});
    };
    refreshAlerts(true);
    const alertInterval = setInterval(() => refreshAlerts(false), 120_000);
    const onAlertsVisibility = () => {
      if (!document.hidden && Date.now() - lastAlertFetchAt > 60_000) {
        refreshAlerts(true);
      }
    };
    document.addEventListener("visibilitychange", onAlertsVisibility);

    let alreadyLoaded = fromLandingParam;
    try {
      if (sessionStorage.getItem("gotransit_loaded") === "1") {
        alreadyLoaded = true;
      } else {
        sessionStorage.setItem("gotransit_loaded", "1");
      }
    } catch {
    }

    if (alreadyLoaded) {
      setMapReady(true);
      setMinSplashElapsed(true);
      return () => {
        clearInterval(alertInterval);
        document.removeEventListener("visibilitychange", onAlertsVisibility);
      };
    }

    const minTimer = setTimeout(() => setMinSplashElapsed(true), 350);
    const safetyTimer = setTimeout(() => setMapReady(true), 1200);
    return () => {
      clearInterval(alertInterval);
      document.removeEventListener("visibilitychange", onAlertsVisibility);
      clearTimeout(minTimer);
      clearTimeout(safetyTimer);
    };
  }, [fromLandingParam]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPickMode(null);
        setDetailOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!isRealtimeClock) return;
    const syncLive = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      const now = getJakartaNow();
      setLiveClock(now);
      setSelectedDateIso(getJakartaTodayIso());
      setSelectedDateShortLabel("Hari ini");
      setDayType((prevDay) => (prevDay !== now.dayType ? now.dayType : prevDay));
      if (!detailOpenRef.current) {
        setDepartTime((prevTime) => {
          const prevM = parseTimeMinutes(prevTime);
          const nowM = parseTimeMinutes(now.time);
          const diff = Math.min(Math.abs(nowM - prevM), 1440 - Math.abs(nowM - prevM));
          return diff >= 5 ? now.time : prevTime;
        });
      }
    };
    const id = setInterval(syncLive, 15_000);
    document.addEventListener("visibilitychange", syncLive);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", syncLive);
    };
  }, [isRealtimeClock, parseTimeMinutes]);

  useEffect(() => {
    if (!clockSynced) return;
    const curOrigin = originRef.current;
    const curDest = destRef.current;
    if (!curOrigin || !curDest) {
      routeAbortRef.current?.abort();
      setRouteResp(null);
      setRouteError(null);
      setStreetSegments({});
      return;
    }

    if (skipNextRouteFetchRef.current) {
      skipNextRouteFetchRef.current = false;
      return;
    }

    routeAbortRef.current?.abort();
    const routeCacheKey = buildRouteClientCacheKey({
      origin: curOrigin,
      dest: curDest,
      departTime,
      dayType,
      excludeMikrotrans: false,
      maxRoutes: 3,
    });
    const cachedResp = readRouteClientCache(routeCacheKey);
    if (cachedResp) {
      setRouteResp(cachedResp);
      setLastLatencyMs(0);
      setRouteLoading(false);
      setRouteError(null);
      setSelectedRouteIdx((idx) => (idx >= cachedResp.routes.length ? 0 : idx));
      return;
    }

    const controller = new AbortController();
    routeAbortRef.current = controller;
    setRouteLoading(true);
    setRouteError(null);

    fetchRoutes(
      {
        origin: curOrigin,
        dest: curDest,
        depart_time: departTime,
        day_type: dayType,
        period: "auto",
        use_integration: true,
        prefer_ojol_short_walk: false,
        exclude_mikrotrans: false,
        max_routes: 3,
      },
      controller.signal
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        writeRouteClientCache(routeCacheKey, res);
        setRouteResp(res);
        setLastLatencyMs(res.latency_ms);
        setSelectedRouteIdx((idx) => (idx >= res.routes.length ? 0 : idx));
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setRouteError(err instanceof Error ? err.message : "Gagal menghitung rute.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setRouteLoading(false);
      });
  }, [clockSynced, originLat, originLon, originStopId, destLat, destLon, destStopId, departTime, dayType]);

  useEffect(() => {
    insightAbortRef.current?.abort();
    if (process.env.NEXT_PUBLIC_ENABLE_AI !== "true") {
      setRouteInsight(null);
      return;
    }
    if (!routeResp || routeResp.routes.length < 2 || !origin || !dest) {
      setRouteInsight(null);
      return;
    }
    const controller = new AbortController();
    insightAbortRef.current = controller;
    setRouteInsight(null);
    fetchAiExplainRoute(
      {
        origin_label: origin.label,
        dest_label: dest.label,
        period: routeResp.period,
        depart_time: routeResp.depart_time,
        routes: routeResp.routes.slice(0, 4).map((r) => ({
          signature: r.signature,
          total_low: r.total_low,
          total_high: r.total_high,
          fare_low: r.fare.total_low,
          fare_high: r.fare.total_high,
          transfers: r.transit_route.transfers,
          modes: r.transit_route.legs
            .filter((l) => l.kind === "ride" && l.mode)
            .map((l) => l.mode as string),
          tags: r.tags,
        })),
      },
      controller.signal
    )
      .then((res) => {
        if (!controller.signal.aborted && res.summary) {
          setRouteInsight(res.summary);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [routeResp, origin, dest]);

  const activeRoute: RouteOption | null = useMemo(() => {
    if (!routeResp || routeResp.routes.length === 0) return null;
    return routeResp.routes[selectedRouteIdx] ?? routeResp.routes[0];
  }, [routeResp, selectedRouteIdx]);

  const activeSavedId = useMemo(() => {
    if (!origin || !dest || !activeRoute) return null;
    return buildSavedRouteId(origin, dest, activeRoute.signature);
  }, [origin, dest, activeRoute]);

  const isActiveSavedOffline = useMemo(() => {
    if (!activeSavedId) return false;
    return savedRoutes.some((r) => r.id === activeSavedId);
  }, [activeSavedId, savedRoutes]);

  useEffect(() => {
    if (!origin || !dest || !routeResp || routeResp.routes.length === 0 || !activeRoute) {
      return;
    }
    const entry: SavedOfflineRoute = {
      id: buildSavedRouteId(origin, dest, activeRoute.signature),
      savedAt: new Date().toISOString(),
      origin,
      dest,
      departTime,
      dayType,
      routeResp,
      selectedIdx: selectedRouteIdx,
      streetSegments,
    };
    saveLastRouteCache(entry);
    setLastCachedRoute(entry);
  }, [origin, dest, routeResp, activeRoute, departTime, dayType, selectedRouteIdx, streetSegments]);

  const handleToggleSaveOffline = useCallback(() => {
    if (!origin || !dest || !routeResp || !activeRoute || !activeSavedId) return;
    if (savedRoutes.some((r) => r.id === activeSavedId)) {
      setSavedRoutes(deleteOfflineRoute(activeSavedId));
      return;
    }
    const entry: SavedOfflineRoute = {
      id: activeSavedId,
      savedAt: new Date().toISOString(),
      origin,
      dest,
      departTime,
      dayType,
      routeResp,
      selectedIdx: selectedRouteIdx,
      streetSegments,
    };
    setSavedRoutes(saveOfflineRoute(entry));
  }, [
    origin,
    dest,
    routeResp,
    activeRoute,
    activeSavedId,
    savedRoutes,
    departTime,
    dayType,
    selectedRouteIdx,
    streetSegments,
  ]);

  const handleOpenSavedRoute = useCallback((entry: SavedOfflineRoute) => {
    skipNextRouteFetchRef.current = true;
    setIsRealtimeClock(false);
    setBoundaryWarning(null);
    setRouteError(null);
    setOrigin(entry.origin);
    setDest(entry.dest);
    setDepartTime(entry.departTime);
    setDayType(entry.dayType);
    setRouteResp(entry.routeResp);
    setSelectedRouteIdx(entry.selectedIdx);
    setStreetSegments(entry.streetSegments || {});
    setWelcomeStep("done");
    setMobileEditing(false);
    setDetailOpen(true);
  }, []);

  const handleDeleteSavedRoute = useCallback((id: string) => {
    setSavedRoutes(deleteOfflineRoute(id));
  }, []);

  const runStreetJobs = useCallback(async (jobs: StreetJobInput[]) => {
    streetAbortRef.current?.abort();
    setStreetError(null);
    if (jobs.length === 0) {
      setStreetSegments({});
      setStreetLoading(false);
      return;
    }
    const streetCacheKey = buildStreetBatchCacheKey(jobs);
    const cachedStreet = readStreetBatchCache(streetCacheKey);
    if (cachedStreet) {
      setStreetSegments(cachedStreet);
      setStreetLoading(false);
      return;
    }
    const controller = new AbortController();
    streetAbortRef.current = controller;
    const statusTimer = setTimeout(() => {
      if (!controller.signal.aborted) setStreetLoading(true);
    }, 80);

    try {
      const resp = await fetchStreetBatch(jobs, controller.signal);
      if (controller.signal.aborted) return;
      const map: Record<string, StreetSegmentResult | null> = {};
      let missing = 0;
      resp.results.forEach((seg, idx) => {
        const slot = jobs[idx]?.slot || `job-${idx}`;
        map[slot] = seg;
        if (!seg) missing += 1;
      });
      if (missing === 0) {
        writeStreetBatchCache(streetCacheKey, map);
      }
      setStreetSegments(map);
      if (missing > 0) {
        setStreetError("Gagal memuat sebagian jalur jalan kaki/ojol — jalur lurus disembunyikan.");
      }
    } catch {
      if (!controller.signal.aborted) {
        setStreetSegments({});
        setStreetError("Gagal memuat jalur jalan dari server.");
      }
    } finally {
      clearTimeout(statusTimer);
      if (!controller.signal.aborted) setStreetLoading(false);
    }
  }, []);

  useEffect(() => {
    const curOrigin = originRef.current;
    const curDest = destRef.current;
    if (!activeRoute || !curOrigin || !curDest) {
      setStreetSegments({});
      setStreetLoading(false);
      return;
    }
    const jobs: StreetJobInput[] = [];
    if (activeRoute.direct_walk_only) {
      jobs.push({
        slot: "direct-walk",
        from: { lat: curOrigin.lat, lon: curOrigin.lon },
        to: { lat: curDest.lat, lon: curDest.lon },
        profile: "walk",
      });
    } else if (activeRoute.direct_ojol_only) {
      jobs.push({
        slot: "direct-ojol",
        from: { lat: curOrigin.lat, lon: curOrigin.lon },
        to: { lat: curDest.lat, lon: curDest.lon },
        profile: "ojol",
      });
    } else {
      if (activeRoute.first_mile && activeRoute.first_mile.mode !== "none") {
        jobs.push({
          slot: "first-mile",
          from: { lat: curOrigin.lat, lon: curOrigin.lon },
          to: {
            lat: activeRoute.first_mile.stop.lat,
            lon: activeRoute.first_mile.stop.lon,
          },
          profile: activeRoute.first_mile.mode === "ojol" ? "ojol" : "walk",
        });
      }
      activeRoute.transit_route.legs.forEach((leg, legIdx) => {
        if (leg.kind === "transfer" && leg.coords.length >= 2) {
          jobs.push({
            slot: `transfer-${legIdx}`,
            from: { lat: leg.coords[0][0], lon: leg.coords[0][1] },
            to: {
              lat: leg.coords[leg.coords.length - 1][0],
              lon: leg.coords[leg.coords.length - 1][1],
            },
            profile: "transfer",
            transfer_key:
              leg.from_stop_id && leg.to_stop_id
                ? `${leg.from_stop_id}|${leg.to_stop_id}`
                : null,
          });
        }
      });
      if (activeRoute.last_mile && activeRoute.last_mile.mode !== "none") {
        jobs.push({
          slot: "last-mile",
          from: {
            lat: activeRoute.last_mile.stop.lat,
            lon: activeRoute.last_mile.stop.lon,
          },
          to: { lat: curDest.lat, lon: curDest.lon },
          profile: activeRoute.last_mile.mode === "ojol" ? "ojol" : "walk",
        });
      }
    }
    runStreetJobs(jobs);
  }, [activeRoute, originLat, originLon, destLat, destLon, runStreetJobs]);

  const setPointWithReverse = useCallback(
    (which: "origin" | "dest", lat: number, lon: number): boolean => {
      const inBbox =
        lat >= -6.68 && lat <= -5.98 && lon >= 106.18 && lon <= 107.24;
      if (!inBbox) {
        setBoundaryWarning(
          "Lokasi di luar jangkauan layanan GoTransum. Batas akses hanya sampai ujung KRL & Jabodetabek (Rangkasbitung, Tangerang, Bogor/Nambo, hingga Cikarang)."
        );
        return false;
      }

      const prevPoint = which === "origin" ? origin : dest;
      const setter = which === "origin" ? setOrigin : setDest;
      setBoundaryWarning(null);

      const initial: GeoPoint = {
        label: `Pin (${lat.toFixed(4)}, ${lon.toFixed(4)})`,
        lat,
        lon,
        stop_id: null,
      };
      setter(initial);
      setSelectedRouteIdx(0);
      setDetailOpen(false);

      reverseAbortRef.current[which]?.abort();
      const revController = new AbortController();
      reverseAbortRef.current[which] = revController;

      fetchReverse(lat, lon, revController.signal)
        .then((res) => {
          if (revController.signal.aborted) return;
          setter((prev) =>
            prev && prev.lat === lat && prev.lon === lon ? { ...prev, label: res.label } : prev
          );
        })
        .catch((err) => {
          if (revController.signal.aborted) return;
          const msg = err instanceof Error ? err.message : "";
          if (msg.includes("luar jangkauan") || msg.includes("Batas")) {
            setter((prev) =>
              prev && prev.lat === lat && prev.lon === lon ? prevPoint : prev
            );
            setBoundaryWarning(msg);
          }
        });
      return true;
    },
    [origin, dest]
  );

  useEffect(() => {
    if (!boundaryWarning) return;
    const t = setTimeout(() => setBoundaryWarning(null), 6500);
    return () => clearTimeout(t);
  }, [boundaryWarning]);

  const handleRestartWelcome = () => {
    setPickMode(null);
    setOrigin(null);
    setDest(null);
    setSelectedRouteIdx(0);
    setDetailOpen(false);
    setManualComposerOpen(false);
    setWelcomeStep("dest");
  };

  const statusMessage = useMemo(() => {
    if (routeLoading) return "Mencari rute terbaik untuk perjalananmu...";
    const stopCountFmt = meta ? meta.stops_count.toLocaleString("id-ID") : "7.462";
    if (origin && dest) return `${origin.label} → ${dest.label}`;
    if (dest) return `Tujuan: ${dest.label} · pilih lokasi awal`;
    if (origin) return `Asal: ${origin.label} · pilih tujuan`;
    return `Siap · ${stopCountFmt} stasiun & halte Jabodetabek`;
  }, [routeLoading, meta, origin, dest]);

  const preloaderVisible = !(mapReady && minSplashElapsed);
  const showPanel = welcomeStep === "done" && (Boolean(origin) || Boolean(dest) || manualComposerOpen);
  const showDetailSheet =
    detailOpen &&
    showPanel &&
    !pickMode &&
    Boolean(activeRoute && routeResp && origin && dest);
  const showFloatingSearchPill = welcomeStep === "done" && !showPanel && !pickMode;

  useEffect(() => {
    const sheet = routeSheetRef.current;
    if (!sheet) return;

    const getSnapHeights = (vh: number) => ({
      peek: 76,
      half: Math.round(vh * 0.46),
      full: Math.round(vh * 0.78),
    });

    const onTouchStart = (e: TouchEvent) => {
      if (window.innerWidth >= 768) return;
      const touch = e.touches[0];
      if (!touch) return;
      const target = e.target as HTMLElement | null;
      const inHeader = Boolean(
        routeSheetHeaderRef.current && target && routeSheetHeaderRef.current.contains(target)
      );
      const onPill = Boolean(
        routeSheetPillRef.current && target && routeSheetPillRef.current.contains(target)
      );
      const onActionBtn = Boolean(!onPill && target && target.closest("button, a"));
      const rect = sheet.getBoundingClientRect();
      routeSheetDragRef.current = {
        active: true,
        decided: inHeader && !onActionBtn,
        mode: inHeader && !onActionBtn ? "sheet" : "none",
        startY: touch.clientY,
        startHeight: rect.height,
        startScrollTop: routeSheetScrollRef.current?.scrollTop ?? 0,
        fromHeader: inHeader,
        lastY: touch.clientY,
        lastTime: performance.now(),
        velocityY: 0,
        latestHeight: rect.height,
        didMove: false,
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      const st = routeSheetDragRef.current;
      if (!st.active || window.innerWidth >= 768) return;
      const touch = e.touches[0];
      if (!touch) return;
      const deltaY = touch.clientY - st.startY;
      if (Math.abs(deltaY) > 4) st.didMove = true;

      if (!st.decided) {
        if (Math.abs(deltaY) < 5) return;
        st.decided = true;
        if (st.fromHeader) {
          st.mode = "sheet";
        } else {
          const scrollTop = routeSheetScrollRef.current?.scrollTop ?? st.startScrollTop;
          if (mobileSheetSnapRef.current !== "full" && deltaY < 0) {
            st.mode = "sheet";
          } else if (
            mobileSheetSnapRef.current !== "peek" &&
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

      if (st.mode !== "sheet") return;
      if (e.cancelable) e.preventDefault();

      const vh = window.innerHeight || 800;
      const rawH = st.startHeight - deltaY;
      const clamped = Math.max(72, Math.min(Math.round(vh * 0.8), rawH));
      const now = performance.now();
      const dt = Math.max(1, now - st.lastTime);
      st.velocityY = (touch.clientY - st.lastY) / dt;
      st.lastY = touch.clientY;
      st.lastTime = now;
      st.latestHeight = clamped;
      setMobileSheetDragPx(Math.round(clamped));
    };

    const onTouchEnd = () => {
      const st = routeSheetDragRef.current;
      if (!st.active) return;
      const wasSheet = st.mode === "sheet" && st.didMove;
      const latestHeight = st.latestHeight;
      const velocityY = st.velocityY;
      st.active = false;
      st.mode = "none";

      if (wasSheet && latestHeight > 0 && typeof window !== "undefined") {
        suppressSheetPillClickRef.current = true;
        setTimeout(() => {
          suppressSheetPillClickRef.current = false;
        }, 150);
        const vh = window.innerHeight || 800;
        const snaps = getSnapHeights(vh);
        const cur = mobileSheetSnapRef.current;
        let nextSnap: "peek" | "half" | "full" = cur;
        if (velocityY < -0.45) {
          nextSnap = cur === "peek" ? "half" : "full";
        } else if (velocityY > 0.45) {
          nextSnap = cur === "full" ? "half" : "peek";
        } else {
          const dPeek = Math.abs(latestHeight - snaps.peek);
          const dHalf = Math.abs(latestHeight - snaps.half);
          const dFull = Math.abs(latestHeight - snaps.full);
          nextSnap = dPeek <= dHalf && dPeek <= dFull ? "peek" : dHalf <= dFull ? "half" : "full";
        }
        setMobileSheetSnap(nextSnap);
      }
      setMobileSheetDragPx(null);
    };

    const onResize = () => {
      if (window.innerWidth >= 768) {
        setMobileSheetDragPx(null);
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
  }, [showPanel, pickMode, showDetailSheet]);

  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-hud-ground">
      <main aria-label="Peta interaktif jaringan transit GoTransum" className="fixed inset-0 w-screen h-dvh">
        <TransitMap
          origin={origin}
          dest={dest}
          pickMode={pickMode}
          activeRoute={activeRoute}
          streetSegments={streetSegments}
          streetLoading={streetLoading}
          streetError={streetError}
          boundaryWarning={boundaryWarning}
          mobileActive={mobileSheetSnap === "peek" || !showPanel}
          hudExpanded={showPanel && hudExpanded && !showDetailSheet}
          detailOpen={showDetailSheet}
          focusedSegment={showDetailSheet ? focusedSegment : null}
          onMapReady={() => setMapReady(true)}
          onCancelPick={() => setPickMode(null)}
          onMapPick={(mode, lat, lon) => {
            const accepted = setPointWithReverse(mode, lat, lon);
            if (!accepted) return;
            refreshClockIfLive();
            setPickMode(null);
            setDetailOpen(false);
            if (mode === "dest") {
              if (welcomeStep === "dest" && !origin) {
                setWelcomeStep("origin");
              } else {
                setWelcomeStep("done");
                setHudExpanded(true);
                setMobileSheetSnap("half");
              }
            } else {
              setWelcomeStep("done");
              setHudExpanded(true);
              setMobileSheetSnap("half");
            }
          }}
          onCustomPinMoved={(which, lat, lon) => {
            setPointWithReverse(which, lat, lon);
          }}
          onStopSelectAsPoint={(which, pt) => {
            refreshClockIfLive();
            setWelcomeStep("done");
            setManualComposerOpen(true);
            setHudExpanded(true);
            setDetailOpen(false);
            setMobileSheetSnap("half");
            if (which === "origin") setOrigin(pt);
            else setDest(pt);
          }}
        />
      </main>

      <PreloaderOverlay visible={preloaderVisible} stopsCount={meta?.stops_count ?? null} />

      {routeLoading &&
        !preloaderVisible &&
        !pickMode &&
        (mobileSheetSnap === "peek" || !hudExpanded) && (
          <div
            role="status"
            aria-live="polite"
            className="fixed top-3 left-1/2 -translate-x-1/2 z-30 rounded-full bg-white/95 backdrop-blur-md border border-hud-border shadow-lg px-3.5 py-2 flex items-center gap-2 text-xs font-bold text-hud-navy"
          >
            <GoTransitMark className="w-5 h-5 shrink-0" />
            <Loader2 className="w-3.5 h-3.5 animate-spin text-hud-cyan shrink-0" aria-hidden="true" />
            <span>Memproses rute...</span>
          </div>
        )}

      {!preloaderVisible && welcomeStep !== "done" && !pickMode && (
        <WelcomeModal
          step={welcomeStep}
          dest={dest}
          onSelectDest={(pt) => {
            refreshClockIfLive();
            setSelectedRouteIdx(0);
            setDetailOpen(false);
            setDest(pt);
            if (origin) {
              setWelcomeStep("done");
              setHudExpanded(true);
              setMobileSheetSnap("half");
            } else {
              setWelcomeStep("origin");
            }
          }}
          onSelectOrigin={(pt) => {
            refreshClockIfLive();
            setSelectedRouteIdx(0);
            setDetailOpen(false);
            setOrigin(pt);
            setWelcomeStep("done");
            setHudExpanded(true);
            setMobileSheetSnap("half");
          }}
          onPickOnMap={(which) => {
            setPickMode(which);
          }}
          onBackToDest={() => setWelcomeStep("dest")}
          onSkipToMap={() => {
            setWelcomeStep("done");
            setManualComposerOpen(false);
          }}
        />
      )}

      {showFloatingSearchPill && (
        <div className="flex fixed top-2.5 left-2.5 right-2.5 md:top-3 md:left-3 md:right-auto md:w-[448px] z-20 items-center gap-2">
          <Link
            href="/"
            title="Kembali ke Beranda & Berita GoTransum"
            aria-label="Kembali ke Beranda"
            className="maps-surface rounded-full p-2.5 text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep transition-colors shrink-0"
          >
            <Home className="w-4 h-4" aria-hidden="true" />
          </Link>

          <button
            type="button"
            onClick={() => setWelcomeStep("dest")}
            className="flex-1 maps-surface rounded-full px-3 sm:px-3.5 py-2 flex items-center gap-2 sm:gap-2.5 text-left hover:border-hud-cyan transition-colors cursor-pointer min-w-0"
          >
            <GoTransitMark className="w-6 h-6 shrink-0" />
            <span className="text-xs sm:text-[0.8125rem] font-semibold text-hud-muted truncate flex-1">
              Mau ke mana? Cari di GoTransum...
            </span>
            <Search className="w-4 h-4 text-hud-cyan shrink-0" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => {
              setManualComposerOpen(true);
              setHudExpanded(true);
              setMobileSheetSnap("half");
            }}
            title="Buka panel input Asal & Tujuan"
            aria-label="Buka panel rute A ke B"
            className="maps-surface rounded-full p-2.5 text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep transition-colors cursor-pointer shrink-0"
          >
            <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {showPanel && !hudExpanded && !showDetailSheet && (
        <button
          type="button"
          onClick={() => setHudExpanded(true)}
          className="hidden md:inline-flex fixed top-3 left-3 z-20 maps-surface rounded-xl items-center gap-2 px-3.5 py-2 text-xs font-display font-bold text-hud-navy cursor-pointer hover:border-hud-cyan hover:text-hud-cyan-deep transition-colors"
        >
          <PanelLeftOpen className="w-4 h-4 text-hud-cyan shrink-0" aria-hidden="true" />
          <span>Buka Panel Rute</span>
        </button>
      )}

      {showPanel && !pickMode && !showDetailSheet && (
        <aside
          aria-label="Panel navigasi dan rekomendasi rute GoTransum"
          className={`fixed inset-0 pointer-events-none z-[25] flex md:inset-auto md:left-3 md:w-[412px] md:top-3 md:bottom-3 md:z-20 md:flex-col md:gap-2.5 ${
            hudExpanded ? "md:flex" : "md:hidden"
          }`}
        >
          <div className="fixed top-2.5 left-2.5 right-2.5 z-30 pointer-events-auto block md:static md:inset-auto md:z-auto">
            <RouteComposer
              origin={origin}
              dest={dest}
              pickMode={pickMode}
              statusMessage={statusMessage}
              isBusy={routeLoading}
              latencyMs={lastLatencyMs}
              onSelectOrigin={(pt) => {
                refreshClockIfLive();
                setPickMode(null);
                setSelectedRouteIdx(0);
                setDetailOpen(false);
                setOrigin(pt);
              }}
              onSelectDest={(pt) => {
                refreshClockIfLive();
                setPickMode(null);
                setSelectedRouteIdx(0);
                setDetailOpen(false);
                setDest(pt);
              }}
              onClearOrigin={() => {
                setDetailOpen(false);
                setOrigin(null);
              }}
              onClearDest={() => {
                setDetailOpen(false);
                setDest(null);
              }}
              onSwap={() => {
                if (!origin && !dest) return;
                refreshClockIfLive();
                setSelectedRouteIdx(0);
                setDetailOpen(false);
                const tmp = origin;
                setOrigin(dest);
                setDest(tmp);
              }}
              onResetAll={() => {
                setPickMode(null);
                setOrigin(null);
                setDest(null);
                setSelectedRouteIdx(0);
                setDetailOpen(false);
                setManualComposerOpen(false);
              }}
              onTogglePinMode={(which) => {
                setPickMode(pickMode === which ? null : which);
              }}
              onRestartWelcome={handleRestartWelcome}
              onCollapseHud={() => setHudExpanded(false)}
              hasRoutes={Boolean(routeResp && routeResp.routes.length > 0)}
              mobileEditing={mobileEditing}
              onMobileEditingChange={setMobileEditing}
            />
          </div>

          <div
            ref={routeSheetRef}
            style={
              mobileSheetDragPx !== null ? { height: `${mobileSheetDragPx}px` } : undefined
            }
            className={`fixed inset-x-0 bottom-0 ${
              mobileSheetDragPx !== null
                ? ""
                : `transition-[height] duration-200 ease-out motion-reduce:transition-none ${
                    mobileSheetSnap === "peek"
                      ? "h-[calc(76px+env(safe-area-inset-bottom))]"
                      : mobileSheetSnap === "full"
                      ? "h-[78dvh]"
                      : "h-[46dvh]"
                  }`
            } rounded-t-2xl border-t border-slate-200 bg-[#f4f8fc]/98 backdrop-blur-md shadow-[0_-12px_32px_-12px_rgba(15,23,42,0.22)] pointer-events-auto z-[25] md:static md:inset-auto md:h-auto md:flex-1 md:min-h-0 md:rounded-none md:border-t-0 md:bg-transparent md:backdrop-blur-none md:shadow-none md:p-0 md:z-auto md:transition-none flex-col ${
              !mobileEditing ? "flex" : "hidden md:flex"
            }`}
          >
            <div
              ref={routeSheetHeaderRef}
              className="md:hidden shrink-0 pt-2 pb-2 px-3.5 border-b border-slate-200/80 bg-white/95 rounded-t-2xl select-none touch-none"
            >
              <button
                ref={routeSheetPillRef}
                type="button"
                aria-label={
                  mobileSheetSnap === "peek"
                    ? "Tampilkan daftar rute"
                    : mobileSheetSnap === "half"
                    ? "Perluas daftar rute"
                    : "Perkecil daftar rute"
                }
                onClick={() => {
                  if (suppressSheetPillClickRef.current) return;
                  setMobileSheetSnap((cur) =>
                    cur === "peek" ? "half" : cur === "half" ? "full" : "half"
                  );
                }}
                className="mx-auto mb-2 block h-1.5 w-10 rounded-full bg-slate-300 hover:bg-slate-400 cursor-pointer"
              />

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setScheduleModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-[#eef6fd] border border-[#cde3f6] text-xs font-bold text-[#0f172a] hover:border-[#0284c7] cursor-pointer min-w-0 flex-1 max-w-[62%] transition-colors tabular-nums"
                >
                  <Clock className="w-3.5 h-3.5 text-[#0284c7] shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {isRealtimeClock
                      ? "Berangkat sekarang"
                      : `${selectedDateShortLabel}, ${departTime}`}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-[#475569] shrink-0" aria-hidden="true" />
                </button>

                <div
                  role="group"
                  aria-label="Tampilan peta atau daftar rute"
                  className="inline-flex items-center p-0.5 rounded-full bg-[#eef3f8] border border-slate-200 shrink-0"
                >
                  <button
                    type="button"
                    aria-pressed={mobileSheetSnap === "peek"}
                    onClick={() => setMobileSheetSnap("peek")}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold cursor-pointer transition-colors ${
                      mobileSheetSnap === "peek"
                        ? "bg-[#0369a1] text-white shadow-xs"
                        : "text-[#42546e] hover:text-[#111c33]"
                    }`}
                  >
                    <MapIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Peta</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={mobileSheetSnap !== "peek"}
                    onClick={() =>
                      setMobileSheetSnap((cur) => (cur === "peek" ? "half" : cur))
                    }
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold cursor-pointer transition-colors ${
                      mobileSheetSnap !== "peek"
                        ? "bg-[#0369a1] text-white shadow-xs"
                        : "text-[#42546e] hover:text-[#111c33]"
                    }`}
                  >
                    <List className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Rute</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="hidden md:flex maps-surface rounded-xl px-3 py-2 mb-2 items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setScheduleModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#eef6fd] border border-[#cde3f6] text-xs font-bold text-[#0f172a] hover:border-[#0284c7] cursor-pointer min-w-0 transition-colors tabular-nums"
              >
                <Clock className="w-3.5 h-3.5 text-[#0284c7] shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {isRealtimeClock
                    ? "Berangkat sekarang"
                    : `Berangkat ${selectedDateShortLabel}, ${departTime}`}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-[#475569] shrink-0" aria-hidden="true" />
              </button>
            </div>

            <div
              ref={routeSheetScrollRef}
              className={`flex-1 min-h-0 overflow-y-auto slim-scroll space-y-2 px-3 pt-2.5 pb-[calc(1rem+env(safe-area-inset-bottom))] md:p-0 md:pr-0.5 ${
                mobileSheetSnap === "peek" && mobileSheetDragPx === null ? "hidden md:block" : "block"
              }`}
            >
            {!origin || !dest ? (
              <div className="space-y-2.5">
                <div className="maps-surface rounded-2xl p-4 text-[0.8125rem] text-hud-muted space-y-2">
                  <strong className="font-display block text-sm text-hud-navy">
                    Lengkapi titik asal dan tujuan
                  </strong>
                  <p>
                    Ketik alamat, pilih stasiun/halte, atau klik tombol <strong>Pin A / Pin B</strong>{" "}
                    untuk menentukan lokasi langsung di peta.
                  </p>
                </div>

                {(savedRoutes.length > 0 || lastCachedRoute) && (
                  <div className="maps-surface rounded-2xl p-3.5 space-y-2.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-hud-navy">
                      <Bookmark className="w-3.5 h-3.5 text-[#0369a1] shrink-0" aria-hidden="true" />
                      <span>Rute Tersimpan Offline</span>
                    </div>

                    {lastCachedRoute &&
                      !savedRoutes.some((r) => r.id === lastCachedRoute.id) && (
                        <button
                          type="button"
                          onClick={() => handleOpenSavedRoute(lastCachedRoute)}
                          className="w-full text-left rounded-xl bg-sky-50/90 hover:bg-sky-100 border border-sky-200 px-3 py-2 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-[11px] font-bold text-[#0369a1] flex items-center gap-1">
                              <History className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span>Rute Terakhir Dicari</span>
                            </div>
                            <div className="text-xs font-semibold text-hud-navy truncate flex items-center gap-1">
                              <span className="truncate">{lastCachedRoute.origin.label}</span>
                              <ArrowRight className="w-3 h-3 shrink-0 text-slate-400" aria-hidden="true" />
                              <span className="truncate">{lastCachedRoute.dest.label}</span>
                            </div>
                          </div>
                        </button>
                      )}

                    {savedRoutes.length > 0 && (
                      <ul className="space-y-1.5">
                        {savedRoutes.map((entry) => (
                          <li
                            key={entry.id}
                            className="rounded-xl bg-white border border-hud-border hover:border-[#0369a1] px-2.5 py-2 flex items-center gap-2 transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => handleOpenSavedRoute(entry)}
                              className="min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <div className="text-xs font-bold text-hud-navy truncate flex items-center gap-1">
                                <span className="truncate">{entry.origin.label}</span>
                                <ArrowRight className="w-3 h-3 shrink-0 text-slate-400" aria-hidden="true" />
                                <span className="truncate">{entry.dest.label}</span>
                              </div>
                              <div className="text-[11px] text-hud-muted tabular-nums">
                                Berangkat {entry.departTime} WIB
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteSavedRoute(entry.id)}
                              aria-label="Hapus rute tersimpan"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50 cursor-pointer shrink-0 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            ) : routeLoading && !routeResp ? (
              <div className="space-y-2.5">
                <div
                  role="status"
                  aria-live="polite"
                  className="maps-surface rounded-2xl p-4 flex items-center gap-3.5"
                >
                  <div className="relative w-11 h-11 flex items-center justify-center shrink-0">
                    <span
                      className="absolute inset-0 rounded-full border-2 border-sky-200 border-t-hud-cyan animate-spin"
                      aria-hidden="true"
                    />
                    <GoTransitMark className="w-7 h-7" />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-display text-sm font-bold text-hud-navy">
                      Sedang mencari rute terbaik...
                    </div>
                    <p className="text-xs text-hud-muted">
                      Membandingkan jadwal, transit &amp; Tarif Integrasi...
                    </p>
                  </div>
                </div>

                {[0, 1].map((idx) => (
                  <div
                    key={idx}
                    aria-hidden="true"
                    className="rounded-xl bg-white/85 border border-hud-border p-3 space-y-2.5 animate-pulse"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="h-4 w-28 rounded bg-slate-200" />
                      <div className="h-5 w-16 rounded-md bg-slate-200" />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="h-5 w-14 rounded-full bg-slate-200" />
                      <div className="h-5 w-20 rounded-full bg-slate-200" />
                      <div className="h-5 w-16 rounded-full bg-slate-200" />
                    </div>
                  </div>
                ))}
              </div>
            ) : routeError ? (
              <div className="space-y-2.5">
                <div className="rounded-2xl bg-rose-50 border border-rose-300 p-4 text-[0.8125rem] text-rose-900">
                  {!isOnline
                    ? "Sedang offline — pencarian rute baru butuh koneksi internet. Buka rute yang sudah tersimpan di bawah ini."
                    : routeError}
                </div>
                {(savedRoutes.length > 0 || lastCachedRoute) && (
                  <div className="maps-surface rounded-2xl p-3.5 space-y-2">
                    <div className="text-xs font-bold text-hud-navy flex items-center gap-1.5">
                      <Bookmark className="w-3.5 h-3.5 text-[#0369a1] shrink-0" aria-hidden="true" />
                      <span>Buka Rute Tersimpan Offline</span>
                    </div>
                    {lastCachedRoute && (
                      <button
                        type="button"
                        onClick={() => handleOpenSavedRoute(lastCachedRoute)}
                        className="w-full text-left rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 px-3 py-2 text-xs font-bold text-hud-navy truncate cursor-pointer"
                      >
                        Terakhir: {lastCachedRoute.origin.label} → {lastCachedRoute.dest.label}
                      </button>
                    )}
                    {savedRoutes.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => handleOpenSavedRoute(entry)}
                        className="w-full text-left rounded-xl bg-white hover:border-[#0369a1] border border-hud-border px-3 py-2 text-xs font-bold text-hud-navy truncate cursor-pointer"
                      >
                        {entry.origin.label} → {entry.dest.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : !routeResp || routeResp.routes.length === 0 ? (
              <div className="maps-surface rounded-2xl p-4 text-[0.8125rem] text-hud-muted">
                Rute transit belum ditemukan pada jam ini. Coba ubah jam berangkat atau hari
                perjalanan.
              </div>
            ) : (
              <div className="flex flex-col gap-2.5 pb-1">
                {routeLoading && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="order-2 rounded-xl bg-sky-50/95 border border-sky-200 px-3 py-2 flex items-center gap-2 text-xs font-bold text-hud-navy"
                  >
                    <GoTransitMark className="w-5 h-5 shrink-0" />
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-hud-cyan shrink-0" aria-hidden="true" />
                    <span>Memperbarui rute...</span>
                  </div>
                )}

                <div
                  className={`order-3 md:order-4 space-y-2 transition-opacity ${
                    routeLoading ? "opacity-50 pointer-events-none" : ""
                  }`}
                >
                  {routeResp.routes.some((r) => !r.direct_walk_only && !r.direct_ojol_only) && (
                    <p className="text-xs text-hud-muted px-0.5">
                      Ketuk rute untuk lihat breakdown halte/stasiun yang dilewati.
                    </p>
                  )}
                  {routeResp.routes.map((opt, idx) => {
                    const matchedAlerts = communityAlerts.filter((al) =>
                      opt.transit_route.lines_used.includes(al.line_id)
                    );
                    return (
                      <RouteCard
                        key={opt.signature + idx}
                        index={idx}
                        option={opt}
                        isSelected={idx === selectedRouteIdx}
                        activeAlerts={matchedAlerts}
                        onSelect={() => {
                          if (idx !== selectedRouteIdx) {
                            setSelectedRouteIdx(idx);
                            return;
                          }
                          setDetailOpen(true);
                        }}
                        onOpenDetail={() => {
                          setSelectedRouteIdx(idx);
                          setDetailOpen(true);
                        }}
                      />
                    );
                  })}
                </div>

                {routeInsight && (
                  <div className="order-3 rounded-xl bg-sky-50/90 border border-sky-200 px-3 py-2 flex items-start gap-2 text-xs text-slate-800 leading-snug">
                    <Sparkles className="w-3.5 h-3.5 text-hud-cyan shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <strong className="text-hud-navy mr-1">Ringkasan Pilihan:</strong>
                      <span>{routeInsight}</span>
                    </div>
                  </div>
                )}

                <div className="order-4 md:order-5 rounded-xl bg-amber-50/90 border border-dashed border-amber-400 px-3 py-2 flex items-start gap-2 text-xs text-amber-950 leading-snug">
                  <Info className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Jam &amp; durasi di atas hanyalah <strong>estimasi</strong>, bukan waktu pasti —
                    bisa lebih cepat atau lebih lambat di lapangan.
                  </span>
                </div>
              </div>
            )}
            </div>
          </div>
        </aside>
      )}

      {showDetailSheet && routeResp && origin && dest && (
        <RouteDetailSheet
          routes={routeResp.routes}
          selectedIdx={selectedRouteIdx}
          originLabel={origin.label}
          destLabel={dest.label}
          originCoords={{ lat: origin.lat, lon: origin.lon }}
          destCoords={{ lat: dest.lat, lon: dest.lon }}
          streetBySlot={streetSegments}
          activeAlerts={
            activeRoute
              ? communityAlerts.filter((al) =>
                  activeRoute.transit_route.lines_used.includes(al.line_id)
                )
              : []
          }
          focusedSegmentId={focusedSegment?.id ?? null}
          isSavedOffline={isActiveSavedOffline}
          onToggleSaveOffline={handleToggleSaveOffline}
          onFocusSegment={setFocusedSegment}
          onSelectOption={setSelectedRouteIdx}
          onClose={() => setDetailOpen(false)}
        />
      )}

      <SchedulePickerModal
        open={scheduleModalOpen}
        isRealtimeClock={isRealtimeClock}
        selectedDateIso={selectedDateIso}
        departTime={isRealtimeClock && liveClock ? liveClock.time : departTime}
        onSelectNow={() => {
          const now = getJakartaNow();
          setIsRealtimeClock(true);
          setLiveClock(now);
          setDepartTime(now.time);
          setDayType(now.dayType);
          setSelectedDateIso(getJakartaTodayIso());
          setSelectedDateShortLabel("Hari ini");
        }}
        onApply={({ dateIso, shortDateLabel, time, dayType: nextDayType }) => {
          setIsRealtimeClock(false);
          setSelectedDateIso(dateIso);
          setSelectedDateShortLabel(shortDateLabel);
          setDepartTime(time);
          setDayType(nextDayType);
        }}
        onClose={() => setScheduleModalOpen(false)}
      />
    </div>
  );
}
