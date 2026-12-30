"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpDown,
  Calculator,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Search,
  X,
} from "lucide-react";
import { fetchGeocode, fetchRoutes } from "@/lib/api";
import {
  buildRouteClientCacheKey,
  readRouteClientCache,
  writeRouteClientCache,
} from "@/lib/route-cache";
import {
  isStopsIndexReady,
  preloadStopsIndex,
  searchLocalStopsIndex,
} from "@/lib/stops-index";
import { formatRange, formatRupiah, getJakartaNow } from "@/lib/format";
import type { GeoPoint, PlaceSuggestion, RouteOption, RouteResponse } from "@/lib/types";
import { TransitRibbon } from "./RouteCard";

interface StopPreset {
  label: string;
  origin: GeoPoint;
  dest: GeoPoint;
}

const STOP_PRESETS: StopPreset[] = [
  {
    label: "Blok M → Monas",
    origin: {
      label: "Blok M BCA (MRT)",
      lat: -6.24446,
      lon: 106.79813,
      stop_id: "mrt_rail_node_6196107726",
    },
    dest: {
      label: "Monumen Nasional (TJ BRT)",
      lat: -6.17625,
      lon: 106.82286,
      stop_id: "tj_brt_H00131P",
    },
  },
  {
    label: "Lebak Bulus → Velodrome",
    origin: {
      label: "Lebak Bulus Bank Syariah Indonesia (MRT)",
      lat: -6.28927,
      lon: 106.77493,
      stop_id: "mrt_rail_node_6577753463",
    },
    dest: {
      label: "Velodrome (LRT JKT)",
      lat: -6.19213,
      lon: 106.89118,
      stop_id: "lrt_jakarta_rail_node_5984702930",
    },
  },
  {
    label: "Blok M → Balai Kota",
    origin: {
      label: "Blok M (TJ BRT)",
      lat: -6.24331,
      lon: 106.80175,
      stop_id: "tj_brt_H00014P",
    },
    dest: {
      label: "Balai Kota (TJ BRT)",
      lat: -6.18049,
      lon: 106.82646,
      stop_id: "tj_brt_H00006P",
    },
  },
];

