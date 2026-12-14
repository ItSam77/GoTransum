"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { List, Map as MapIcon, PanelLeftOpen } from "lucide-react";
import {
  fetchMeta,
  fetchRecommendations,
  fetchReverse,
  fetchRoutes,
  fetchStreetBatch,
} from "@/lib/api";
import { formatRange, formatRupiah, formatRupiahRange } from "@/lib/format";
import type {
  GeoPoint,
  ItineraryStep,
  MetaResponse,
  RecommendationItem,
  RecommendResponse,
  RouteOption,
  RouteResponse,
  StreetJobInput,
  StreetSegmentResult,
} from "@/lib/types";
import { HeaderBar } from "./HeaderBar";
import { RouteComposer, type RoutePreset } from "./RouteComposer";
import { RouteCard } from "./RouteCard";
import { RecommendationsPanel } from "./RecommendationsPanel";

const TransitMap = dynamic(() => import("./TransitMap"), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center bg-hud-ground text-xs font-bold text-hud-muted">
      Memuat peta interaktif Jabodetabek...
    </div>
  ),
});

export function TransitWorkspace() {
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [departTime, setDepartTime] = useState("10:00");
  const [dayType, setDayType] = useState("weekday");
  const [period, setPeriod] = useState("auto");
  const [useIntegration, setUseIntegration] = useState(true);
  const [preferOjolShortWalk, setPreferOjolShortWalk] = useState(false);

  const [activeTab, setActiveTab] = useState<"route" | "recommendations" | "itinerary">("route");
  const [mobileView, setMobileView] = useState<"list" | "map">("list");
  const [hudExpanded, setHudExpanded] = useState(true);

  const [origin, setOrigin] = useState<GeoPoint | null>(null);
  const [dest, setDest] = useState<GeoPoint | null>(null);
  const [pickMode, setPickMode] = useState<"origin" | "dest" | null>(null);

  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [routeResp, setRouteResp] = useState<RouteResponse | null>(null);
  const [selectedRouteIdx, setSelectedRouteIdx] = useState(0);

  const [streetSegments, setStreetSegments] = useState<Record<string, StreetSegmentResult | null>>({});
  const [streetLoading, setStreetLoading] = useState(false);
  const [streetError, setStreetError] = useState<string | null>(null);

  const [selectedCategory, setSelectedCategory] = useState("all");
  const [tierFilter, setTierFilter] = useState("all");
  const [poiSearch, setPoiSearch] = useState("");
  const [hideClosed, setHideClosed] = useState(true);
  const [itineraryCount, setItineraryCount] = useState(4);
  const [recLoading, setRecLoading] = useState(false);
  const [recResp, setRecResp] = useState<RecommendResponse | null>(null);
  const [selectedPoi, setSelectedPoi] = useState<RecommendationItem | null>(null);
  const [activeItinerary, setActiveItinerary] = useState<ItineraryStep[]>([]);

  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);

  const routeAbortRef = useRef<AbortController | null>(null);
  const streetAbortRef = useRef<AbortController | null>(null);
  const recAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const dow = new Date().getDay();
    setDayType(dow === 0 ? "sunday" : dow === 6 ? "saturday" : "weekday");
    fetchMeta()
      .then((m) => setMeta(m))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPickMode(null);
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
        period,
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
  }, [origin, dest, departTime, dayType, period, useIntegration, preferOjolShortWalk]);

  const activeRoute: RouteOption | null = useMemo(() => {
    if (activeTab !== "route" || !routeResp || routeResp.routes.length === 0) return null;
    return routeResp.routes[selectedRouteIdx] ?? routeResp.routes[0];
  }, [activeTab, routeResp, selectedRouteIdx]);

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
    if (activeTab === "route") {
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
    }
  }, [activeTab, activeRoute, origin, dest, runStreetJobs]);

  useEffect(() => {
    if (activeTab !== "recommendations" || !selectedPoi) return;
    const jobs: StreetJobInput[] = [];
    if (origin && selectedPoi.entry_access.mode !== "none") {
      jobs.push({
        slot: "rec-fm",
        from: { lat: origin.lat, lon: origin.lon },
        to: {
          lat: selectedPoi.entry_access.stop.lat,
          lon: selectedPoi.entry_access.stop.lon,
        },
        profile: selectedPoi.entry_access.mode === "ojol" ? "ojol" : "walk",
      });
    }
    selectedPoi.route.legs.forEach((leg, idx) => {
      if (leg.kind === "transfer" && leg.coords.length >= 2) {
        jobs.push({
          slot: `rec-tr-${idx}`,
          from: { lat: leg.coords[0][0], lon: leg.coords[0][1] },
          to: {
            lat: leg.coords[leg.coords.length - 1][0],
            lon: leg.coords[leg.coords.length - 1][1],
          },
          profile: "transfer",
          transfer_key: `${leg.from_stop_id}|${leg.to_stop_id}`,
        });
      }
    });
    jobs.push({
      slot: "rec-lm",
      from: { lat: selectedPoi.access.stop_lat, lon: selectedPoi.access.stop_lon },
      to: { lat: selectedPoi.poi.lat, lon: selectedPoi.poi.lon },
      profile: selectedPoi.access.tier === 3 ? "ojol" : "walk",
    });
    runStreetJobs(jobs);
  }, [activeTab, selectedPoi, origin, runStreetJobs]);

  const loadRecommendations = useCallback(
    (includeItin: boolean) => {
      if (!origin) {
        setRecResp(null);
        setActiveItinerary([]);
        return;
      }
      recAbortRef.current?.abort();
      const controller = new AbortController();
      recAbortRef.current = controller;
      setRecLoading(true);

      fetchRecommendations(
        {
          origin,
          category: selectedCategory,
          tier: tierFilter,
          search: poiSearch,
          hide_closed: hideClosed,
          depart_time: departTime,
          day_type: dayType,
          period,
          use_integration: useIntegration,
          include_itinerary: includeItin,
          itinerary_count: itineraryCount,
          limit: 50,
        },
        controller.signal
      )
        .then((res) => {
          if (controller.signal.aborted) return;
          setRecResp(res);
          setLastLatencyMs(res.latency_ms);
          if (includeItin) {
            setActiveItinerary(res.itinerary);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!controller.signal.aborted) setRecLoading(false);
        });
    },
    [
      origin,
      selectedCategory,
      tierFilter,
      poiSearch,
      hideClosed,
      departTime,
      dayType,
      period,
      useIntegration,
      itineraryCount,
    ]
  );

  useEffect(() => {
    if (activeTab === "recommendations") {
      setActiveItinerary([]);
      loadRecommendations(false);
    } else if (activeTab === "itinerary") {
      setSelectedPoi(null);
      loadRecommendations(true);
    } else {
      setSelectedPoi(null);
      setActiveItinerary([]);
    }
  }, [activeTab, loadRecommendations]);

  const setPointWithReverse = useCallback((which: "origin" | "dest", lat: number, lon: number) => {
    const initial: GeoPoint = {
      label: `Pin (${lat.toFixed(4)}, ${lon.toFixed(4)})`,
      lat,
      lon,
      stop_id: null,
    };
    if (which === "origin") setOrigin(initial);
    else setDest(initial);
    setSelectedRouteIdx(0);
    setPreferOjolShortWalk(false);

    fetchReverse(lat, lon)
      .then((res) => {
        const setter = which === "origin" ? setOrigin : setDest;
        setter((prev) =>
          prev && prev.lat === lat && prev.lon === lon ? { ...prev, label: res.label } : prev
        );
      })
      .catch(() => {});
  }, []);

  const handleApplyPreset = (preset: RoutePreset) => {
    setActiveTab("route");
    setPickMode(null);
    setHudExpanded(true);
    setSelectedRouteIdx(0);
    setPreferOjolShortWalk(false);
    setOrigin(preset.origin);
    setDest(preset.dest);
  };

  const handleSelectItineraryStep = (st: ItineraryStep) => {
    setSelectedPoi(st.item);
    setActiveItinerary([]);
    setActiveTab("recommendations");
  };

  const statusMessage = useMemo(() => {
    if (routeLoading || recLoading) return "Menghitung rute tercepat...";
    const stopCountFmt = meta ? meta.stops_count.toLocaleString("id-ID") : "2.603";
    if (activeTab === "route") {
      if (origin && dest) return `Rute: ${origin.label} → ${dest.label}`;
      if (origin) return `Asal (A): ${origin.label} · pilih Tujuan (B)`;
      return `Siap · ${stopCountFmt} stasiun & halte aktif`;
    }
    if (origin && recResp) {
      return `Asal (A): ${origin.label} · ${recResp.total_matched} tempat cocok`;
    }
    return `Pilih Asal (A) · ${stopCountFmt} titik transit Jabodetabek`;
  }, [routeLoading, recLoading, meta, activeTab, origin, dest, recResp]);

  const compareMetrics = useMemo(() => {
    if (!routeResp || routeResp.routes.length === 0) return null;
    const minLow = Math.min(...routeResp.routes.map((r) => r.fare.total_low));
    const maxHigh = Math.max(...routeResp.routes.map((r) => r.fare.total_high));
    const cheapestHigh = Math.min(...routeResp.routes.map((r) => r.fare.total_high));
    const fastest = routeResp.routes[0];
    const saveLow = routeResp.direct_ojol.fare_low - cheapestHigh;
    return { minLow, maxHigh, fastest, saveLow };
  }, [routeResp]);

  return (
    <div className="relative h-dvh w-screen overflow-hidden flex flex-col md:block bg-hud-ground">
      {/* Full-Bleed Vector Map Canvas */}
      <main
        aria-label="Peta interaktif jaringan transit Jabodetabek"
        className={`fixed inset-0 w-screen h-dvh ${
          mobileView === "map" ? "block" : "hidden md:block"
        }`}
      >
        <TransitMap
          origin={origin}
          dest={dest}
          pickMode={pickMode}
          activeRoute={activeRoute}
          streetSegments={streetSegments}
          streetLoading={streetLoading}
          streetError={streetError}
          selectedPoi={selectedPoi}
          itinerarySteps={activeItinerary}
          mobileActive={mobileView === "map"}
          hudExpanded={hudExpanded}
          onMapPick={(mode, lat, lon) => {
            setPickMode(null);
            setMobileView("list");
            setHudExpanded(true);
            setPointWithReverse(mode, lat, lon);
          }}
          onCustomPinMoved={(which, lat, lon) => {
            setPointWithReverse(which, lat, lon);
          }}
          onStopSelectAsPoint={(which, pt) => {
            if (which === "dest") setActiveTab("route");
            setHudExpanded(true);
            if (which === "origin") setOrigin(pt);
            else setDest(pt);
          }}
        />
      </main>

      {/* Top Floating Tactical Command Bar */}
      <HeaderBar
        activeTab={activeTab}
        onTabChange={(tab) => {
          setActiveTab(tab);
          setHudExpanded(true);
        }}
        departTime={departTime}
        onDepartTimeChange={setDepartTime}
        dayType={dayType}
        onDayTypeChange={setDayType}
        period={period}
        onPeriodChange={setPeriod}
        useIntegration={useIntegration}
        onUseIntegrationChange={setUseIntegration}
        latencyMs={lastLatencyMs}
      />

      {/* Desktop Re-open HUD Pill when collapsed */}
      {!hudExpanded && (
        <button
          type="button"
          onClick={() => setHudExpanded(true)}
          className="hidden md:inline-flex fixed top-[76px] left-3 z-20 hud-chamfer items-center gap-1.5 px-3 py-2 bg-hud-navy text-hud-cyan-bright text-xs font-display font-bold shadow-lg cursor-pointer hover:bg-hud-cyan hover:text-white transition-colors"
        >
          <PanelLeftOpen className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Buka Panel HUD</span>
        </button>
      )}

      {/* Floating Left Tactical HUD Dock */}
      <aside
        aria-label="Panel perintah dan opsi rute transit"
        className={`relative flex-1 min-h-0 px-2 pb-14 pt-1 md:p-0 md:fixed md:left-3 md:right-auto md:w-[412px] md:top-[74px] md:bottom-3 z-20 flex-col gap-2.5 pointer-events-none ${
          mobileView === "list"
            ? hudExpanded
              ? "flex"
              : "flex md:hidden"
            : "hidden"
        }`}
      >
        <div className="pointer-events-auto">
          <RouteComposer
            activeTab={activeTab}
            origin={origin}
            dest={dest}
            pickMode={pickMode}
            statusMessage={statusMessage}
            isBusy={routeLoading || recLoading}
            onSelectOrigin={(pt) => {
              setPickMode(null);
              setSelectedRouteIdx(0);
              setPreferOjolShortWalk(false);
              setOrigin(pt);
            }}
            onSelectDest={(pt) => {
              setPickMode(null);
              setSelectedRouteIdx(0);
              setPreferOjolShortWalk(false);
              setDest(pt);
            }}
            onClearOrigin={() => setOrigin(null)}
            onClearDest={() => setDest(null)}
            onSwap={() => {
              if (!origin && !dest) return;
              setSelectedRouteIdx(0);
              setPreferOjolShortWalk(false);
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
            }}
            onTogglePinMode={(which) => {
              const willArm = pickMode !== which;
              if (willArm && which === "dest") setActiveTab("route");
              setPickMode(willArm ? which : null);
              if (willArm) setMobileView("map");
            }}
            onApplyPreset={handleApplyPreset}
            onCollapseHud={() => setHudExpanded(false)}
          />
        </div>

        {/* Scrollable Tactical Results Deck */}
        <div className="flex-1 min-h-0 overflow-y-auto slim-scroll pointer-events-auto space-y-2.5 pr-0.5">
          {activeTab === "route" ? (
            <>
              {!origin || !dest ? (
                <div className="hud-surface hud-grid-tint rounded-lg p-3.5 space-y-2.5 text-[0.8125rem] text-hud-ink">
                  <strong className="font-display block text-[0.95rem] text-hud-navy">
                    Baru pertama naik TransJakarta, KRL, MRT, atau LRT?
                  </strong>
                  <ol className="space-y-2 text-hud-muted">
                    <li className="flex items-start gap-2">
                      <span className="w-5 h-5 rounded-sm bg-hud-navy text-hud-cyan-bright font-display text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                        1
                      </span>
                      <span>
                        Isi <strong>Asal (A)</strong> dan <strong>Tujuan (B)</strong> dengan nama
                        jalan, mal, atau klik <strong>Pin A / Pin B</strong> di peta — atau tekan
                        chip contoh di atas.
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-5 h-5 rounded-sm bg-hud-navy text-hud-cyan-bright font-display text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                        2
                      </span>
                      <span>
                        Bandingkan hingga <strong>3 opsi rute</strong> (tercepat, termurah, minim
                        pindah) lengkap dengan koridor sejalan dan <strong>Tarif Integrasi</strong>.
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-5 h-5 rounded-sm bg-hud-navy text-hud-cyan-bright font-display text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                        3
                      </span>
                      <span>
                        Klik kartu opsi untuk melihat jalur lengkap di peta beserta panduan pindah
                        halte atau stasiunnya.
                      </span>
                    </li>
                  </ol>
                  <div className="pt-2 border-t border-hud-border flex items-center justify-between gap-2 text-xs">
                    <span className="text-hud-muted">Belum punya tujuan pasti?</span>
                    <button
                      type="button"
                      onClick={() => setActiveTab("recommendations")}
                      className="hud-chamfer px-3 py-1 bg-hud-navy text-white font-bold hover:bg-hud-cyan cursor-pointer transition-colors"
                    >
                      Lihat rekomendasi DKI
                    </button>
                  </div>
                </div>
              ) : routeLoading && !routeResp ? (
                <div className="hud-surface rounded-lg p-4 text-[0.8125rem] font-medium text-hud-muted">
                  Menghitung rute &amp; jarak jalan ke halte terdekat...
                </div>
              ) : routeError ? (
                <div className="rounded-lg bg-rose-50 border border-rose-300 p-4 text-[0.8125rem] text-rose-900">
                  {routeError}
                </div>
              ) : !routeResp || routeResp.routes.length === 0 ? (
                <div className="hud-surface rounded-lg p-4 text-[0.8125rem] text-hud-muted">
                  Rute transit belum ditemukan pada periode ini. Coba ubah jam berangkat atau hari
                  perjalanan.
                </div>
              ) : (
                <>
                  {compareMetrics && (
                    <div className="hud-surface rounded-lg p-3 space-y-2">
                      <div className="text-xs font-bold text-hud-muted truncate">
                        Perbandingan Biaya ({origin.label} → {dest.label})
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-md bg-emerald-50/85 border border-emerald-300 px-2.5 py-2">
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
                        <div className="rounded-md bg-hud-inset border border-dashed border-slate-400 px-2.5 py-2">
                          <span className="block text-xs text-hud-muted font-semibold">
                            Ojol Langsung (est.)
                          </span>
                          <strong className="block text-sm font-extrabold text-hud-ink tabular-nums">
                            {formatRupiahRange(
                              routeResp.direct_ojol.fare_low,
                              routeResp.direct_ojol.fare_high
                            )}
                          </strong>
                          <span className="block text-xs text-hud-muted tabular-nums">
                            ~{routeResp.direct_ojol.time_low}–{routeResp.direct_ojol.time_high} mnt
                            · {routeResp.direct_ojol.dist_km} km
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
                  )}

                  {routeResp.has_optional_short_walk && (
                    <div
                      role="group"
                      aria-label="Pilihan akses jarak 300 m sampai 1,5 km"
                      className="hud-surface rounded-lg px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <span className="text-xs font-bold text-hud-muted">
                        Akses 300 m – 1,5 km:
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-pressed={!preferOjolShortWalk}
                          onClick={() => setPreferOjolShortWalk(false)}
                          className={`px-2.5 py-1 rounded text-xs font-bold border cursor-pointer transition-colors ${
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
                          className={`px-2.5 py-1 rounded text-xs font-bold border cursor-pointer transition-colors ${
                            preferOjolShortWalk
                              ? "bg-hud-cyan text-white border-hud-cyan"
                              : "bg-hud-inset text-hud-ink border-hud-border"
                          }`}
                        >
                          Pakai Ojol
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2.5 pb-1">
                    {routeResp.routes.map((opt, idx) => (
                      <RouteCard
                        key={opt.signature + idx}
                        index={idx}
                        option={opt}
                        isSelected={idx === selectedRouteIdx}
                        destLabel={dest.label}
                        streetBySlot={idx === selectedRouteIdx ? streetSegments : {}}
                        onSelect={() => setSelectedRouteIdx(idx)}
                      />
                    ))}
                  </div>
                </>
              )}
            </>
          ) : (
            <RecommendationsPanel
              mode={activeTab}
              hasOrigin={Boolean(origin)}
              loading={recLoading}
              categories={
                meta?.categories ?? [
                  { id: "all", label: "Semua" },
                  { id: "kafe", label: "Kafe" },
                  { id: "museum", label: "Museum" },
                  { id: "taman", label: "Taman" },
                  { id: "wisata", label: "Wisata" },
                  { id: "kuliner", label: "Kuliner" },
                  { id: "mal_belanja", label: "Mal & Buku" },
                  { id: "budaya", label: "Budaya" },
                ]
              }
              selectedCategory={selectedCategory}
              onSelectCategory={setSelectedCategory}
              tierFilter={tierFilter}
              onTierFilterChange={setTierFilter}
              searchQuery={poiSearch}
              onSearchQueryChange={setPoiSearch}
              hideClosed={hideClosed}
              onHideClosedChange={setHideClosed}
              recommendations={recResp?.recommendations ?? []}
              selectedPoiId={selectedPoi?.poi.id ?? null}
              onSelectPoi={(cand) => {
                setSelectedPoi(cand);
                if (window.innerWidth < 768) setMobileView("map");
              }}
              onSetPoiAsDest={(cand) => {
                setSelectedPoi(null);
                setActiveTab("route");
                setDest({
                  label: cand.poi.name,
                  lat: cand.poi.lat,
                  lon: cand.poi.lon,
                  stop_id: null,
                });
              }}
              onUseDefaultOrigin={() => {
                setOrigin({
                  label: "Bundaran HI, Jakarta Pusat",
                  lat: -6.1918,
                  lon: 106.823,
                  stop_id: null,
                });
              }}
              itineraryCount={itineraryCount}
              onItineraryCountChange={setItineraryCount}
              itinerary={activeItinerary}
              onRefreshItinerary={() => loadRecommendations(true)}
              onSelectItineraryStep={handleSelectItineraryStep}
            />
          )}
        </div>
      </aside>

      {/* Mobile Bottom View Switcher */}
      <div
        role="group"
        aria-label="Ganti tampilan daftar atau peta"
        className="md:hidden fixed bottom-2.5 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 p-1 rounded-full bg-hud-navy text-white shadow-xl border border-slate-700"
      >
        <button
          type="button"
          onClick={() => setMobileView("list")}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer ${
            mobileView === "list" ? "bg-hud-cyan text-white" : "text-slate-300"
          }`}
        >
          <List className="w-3.5 h-3.5" aria-hidden="true" />
          <span>HUD &amp; Rute</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileView("map")}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer ${
            mobileView === "map" ? "bg-hud-cyan text-white" : "text-slate-300"
          }`}
        >
          <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Peta Taktis</span>
        </button>
      </div>
    </div>
  );
}
