"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Home, Info, List, Map as MapIcon, PanelLeftOpen, Search, SlidersHorizontal } from "lucide-react";
import { fetchMeta, fetchReverse, fetchRoutes, fetchStreetBatch } from "@/lib/api";
import { formatRange, formatRupiah, formatRupiahRange } from "@/lib/format";
import type {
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
  const [useIntegration, setUseIntegration] = useState(true);
  const [preferOjolShortWalk, setPreferOjolShortWalk] = useState(false);

  const [mobileView, setMobileView] = useState<"list" | "map">("list");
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

  const [streetSegments, setStreetSegments] = useState<Record<string, StreetSegmentResult | null>>({});
  const [streetLoading, setStreetLoading] = useState(false);
  const [streetError, setStreetError] = useState<string | null>(null);
  const [boundaryWarning, setBoundaryWarning] = useState<string | null>(null);

  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);

  const routeAbortRef = useRef<AbortController | null>(null);
  const streetAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const dow = new Date().getDay();
    setDayType(dow === 0 ? "sunday" : dow === 6 ? "saturday" : "weekday");
    fetchMeta()
      .then((m) => setMeta(m))
      .catch(() => {});

    let alreadyLoaded = fromLandingParam;
    try {
      if (sessionStorage.getItem("gotransit_loaded") === "1") {
        alreadyLoaded = true;
      } else {
        sessionStorage.setItem("gotransit_loaded", "1");
      }
    } catch {
      // ignore storage unavailability
    }

    if (alreadyLoaded) {
      setMapReady(true);
      setMinSplashElapsed(true);
      return;
    }

    const minTimer = setTimeout(() => setMinSplashElapsed(true), 350);
    const safetyTimer = setTimeout(() => setMapReady(true), 1200);
    return () => {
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
    if (!origin || !dest) {
      routeAbortRef.current?.abort();
      setRouteResp(null);
      setRouteError(null);
      setStreetSegments({});
      return;
    }

    routeAbortRef.current?.abort();
    const controller = new AbortController();
    routeAbortRef.current = controller;
    setRouteLoading(true);
    setRouteError(null);

    fetchRoutes(
      {
        origin,
        dest,
        depart_time: departTime,
        day_type: dayType,
        period: "auto",
        use_integration: useIntegration,
        prefer_ojol_short_walk: preferOjolShortWalk,
        max_routes: 3,
      },
      controller.signal
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        setRouteResp(res);
        setLastLatencyMs(res.latency_ms);
        if (!res.has_optional_short_walk && preferOjolShortWalk) {
          setPreferOjolShortWalk(false);
        }
        setSelectedRouteIdx((idx) => (idx >= res.routes.length ? 0 : idx));
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setRouteError(err instanceof Error ? err.message : "Gagal menghitung rute.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setRouteLoading(false);
      });
  }, [origin, dest, departTime, dayType, useIntegration, preferOjolShortWalk]);

  const activeRoute: RouteOption | null = useMemo(() => {
    if (!routeResp || routeResp.routes.length === 0) return null;
    return routeResp.routes[selectedRouteIdx] ?? routeResp.routes[0];
  }, [routeResp, selectedRouteIdx]);

  const runStreetJobs = useCallback(async (jobs: StreetJobInput[]) => {
    streetAbortRef.current?.abort();
    setStreetError(null);
    if (jobs.length === 0) {
      setStreetSegments({});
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
    if (!activeRoute || !origin || !dest) {
      setStreetSegments({});
      setStreetLoading(false);
      return;
    }
    const jobs: StreetJobInput[] = [];
    if (activeRoute.direct_walk_only) {
      jobs.push({
        slot: "direct-walk",
        from: { lat: origin.lat, lon: origin.lon },
        to: { lat: dest.lat, lon: dest.lon },
        profile: "walk",
      });
    } else if (activeRoute.direct_ojol_only) {
      jobs.push({
        slot: "direct-ojol",
        from: { lat: origin.lat, lon: origin.lon },
        to: { lat: dest.lat, lon: dest.lon },
        profile: "ojol",
      });
    } else {
      if (activeRoute.first_mile && activeRoute.first_mile.mode !== "none") {
        jobs.push({
          slot: "first-mile",
          from: { lat: origin.lat, lon: origin.lon },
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
          to: { lat: dest.lat, lon: dest.lon },
          profile: activeRoute.last_mile.mode === "ojol" ? "ojol" : "walk",
        });
      }
    }
    runStreetJobs(jobs);
  }, [activeRoute, origin, dest, runStreetJobs]);

  const setPointWithReverse = useCallback(
    (which: "origin" | "dest", lat: number, lon: number): boolean => {
      const inBbox =
        lat >= -6.68 && lat <= -5.98 && lon >= 106.18 && lon <= 107.24;
      if (!inBbox) {
        setBoundaryWarning(
          "Lokasi di luar jangkauan layanan GoTransit. Batas akses hanya sampai ujung KRL & Jabodetabek (Rangkasbitung, Tangerang, Bogor/Nambo, hingga Cikarang)."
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
      setPreferOjolShortWalk(false);
      setDetailOpen(false);

      fetchReverse(lat, lon)
        .then((res) => {
          setter((prev) =>
            prev && prev.lat === lat && prev.lon === lon ? { ...prev, label: res.label } : prev
          );
        })
        .catch((err) => {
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
    setPreferOjolShortWalk(false);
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

  const compareMetrics = useMemo(() => {
    if (!routeResp || routeResp.routes.length === 0) return null;
    const minLow = Math.min(...routeResp.routes.map((r) => r.fare.total_low));
    const maxHigh = Math.max(...routeResp.routes.map((r) => r.fare.total_high));
    const cheapestHigh = Math.min(...routeResp.routes.map((r) => r.fare.total_high));
    const fastest = routeResp.routes.reduce(
      (best, r) => (r.total_mid < best.total_mid ? r : best),
      routeResp.routes[0]
    );
    const saveLow = routeResp.direct_ojol.fare_low - cheapestHigh;
    return { minLow, maxHigh, fastest, saveLow };
  }, [routeResp]);

  const preloaderVisible = !(mapReady && minSplashElapsed);
  const showPanel = welcomeStep === "done" && (Boolean(origin) || Boolean(dest) || manualComposerOpen);
  const showDetailSheet =
    detailOpen &&
    showPanel &&
    !pickMode &&
    Boolean(activeRoute && routeResp && origin && dest);
  const showFloatingSearchPill = welcomeStep === "done" && !showPanel && !pickMode;

  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-hud-ground">
      {/* Full-Bleed Vector Map Canvas (always mounted) */}
      <main aria-label="Peta interaktif jaringan transit GoTransit" className="fixed inset-0 w-screen h-dvh">
        <TransitMap
          origin={origin}
          dest={dest}
          pickMode={pickMode}
          activeRoute={activeRoute}
          streetSegments={streetSegments}
          streetLoading={streetLoading}
          streetError={streetError}
          boundaryWarning={boundaryWarning}
          mobileActive={mobileView === "map"}
          hudExpanded={showPanel && hudExpanded && !showDetailSheet}
          detailOpen={showDetailSheet}
          focusedSegment={showDetailSheet ? focusedSegment : null}
          onMapReady={() => setMapReady(true)}
          onMapPick={(mode, lat, lon) => {
            const accepted = setPointWithReverse(mode, lat, lon);
            if (!accepted) return;
            setPickMode(null);
            setDetailOpen(false);
            if (mode === "dest") {
              if (welcomeStep === "dest" && !origin) {
                setWelcomeStep("origin");
              } else {
                setWelcomeStep("done");
                setHudExpanded(true);
                setMobileView("list");
              }
            } else {
              setWelcomeStep("done");
              setHudExpanded(true);
              setMobileView("list");
            }
          }}
          onCustomPinMoved={(which, lat, lon) => {
            setPointWithReverse(which, lat, lon);
          }}
          onStopSelectAsPoint={(which, pt) => {
            setWelcomeStep("done");
            setManualComposerOpen(true);
            setHudExpanded(true);
            setDetailOpen(false);
            setMobileView("list");
            if (which === "origin") setOrigin(pt);
            else setDest(pt);
          }}
        />
      </main>

      {/* Preloader Overlay */}
      <PreloaderOverlay visible={preloaderVisible} stopsCount={meta?.stops_count ?? null} />

      {/* 2-Step Welcome Onboarding Modal */}
      {!preloaderVisible && welcomeStep !== "done" && !pickMode && (
        <WelcomeModal
          step={welcomeStep}
          dest={dest}
          onSelectDest={(pt) => {
            setSelectedRouteIdx(0);
            setPreferOjolShortWalk(false);
            setDetailOpen(false);
            setDest(pt);
            if (origin) {
              setWelcomeStep("done");
              setHudExpanded(true);
              setMobileView("list");
            } else {
              setWelcomeStep("origin");
            }
          }}
          onSelectOrigin={(pt) => {
            setSelectedRouteIdx(0);
            setPreferOjolShortWalk(false);
            setDetailOpen(false);
            setOrigin(pt);
            setWelcomeStep("done");
            setHudExpanded(true);
            setMobileView("list");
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

      {/* Floating Single Maps Search Pill when exploring the map without active A/B */}
      {showFloatingSearchPill && (
        <div className="fixed top-3 left-2.5 right-[6.25rem] sm:left-3 sm:right-28 md:right-auto md:w-[448px] z-20 flex items-center gap-1.5 sm:gap-2">
          <Link
            href="/"
            title="Kembali ke Beranda & Berita GoTransit"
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
              Mau ke mana? Cari di GoTransit...
            </span>
            <Search className="w-4 h-4 text-hud-cyan shrink-0" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => {
              setManualComposerOpen(true);
              setHudExpanded(true);
              setMobileView("list");
            }}
            title="Buka panel input Asal & Tujuan"
            aria-label="Buka panel rute A ke B"
            className="maps-surface rounded-full p-2.5 text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep transition-colors cursor-pointer shrink-0"
          >
            <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Desktop Re-open Panel Pill when collapsed */}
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

      {/* Floating Left Maps Directions & Recommendations Panel */}
      {showPanel && !pickMode && !showDetailSheet && (
        <aside
          aria-label="Panel navigasi dan rekomendasi rute GoTransit"
          className={`fixed inset-0 bg-[#f4f8fc]/65 backdrop-blur-md px-3 pt-2.5 pb-[calc(4.75rem+env(safe-area-inset-bottom))] pointer-events-auto md:inset-auto md:left-3 md:w-[412px] md:top-3 md:bottom-3 md:bg-transparent md:backdrop-blur-none md:p-0 md:pointer-events-none z-[25] md:z-20 flex-col gap-2.5 ${
            mobileView === "list"
              ? hudExpanded
                ? "flex"
                : "flex md:hidden"
              : "hidden"
          }`}
        >
          <div className="pointer-events-auto">
            <RouteComposer
              origin={origin}
              dest={dest}
              pickMode={pickMode}
              statusMessage={statusMessage}
              isBusy={routeLoading}
              departTime={departTime}
              onDepartTimeChange={setDepartTime}
              dayType={dayType}
              onDayTypeChange={setDayType}
              useIntegration={useIntegration}
              onUseIntegrationChange={setUseIntegration}
              latencyMs={lastLatencyMs}
              onSelectOrigin={(pt) => {
                setPickMode(null);
                setSelectedRouteIdx(0);
                setPreferOjolShortWalk(false);
                setDetailOpen(false);
                setOrigin(pt);
              }}
              onSelectDest={(pt) => {
                setPickMode(null);
                setSelectedRouteIdx(0);
                setPreferOjolShortWalk(false);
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
                setSelectedRouteIdx(0);
                setPreferOjolShortWalk(false);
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
                setPreferOjolShortWalk(false);
                setDetailOpen(false);
                setManualComposerOpen(false);
              }}
              onTogglePinMode={(which) => {
                setPickMode(pickMode === which ? null : which);
              }}
              onRestartWelcome={handleRestartWelcome}
              onCollapseHud={() => setHudExpanded(false)}
              hasRoutes={Boolean(routeResp && routeResp.routes.length > 0)}
            />
          </div>

          {/* Scrollable Route Recommendations */}
          <div className="flex-1 min-h-0 overflow-y-auto slim-scroll pointer-events-auto space-y-2.5 pr-0.5">
            {!origin || !dest ? (
              <div className="maps-surface rounded-2xl p-4 text-[0.8125rem] text-hud-muted space-y-2">
                <strong className="font-display block text-sm text-hud-navy">
                  Lengkapi titik asal dan tujuan
                </strong>
                <p>
                  Ketik alamat, pilih stasiun/halte, atau klik tombol <strong>Pin A / Pin B</strong>{" "}
                  untuk menentukan lokasi langsung di peta.
                </p>
              </div>
            ) : routeLoading && !routeResp ? (
              <div className="maps-surface rounded-2xl p-4 text-[0.8125rem] font-medium text-hud-muted">
                Menghitung pilihan rute &amp; estimasi biaya perjalanan...
              </div>
            ) : routeError ? (
              <div className="rounded-2xl bg-rose-50 border border-rose-300 p-4 text-[0.8125rem] text-rose-900">
                {routeError}
              </div>
            ) : !routeResp || routeResp.routes.length === 0 ? (
              <div className="maps-surface rounded-2xl p-4 text-[0.8125rem] text-hud-muted">
                Rute transit belum ditemukan pada jam ini. Coba ubah jam berangkat atau hari
                perjalanan.
              </div>
            ) : (
              <div className="flex flex-col gap-2.5 pb-1">
                {compareMetrics && (
                  <div className="order-1">
                    {/* Compact 1-bar summary on mobile */}
                    <div className="md:hidden rounded-xl bg-white border border-slate-200 px-3 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
                      <div className="flex items-center gap-2 flex-wrap tabular-nums">
                        <span className="font-extrabold text-emerald-900">
                          Transit {formatRupiahRange(compareMetrics.minLow, compareMetrics.maxHigh)}
                        </span>
                        <span className="text-hud-muted">
                          vs Ojol{" "}
                          <strong className="text-green-800">
                            {formatRupiahRange(
                              routeResp.direct_ojol.fare_low,
                              routeResp.direct_ojol.fare_high
                            )}
                          </strong>
                        </span>
                      </div>
                      {compareMetrics.saveLow > 1000 && (
                        <span className="px-2 py-0.5 rounded-full bg-hud-cyan-tint text-hud-cyan-deep font-bold tabular-nums">
                          Hemat {formatRupiah(compareMetrics.saveLow)}
                        </span>
                      )}
                    </div>

                    {/* Full comparison card on desktop */}
                    <div className="hidden md:block maps-surface rounded-2xl p-3.5 space-y-2">
                      <div className="text-xs font-bold text-hud-muted truncate">
                        Perbandingan Biaya ({origin.label} → {dest.label})
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-xl bg-emerald-50/85 border border-emerald-300 px-3 py-2">
                          <span className="block text-xs text-emerald-900 font-semibold">
                            Transit ({routeResp.routes.length} opsi)
                          </span>
                          <strong className="block text-sm font-extrabold text-emerald-950 tabular-nums">
                            {formatRupiahRange(compareMetrics.minLow, compareMetrics.maxHigh)}
                          </strong>
                          <span className="block text-xs text-emerald-800 tabular-nums">
                            {formatRange(
                              compareMetrics.fastest.total_low,
                              compareMetrics.fastest.total_high
                            )}
                          </span>
                        </div>
                        <div className="rounded-xl bg-green-50/70 border border-dashed border-green-600 px-3 py-2">
                          <span className="block text-xs text-green-900 font-semibold">
                            Ojol Langsung (est.)
                          </span>
                          <strong className="block text-sm font-extrabold text-green-950 tabular-nums">
                            {formatRupiahRange(
                              routeResp.direct_ojol.fare_low,
                              routeResp.direct_ojol.fare_high
                            )}
                          </strong>
                          <span className="block text-xs text-green-900 tabular-nums">
                            ~{routeResp.direct_ojol.time_low}–{routeResp.direct_ojol.time_high} mnt ·{" "}
                            {routeResp.direct_ojol.dist_km} km
                          </span>
                        </div>
                      </div>
                      {compareMetrics.saveLow > 1000 && (
                        <div className="text-xs text-hud-cyan-deep font-bold">
                          Hemat minimal{" "}
                          <strong className="tabular-nums">
                            {formatRupiah(compareMetrics.saveLow)}
                          </strong>{" "}
                          dibanding ojol langsung
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {routeResp.has_optional_short_walk && (
                  <div
                    role="group"
                    aria-label="Pilihan akses jarak 300 m sampai 750 m"
                    className="order-2 rounded-xl md:rounded-2xl bg-white md:maps-surface border border-slate-200 md:border-none px-3 md:px-3.5 py-2 md:py-2.5 flex items-center justify-between gap-2"
                  >
                    <span className="text-xs font-bold text-hud-muted">
                      Akses 300 m – 750 m:
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-pressed={!preferOjolShortWalk}
                        onClick={() => setPreferOjolShortWalk(false)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                          !preferOjolShortWalk
                            ? "bg-hud-cyan text-white border-hud-cyan"
                            : "bg-hud-inset text-hud-ink border-hud-border"
                        }`}
                      >
                        Jalan kaki
                      </button>
                      <button
                        type="button"
                        aria-pressed={preferOjolShortWalk}
                        onClick={() => setPreferOjolShortWalk(true)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                          preferOjolShortWalk
                            ? "bg-green-600 text-white border-green-600"
                            : "bg-hud-inset text-hud-ink border-hud-border"
                        }`}
                      >
                        Pakai Ojol
                      </button>
                    </div>
                  </div>
                )}

                <div className="order-3 md:order-4 space-y-2.5">
                  {routeResp.routes.map((opt, idx) => (
                    <RouteCard
                      key={opt.signature + idx}
                      index={idx}
                      option={opt}
                      isSelected={idx === selectedRouteIdx}
                      onSelect={() => {
                        const isDesktop =
                          typeof window !== "undefined" && window.innerWidth >= 768;
                        if (isDesktop && idx !== selectedRouteIdx) {
                          setSelectedRouteIdx(idx);
                          return;
                        }
                        setSelectedRouteIdx(idx);
                        setDetailOpen(true);
                      }}
                    />
                  ))}
                </div>

                <div className="order-4 md:order-3 rounded-xl bg-amber-50/90 border border-dashed border-amber-400 px-3 py-2 flex items-start gap-2 text-xs text-amber-950 leading-snug">
                  <Info className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Jam &amp; durasi di atas hanyalah <strong>estimasi</strong>, bukan waktu pasti —
                    bisa lebih cepat atau lebih lambat di lapangan.
                  </span>
                </div>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* Half-Map Visual Route Detail Overlay */}
      {showDetailSheet && routeResp && origin && dest && (
        <RouteDetailSheet
          routes={routeResp.routes}
          selectedIdx={selectedRouteIdx}
          originLabel={origin.label}
          destLabel={dest.label}
          originCoords={{ lat: origin.lat, lon: origin.lon }}
          destCoords={{ lat: dest.lat, lon: dest.lon }}
          streetBySlot={streetSegments}
          focusedSegmentId={focusedSegment?.id ?? null}
          onFocusSegment={setFocusedSegment}
          onSelectOption={setSelectedRouteIdx}
          onClose={() => setDetailOpen(false)}
        />
      )}

      {/* Mobile Bottom View Switcher */}
      {showPanel && !pickMode && !showDetailSheet && (
        <div
          role="group"
          aria-label="Ganti tampilan daftar rute atau peta"
          className="md:hidden fixed bottom-[calc(0.75rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 p-1 rounded-full bg-hud-navy text-white shadow-xl border border-slate-700"
        >
          <button
            type="button"
            onClick={() => setMobileView("list")}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold cursor-pointer ${
              mobileView === "list" ? "bg-hud-cyan text-white" : "text-slate-300"
            }`}
          >
            <List className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              Rute{routeResp?.routes.length ? ` (${routeResp.routes.length})` : ""}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setMobileView("map")}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold cursor-pointer ${
              mobileView === "map" ? "bg-hud-cyan text-white" : "text-slate-300"
            }`}
          >
            <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Peta</span>
          </button>
        </div>
      )}
    </div>
  );
}