function StopOnlyInput({
  roleLabel,
  badgeText,
  badgeClass,
  value,
  placeholder,
  onSelect,
}: {
  roleLabel: string;
  badgeText: string;
  badgeClass: string;
  value: GeoPoint | null;
  placeholder: string;
  onSelect: (pt: GeoPoint) => void;
}) {
  const [text, setText] = useState(value?.label ?? "");
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [activeIdx, setActiveIdx] = useState(-1);

  const wrapRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    preloadStopsIndex().catch(() => {});
  }, []);

  useEffect(() => {
    setText(value?.label ?? "");
    setSuggestions([]);
    setSearchError(null);
    setOpen(false);
  }, [value?.label, value?.stop_id]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  const cancelPending = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  };

  const runStopSearch = async (query: string) => {
    const q = query.trim();
    if (q.length < 2) {
      cancelPending();
      setSuggestions([]);
      setSearchError(null);
      setOpen(false);
      setLoading(false);
      return;
    }
    cancelPending();
    setOpen(true);
    setActiveIdx(-1);
    setSearchError(null);
    if (isStopsIndexReady()) {
      const localHits = searchLocalStopsIndex(q, 8);
      if (localHits.length > 0) {
        setSuggestions(localHits);
        setLoading(false);
        return;
      }
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    try {
      const res = await fetchGeocode(q, "stops", controller.signal);
      if (controller.signal.aborted) return;
      const stopOnly = res.results.filter(
        (item) => item.source === "stop" && Boolean(item.stop_id)
      );
      setSuggestions(stopOnly);
    } catch (err) {
      if (controller.signal.aborted) return;
      setSuggestions([]);
      setSearchError(
        err instanceof Error ? err.message : "Gagal memuat daftar halte/stasiun."
      );
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  const handlePick = (item: PlaceSuggestion) => {
    cancelPending();
    setOpen(false);
    onSelect({
      label: item.label,
      lat: item.lat,
      lon: item.lon,
      stop_id: item.stop_id ?? null,
    });
  };

  return (
    <div ref={wrapRef} className="relative flex-1 min-w-0">
      <div className="flex items-center gap-2 rounded-xl border border-hud-border bg-white px-3 py-2 focus-within:border-hud-cyan focus-within:ring-2 focus-within:ring-hud-cyan/20 transition-all">
        <span
          className={`w-5 h-5 rounded-full text-xs font-display font-bold flex items-center justify-center shrink-0 ${badgeClass}`}
          aria-hidden="true"
        >
          {badgeText}
        </span>
        <input
          type="search"
          value={text}
          onChange={(e) => {
            const val = e.target.value;
            setText(val);
            if (debounceRef.current) clearTimeout(debounceRef.current);
            if (val.trim().length < 2) {
              cancelPending();
              setSuggestions([]);
              setSearchError(null);
              setOpen(false);
              return;
            }
            debounceRef.current = setTimeout(() => runStopSearch(val), 120);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && suggestions.length > 0) {
              e.preventDefault();
              setOpen(true);
              setActiveIdx((i) => (i + 1) % suggestions.length);
            } else if (e.key === "ArrowUp" && suggestions.length > 0) {
              e.preventDefault();
              setOpen(true);
              setActiveIdx((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (open && activeIdx >= 0 && suggestions[activeIdx]) {
                handlePick(suggestions[activeIdx]);
              } else {
                runStopSearch(text);
              }
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
          onFocus={() => {
            if (suggestions.length > 0) setOpen(true);
          }}
          placeholder={placeholder}
          aria-label={roleLabel}
          autoComplete="off"
          maxLength={120}
          className="w-full min-w-0 bg-transparent text-base sm:text-sm font-medium text-hud-ink placeholder:text-slate-500 focus:outline-none"
        />
        {text && (
          <button
            type="button"
            onClick={() => {
              cancelPending();
              setText("");
              setSuggestions([]);
              setSearchError(null);
              setOpen(false);
            }}
            aria-label={`Kosongkan ${roleLabel}`}
            className="p-1.5 rounded text-hud-muted hover:text-rose-700 hover:bg-rose-50 shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          onClick={() => runStopSearch(text)}
          aria-label={`Cari ${roleLabel}`}
          className="p-1.5 rounded text-hud-muted hover:text-hud-ink hover:bg-hud-inset shrink-0 cursor-pointer"
        >
          <Search className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {open && (
        <div
          role="listbox"
          aria-label={`Daftar stasiun dan halte untuk ${roleLabel}`}
          className="absolute left-0 right-0 top-full mt-1 z-40 max-h-60 overflow-y-auto slim-scroll rounded-xl border border-hud-border bg-white shadow-xl divide-y divide-slate-100"
        >
          {suggestions.map((item, idx) => (
            <button
              key={`${item.stop_id}-${idx}`}
              type="button"
              role="option"
              aria-selected={idx === activeIdx}
              onClick={() => handlePick(item)}
              className={`w-full text-left px-3 py-2 flex flex-col gap-0.5 cursor-pointer transition-colors ${
                idx === activeIdx ? "bg-hud-cyan-tint" : "hover:bg-hud-inset"
              }`}
            >
              <span className="text-xs sm:text-[0.8125rem] font-bold text-hud-ink">
                {item.label}
              </span>
              <span className="text-xs text-hud-muted">{item.sublabel}</span>
            </button>
          ))}

          {loading && (
            <div className="px-3 py-2 text-xs text-hud-muted bg-hud-inset">
              Mencari halte &amp; stasiun...
            </div>
          )}

          {!loading && searchError && (
            <div role="alert" className="px-3 py-2 text-xs font-medium text-rose-700 bg-rose-50">
              {searchError}
            </div>
          )}

          {!loading && !searchError && suggestions.length === 0 && (
            <div className="px-3 py-2 text-xs text-hud-muted">
              Tidak ditemukan stasiun atau halte yang cocok (kalkulator khusus halte ke halte).
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function buildStopMapHref(origin: GeoPoint, dest: GeoPoint): string {
  const params = new URLSearchParams({
    fromLanding: "1",
    origLabel: origin.label,
    origLat: String(origin.lat),
    origLon: String(origin.lon),
    destLabel: dest.label,
    destLat: String(dest.lat),
    destLon: String(dest.lon),
  });
  if (origin.stop_id) params.set("origStopId", origin.stop_id);
  if (dest.stop_id) params.set("destStopId", dest.stop_id);
  return `/peta?${params.toString()}`;
}

export function FareCalculator() {
  const [origin, setOrigin] = useState<GeoPoint>(STOP_PRESETS[0].origin);
  const [dest, setDest] = useState<GeoPoint>(STOP_PRESETS[0].dest);
  const [simulateMultiTapTj, setSimulateMultiTapTj] = useState(false);
  const [showDetails, setShowDetails] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resp, setResp] = useState<RouteResponse | null>(null);
  const [selectedIdx, setSelectedIdx] = useState(0);

  const extraTjTaps = simulateMultiTapTj ? 1 : 0;

  useEffect(() => {
    const controller = new AbortController();
    const now = getJakartaNow();
    const cacheKey = buildRouteClientCacheKey({
      origin,
      dest,
      departTime: now.time,
      dayType: now.dayType,
      excludeMikrotrans: false,
      maxRoutes: 3,
    });
    const cached = readRouteClientCache(cacheKey);
    if (cached) {
      setResp(cached);
      setSelectedIdx(0);
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);

    fetchRoutes(
      {
        origin,
        dest,
        depart_time: now.time,
        day_type: now.dayType,
        period: "auto",
        use_integration: true,
        prefer_ojol_short_walk: false,
        max_routes: 3,
      },
      controller.signal
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        writeRouteClientCache(cacheKey, data);
        setResp(data);
        setSelectedIdx(0);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setResp(null);
        setError(
          err instanceof Error
            ? err.message
            : "Tidak dapat menghubungi mesin routing untuk menghitung tarif."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [origin, dest]);

  const activeOption: RouteOption | null = useMemo(() => {
    if (!resp || resp.routes.length === 0) return null;
    return resp.routes[selectedIdx] ?? resp.routes[0];
  }, [resp, selectedIdx]);

  const cardComparison = useMemo(() => {
    if (!activeOption) return null;
    const fare = activeOption.fare;
    const baseItems = fare.items.filter((it) => !it.is_discount);

    let tjRegularInRoute = 0;
    let tjTransjaboInRoute = 0;
    let tjSpecialAirport = 0;
    let otherIntegratedRail = 0;
    let nonIntegratedRail = 0;
    let hasMikrotrans = false;

    for (const item of baseItems) {
      const amt = item.amount ?? 0;
      if (item.mode === "tj") {
        if (amt > 10000) {
          tjSpecialAirport += amt;
        } else if (amt === 10000) {
          tjTransjaboInRoute += amt;
        } else {
          tjRegularInRoute += amt;
        }
      } else if (item.mode === "mikrotrans") {
        hasMikrotrans = true;
        tjRegularInRoute += amt;
      } else if (item.mode === "mrt" || item.mode === "lrt_jakarta") {
        otherIntegratedRail += amt;
      } else if (item.mode === "krl" || item.mode === "lrt_jabodebek") {
        nonIntegratedRail += amt;
      }
    }

    const extraTjCost = extraTjTaps * 5000;
    const totalSeparateCost = nonIntegratedRail + tjSpecialAirport;
    const withinThreeHours = !fare.jaklingko_expired_180 && activeOption.total_high <= 180;

    const regularCardTotal = fare.regular_transit_total + extraTjCost;

    const integrationBaseTotal = fare.jaklingko_eligible
      ? fare.transit_total
      : fare.regular_transit_total;
    const cappedExtraTj =
      withinThreeHours && (tjTransjaboInRoute > 0 || tjRegularInRoute > 0)
        ? Math.max(
            0,
            (tjTransjaboInRoute > 0 ? 10000 : 5000) - (tjTransjaboInRoute + tjRegularInRoute)
          ) * extraTjTaps
        : extraTjCost;
    const integrationCardTotal = integrationBaseTotal + cappedExtraTj;
    const integrationSavings = Math.max(0, regularCardTotal - integrationCardTotal);

    let integrationStatus = "Butuh transit TJ / ≥ 2 moda terintegrasi";
    if (fare.jaklingko_eligible) {
      integrationStatus = `Hemat ${formatRupiah(integrationSavings)} (plafon 3 jam)`;
    } else if (integrationSavings > 0) {
      integrationStatus = `Hemat ${formatRupiah(integrationSavings)} (intramoda maks Rp5.000/3 jam)`;
    } else if (fare.jaklingko_expired_180) {
      integrationStatus = "Hangus (> 180 mnt)";
    }

    const tjFamilyTotal = tjTransjaboInRoute + tjRegularInRoute + extraTjCost;
    const tjJaklingkoFlat =
      tjFamilyTotal > 0
        ? withinThreeHours
          ? Math.min(tjFamilyTotal, tjTransjaboInRoute > 0 ? 10000 : 5000)
          : tjFamilyTotal
        : 0;
    const jaklingkoFlatTotal = totalSeparateCost + otherIntegratedRail + tjJaklingkoFlat;
    const jaklingkoCardTotal =
      fare.jaklingko_eligible && extraTjTaps === 0
        ? Math.min(jaklingkoFlatTotal, integrationCardTotal)
        : jaklingkoFlatTotal;
    const jaklingkoSavings = Math.max(0, regularCardTotal - jaklingkoCardTotal);

    const flatBenefitTriggered =
      withinThreeHours &&
      (tjTransjaboInRoute > 0 ? tjFamilyTotal > 10000 : tjRegularInRoute + extraTjCost > 5000);
    const beneficial = flatBenefitTriggered || jaklingkoSavings > 0;

    let jaklingkoLine = "Otomatis ikut plafon 3 jam";
    if (flatBenefitTriggered) {
      jaklingkoLine =
        tjTransjaboInRoute > 0 ? "Plafon Transjabodetabek Rp10.000 / 3 jam" : "Intramoda Rp5.000 / 3 jam";
    } else if (jaklingkoSavings > 0) {
      jaklingkoLine = "Untung lewat Tarif Integrasi";
    } else if (hasMikrotrans && tjTransjaboInRoute === 0 && tjRegularInRoute === 2000 && otherIntegratedRail === 0) {
      jaklingkoLine = "Tarif tunggal Mikrotrans Rp2.000 / 3 jam";
    }

    const jaklingkoCashback = fare.jaklingko_applied ? fare.jaklingko_cashback ?? 0 : 0;
    const jaklingkoTapDeducted = fare.jaklingko_applied
      ? fare.jaklingko_tap_deducted ?? fare.jaklingko_integrated_part
      : 0;

    return {
      regularCardTotal,
      integrationCardTotal,
      integrationStatus,
      integrationEligible: fare.jaklingko_eligible,
      jaklingkoCardTotal,
      beneficial,
      jaklingkoLine,
      jaklingkoCashback,
      jaklingkoTapDeducted,
      hasSeparateRail: totalSeparateCost > 0,
      baseItems,
      extraTjCost,
    };
  }, [activeOption, extraTjTaps]);

  return (
    <section className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-hud-navy flex items-center gap-2">
          <Calculator className="w-6 h-6 text-hud-cyan shrink-0" aria-hidden="true" />
          <span>Kalkulator Tarif Halte ke Halte</span>
        </h1>
        <p className="text-xs sm:text-sm text-hud-muted">
          Bandingkan tarif reguler, hak integrasi, dan flat JakLingko (khusus antar-halte).
        </p>
      </div>

      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            {STOP_PRESETS.map((preset) => {
              const isSelected =
                origin.stop_id === preset.origin.stop_id &&
                dest.stop_id === preset.dest.stop_id;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setOrigin(preset.origin);
                    setDest(preset.dest);
                    setSimulateMultiTapTj(false);
                  }}
                  className={`px-2.5 py-1 rounded-full border text-xs font-semibold transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-hud-cyan-tint text-hud-cyan-deep border-sky-300"
                      : "bg-hud-inset text-hud-ink border-hud-border hover:border-hud-cyan"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            aria-pressed={simulateMultiTapTj}
            onClick={() => setSimulateMultiTapTj((v) => !v)}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs font-bold transition-colors cursor-pointer self-start sm:self-auto shrink-0 ${
              simulateMultiTapTj
                ? "bg-emerald-600 text-white border-emerald-600"
                : "bg-hud-inset text-hud-ink border-hud-border hover:border-hud-cyan"
            }`}
          >
            <span
              aria-hidden="true"
              className={`w-2 h-2 rounded-full ${
                simulateMultiTapTj ? "bg-white" : "bg-slate-400"
              }`}
            />
            <span>Simulasi transit TJ ≥ 2x (3 jam)</span>
          </button>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <StopOnlyInput
            roleLabel="Halte atau stasiun asal"
            badgeText="A"
            badgeClass="bg-hud-cyan text-white"
            value={origin}
            placeholder="Ketik nama halte / stasiun awal..."
            onSelect={setOrigin}
          />

          <button
            type="button"
            onClick={() => {
              const prev = origin;
              setOrigin(dest);
              setDest(prev);
            }}
            aria-label="Tukar halte asal dan tujuan"
            title="Tukar halte asal dan tujuan"
            className="self-center w-9 h-9 rounded-xl border border-hud-border bg-hud-inset text-hud-muted hover:text-hud-cyan hover:border-hud-cyan flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <ArrowUpDown className="w-4 h-4" aria-hidden="true" />
          </button>

          <StopOnlyInput
            roleLabel="Halte atau stasiun tujuan"
            badgeText="B"
            badgeClass="bg-rose-600 text-white"
            value={dest}
            placeholder="Ketik nama halte / stasiun tujuan..."
            onSelect={setDest}
          />
        </div>

        {loading && !resp ? (
          <div className="rounded-xl bg-hud-inset border border-hud-border p-3.5 text-xs sm:text-sm font-medium text-hud-muted">
            Menghitung tarif antar-halte...
          </div>
        ) : error ? (
          <div role="alert" className="rounded-xl bg-rose-50 border border-rose-300 p-3.5 text-xs sm:text-sm text-rose-900">
            {error}
          </div>
        ) : !resp || resp.routes.length === 0 || !activeOption || !cardComparison ? (
          <div className="rounded-xl bg-hud-inset border border-hud-border p-3.5 text-xs sm:text-sm text-hud-muted">
            Tidak ditemukan rute transit antar kedua halte tersebut.
          </div>
        ) : (
          <div className="space-y-3.5 pt-2 border-t border-slate-100">
            <div className="rounded-xl bg-hud-inset border border-hud-border px-3 py-2 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <div className="flex items-center gap-1">
                  {resp.routes.map((opt, idx) => (
                    <button
                      key={opt.signature + idx}
                      type="button"
                      onClick={() => setSelectedIdx(idx)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer tabular-nums ${
                        idx === selectedIdx
                          ? "bg-hud-navy text-white border-hud-navy"
                          : "bg-white text-hud-ink border-hud-border hover:border-hud-cyan"
                      }`}
                    >
                      Opsi {idx + 1}
                    </button>
                  ))}
                </div>
                <TransitRibbon route={activeOption.transit_route} />
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-2.5 w-full sm:w-auto sm:ml-auto shrink-0">
                <span className="text-xs font-bold text-hud-muted tabular-nums">
                  {formatRange(activeOption.total_low, activeOption.total_high)}
                </span>
                <Link
                  href={buildStopMapHref(origin, dest)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white text-hud-cyan-deep border border-sky-300 text-xs font-bold hover:bg-hud-cyan hover:text-white transition-colors"
                >
                  <span>Lihat di Peta</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-hud-muted">
                    <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Kartu Reguler</span>
                  </span>
                </div>
                <div className="font-display text-2xl font-bold text-hud-navy tabular-nums">
                  {formatRupiah(cardComparison.regularCardTotal)}
                </div>
                <div className="text-xs text-hud-muted sm:truncate leading-snug">Tarif normal per moda</div>
              </div>

              <div
                className={`rounded-xl p-3.5 space-y-1 border ${
                  cardComparison.integrationEligible
                    ? "bg-sky-50/70 border-sky-300"
                    : "bg-slate-50 border-dashed border-slate-300"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-hud-cyan-deep">
                    <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Kartu Hak Integrasi</span>
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-white border border-sky-200 text-xs font-semibold text-hud-cyan-deep">
                    Non-JakLingko
                  </span>
                </div>
                <div className="font-display text-2xl font-bold text-hud-navy tabular-nums">
                  {formatRupiah(cardComparison.integrationCardTotal)}
                </div>
                <div className="text-xs font-semibold text-hud-cyan-deep sm:truncate leading-snug">
                  {cardComparison.integrationStatus}
                </div>
              </div>

              <div
                className={`rounded-xl p-3.5 space-y-1 border ${
                  cardComparison.beneficial
                    ? "bg-emerald-50/85 border-emerald-400"
                    : "bg-amber-50/60 border-dashed border-amber-400"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-hud-navy">
                    <CreditCard className="w-3.5 h-3.5 text-hud-cyan" aria-hidden="true" />
                    <span>Kartu JakLingko</span>
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-xs font-bold border ${
                      cardComparison.beneficial
                        ? "bg-emerald-600 text-white border-emerald-600"
                        : "bg-white text-amber-950 border-amber-300"
                    }`}
                  >
                    {cardComparison.beneficial ? "Untung" : "Belum Untung"}
                  </span>
                </div>
                <div className="font-display text-2xl font-bold text-hud-navy tabular-nums">
                  {formatRupiah(cardComparison.jaklingkoCardTotal)}
                </div>
                <div
                  className={`text-xs font-semibold sm:truncate leading-snug ${
                    cardComparison.beneficial ? "text-emerald-900" : "text-amber-950"
                  }`}
                >
                  {cardComparison.jaklingkoLine}
                </div>
              </div>
            </div>

            {cardComparison.jaklingkoCashback > 0 && extraTjTaps === 0 && (
              <div className="rounded-xl bg-amber-50/90 border border-amber-300 px-3.5 py-2.5 text-xs text-amber-950 leading-relaxed space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
                  <span>
                    Potongan awal kartu:{" "}
                    <strong>{formatRupiah(cardComparison.jaklingkoTapDeducted)}</strong> (tap-out
                    moda lanjutan Rp0)
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-amber-200/80 border border-amber-400 font-extrabold text-amber-950">
                    Cashback {formatRupiah(cardComparison.jaklingkoCashback)}
                  </span>
                </div>
                <p className="text-[11px] text-amber-900">
                  Daftarkan kartu (KUE) di <strong>Aplikasi JakLingko</strong> agar cashback
                  selisih tarif integrasi dapat di-cashout ke e-wallet.
                </p>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  aria-expanded={showDetails}
                  onClick={() => setShowDetails((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-hud-muted hover:text-hud-cyan-deep cursor-pointer transition-colors"
                >
                  <span>{showDetails ? "Tutup rincian" : "Lihat rincian"}</span>
                  {showDetails ? (
                    <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>

                <Link
                  href="/kartu"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-hud-cyan-deep hover:underline"
                >
                  <CreditCard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Kartu apa saja yang bisa dipakai?</span>
                </Link>
              </div>

              {showDetails && (
                <div className="rounded-xl bg-hud-inset border border-hud-border p-3.5 space-y-2 text-xs">
                  <div className="font-bold text-hud-ink">Rincian tarif &amp; catatan</div>
                  <div className="space-y-1">
                    {cardComparison.baseItems.map((it, i) => (
                      <div
                        key={`${it.mode}-${i}`}
                        className="flex items-center justify-between gap-3 text-hud-muted tabular-nums"
                      >
                        <span>{it.label}</span>
                        <strong className="text-hud-ink">{formatRupiah(it.amount ?? 0)}</strong>
                      </div>
                    ))}
                    {cardComparison.extraTjCost > 0 && (
                      <div className="flex items-center justify-between gap-3 text-hud-muted tabular-nums">
                        <span>Simulasi tap ulang TJ tambahan (1x × Rp5.000)</span>
                        <strong className="text-hud-ink">
                          {formatRupiah(cardComparison.extraTjCost)}
                        </strong>
                      </div>
                    )}
                  </div>
                  <p className="text-xs text-hud-muted pt-1.5 border-t border-slate-200 leading-relaxed">
                    Sesuai Pergub DKI Jakarta No. 31 Tahun 2026 (efektif 2 Januari 2027), intramoda
                    TransJakarta (BRT, Non-BRT, dan Mikrotrans) maksimal Rp5.000 selama 3 jam,
                    Mikrotrans tunggal Rp2.000/3 jam, Transjabodetabek Rp10.000/3 jam (naik &amp;
                    turun di Halte BRT tetap Rp5.000), dan integrasi antarmoda TJ/MRT/LRT Jakarta
                    maksimal Rp10.000/3 jam.
                    {cardComparison.hasSeparateRail
                      ? " KRL, LRT Jabodebek, dan Transbandara (SH2) dihitung terpisah."
                      : ""}
                    {cardComparison.jaklingkoCashback > 0 && extraTjTaps === 0
                      ? ` Potongan awal kartu ${formatRupiah(
                          cardComparison.jaklingkoTapDeducted
                        )}, cashback ${formatRupiah(
                          cardComparison.jaklingkoCashback
                        )} (daftarkan KUE di Aplikasi JakLingko untuk cashout ke e-wallet).`
                      : ""}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
