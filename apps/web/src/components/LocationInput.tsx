"use client";

import React, { useEffect, useRef, useState } from "react";
import { MapPin, Search, X, Crosshair } from "lucide-react";
import { fetchGeocode, fetchReverse } from "@/lib/api";
import {
  isStopsIndexReady,
  preloadStopsIndex,
  searchLocalStopsIndex,
} from "@/lib/stops-index";
import type { GeoPoint, PlaceSuggestion } from "@/lib/types";

const STOP_INTENT_WORDS = new Set([
  "halte",
  "hlt",
  "stasiun",
  "sta",
  "mrt",
  "krl",
  "lrt",
  "transjakarta",
  "busway",
  "jaklingko",
  "mikrotrans",
]);

const TJ_PLACE_NEXT_WORDS = new Set([
  "barat",
  "priok",
  "duren",
  "gedong",
  "karang",
  "rejo",
]);

function isStopIntentQuery(raw: string): boolean {
  const tokens = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return false;
  if (tokens.some((t) => STOP_INTENT_WORDS.has(t))) return true;
  for (let i = 0; i < tokens.length - 1; i++) {
    if (tokens[i] === "bus" && tokens[i + 1] === "stop") return true;
  }
  if (tokens[0] === "st") return true;
  if (tokens[0] === "tj" && !TJ_PLACE_NEXT_WORDS.has(tokens[1] ?? "")) return true;
  return false;
}

const LOCAL_SUGGESTION_CACHE = new Map<string, PlaceSuggestion[]>();
const MAX_LOCAL_CACHE_ENTRIES = 100;

function readLocalCache(key: string): PlaceSuggestion[] | undefined {
  return LOCAL_SUGGESTION_CACHE.get(key);
}

function writeLocalCache(key: string, items: PlaceSuggestion[]): void {
  if (LOCAL_SUGGESTION_CACHE.has(key)) {
    LOCAL_SUGGESTION_CACHE.delete(key);
  } else if (LOCAL_SUGGESTION_CACHE.size >= MAX_LOCAL_CACHE_ENTRIES) {
    const oldest = LOCAL_SUGGESTION_CACHE.keys().next().value;
    if (oldest !== undefined) LOCAL_SUGGESTION_CACHE.delete(oldest);
  }
  LOCAL_SUGGESTION_CACHE.set(key, items);
}

interface LocationInputProps {
  roleType: "origin" | "dest";
  value: GeoPoint | null;
  placeholder: string;
  isPinArmed: boolean;
  variant?: "compact" | "hero";
  autoFocus?: boolean;
  hidePinButton?: boolean;
  hideGpsButton?: boolean;
  onSelectPoint: (pt: GeoPoint) => void;
  onClear?: () => void;
  onTogglePinMode: () => void;
}

export function LocationInput({
  roleType,
  value,
  placeholder,
  isPinArmed,
  variant = "compact",
  autoFocus = false,
  hidePinButton = false,
  hideGpsButton = false,
  onSelectPoint,
  onClear,
  onTogglePinMode,
}: LocationInputProps) {
  const [text, setText] = useState(value?.label ?? "");
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [loadingLocal, setLoadingLocal] = useState(false);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [searchedQuery, setSearchedQuery] = useState("");
  const [offlineFallback, setOfflineFallback] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [openDropdown, setOpenDropdown] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [locatingGps, setLocatingGps] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    preloadStopsIndex().catch(() => {});
  }, []);

  useEffect(() => {
    if (autoFocus && typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches) {
      const id = setTimeout(() => inputRef.current?.focus(), 30);
      return () => clearTimeout(id);
    }
  }, [autoFocus]);

  useEffect(() => {
    setText(value?.label ?? "");
    setSuggestions([]);
    setSearchError(null);
    setOpenDropdown(false);
  }, [value?.label, value?.lat, value?.lon]);

  useEffect(() => {
    const handleOutside = (ev: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setOpenDropdown(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const cancelSearch = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  };

  const runSearch = async (queryText: string, forceRemote = false) => {
    const q = queryText.trim();
    if (q.length < 2) {
      cancelSearch();
      setSuggestions([]);
      setSearchError(null);
      setOpenDropdown(false);
      setLoadingLocal(false);
      setLoadingRemote(false);
      setSearchedQuery("");
      return;
    }

    cancelSearch();
    const controller = new AbortController();
    abortRef.current = controller;
    setOpenDropdown(true);
    setActiveIndex(-1);
    setSearchError(null);
    setOfflineFallback(false);

    const qKey = q.toLowerCase();
    const stopIntent = isStopIntentQuery(q);
    if (stopIntent) {
      if (!forceRemote && isStopsIndexReady()) {
        const instantStops = searchLocalStopsIndex(q, 8);
        if (instantStops.length > 0) {
          setSuggestions(instantStops);
          setLoadingLocal(false);
          setLoadingRemote(false);
          setSearchedQuery(q);
          return;
        }
      }
      const stopCacheKey = `stops|${qKey}`;
      const cachedStops = !forceRemote ? readLocalCache(stopCacheKey) : undefined;
      if (cachedStops && cachedStops.length > 0) {
        setSuggestions(cachedStops);
        setLoadingLocal(false);
        setLoadingRemote(false);
        setSearchedQuery(q);
        return;
      }
      setLoadingLocal(true);
      try {
        const stopsRes = await fetchGeocode(q, "stops", controller.signal);
        if (controller.signal.aborted) return;
        writeLocalCache(stopCacheKey, stopsRes.results);
        if (stopsRes.results.length > 0) {
          setSuggestions(stopsRes.results);
          setLoadingLocal(false);
          setLoadingRemote(false);
          setSearchedQuery(q);
          return;
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : "Gagal terhubung ke server";
        setSuggestions([]);
        setSearchError(`Server pencari sedang sibuk / tidak merespons (${msg}).`);
        setLoadingLocal(false);
        setLoadingRemote(false);
        setSearchedQuery(q);
        return;
      }
    }

    const instantStops =
      !forceRemote && isStopsIndexReady() ? searchLocalStopsIndex(q, 8) : [];
    let localHits = 0;
    const localCacheKey = `local|${qKey}`;
    const cachedLocal = !forceRemote ? readLocalCache(localCacheKey) : undefined;
    if (cachedLocal && cachedLocal.length > 0) {
      localHits = cachedLocal.length;
      setSuggestions(cachedLocal);
      setLoadingLocal(false);
      setSearchedQuery(q);
    } else {
      if (instantStops.length > 0) {
        setSuggestions(instantStops);
        setSearchedQuery(q);
      }
      setLoadingLocal(instantStops.length === 0);
      setLoadingRemote(false);
      try {
        const localRes = await fetchGeocode(q, "local", controller.signal);
        if (controller.signal.aborted) return;
        localHits = localRes.results.length;
        writeLocalCache(localCacheKey, localRes.results);
        setSuggestions(localRes.results.length > 0 ? localRes.results : instantStops);
        setSearchedQuery(q);
      } catch (err) {
        if (controller.signal.aborted) return;
        if (instantStops.length > 0) {
          setSuggestions(instantStops);
          setOfflineFallback(true);
          setLoadingLocal(false);
          setLoadingRemote(false);
          setSearchedQuery(q);
          return;
        }
        const msg = err instanceof Error ? err.message : "Gagal terhubung ke server";
        setSuggestions([]);
        setSearchError(`Server pencari sedang sibuk / tidak merespons (${msg}).`);
        setLoadingLocal(false);
        setLoadingRemote(false);
        setSearchedQuery(q);
        return;
      } finally {
        if (!controller.signal.aborted) {
          setLoadingLocal(false);
        }
      }
    }

    if (!forceRemote && (localHits >= 3 || q.length < 3)) {
      setLoadingRemote(false);
      return;
    }

    const fullCacheKey = `full|${qKey}`;
    const cachedFull = !forceRemote ? readLocalCache(fullCacheKey) : undefined;
    if (cachedFull && cachedFull.length > 0) {
      setSuggestions(cachedFull);
      setLoadingRemote(false);
      setSearchedQuery(q);
      return;
    }

    setLoadingRemote(true);
    try {
      const fullRes = await fetchGeocode(q, "full", controller.signal);
      if (controller.signal.aborted) return;
      if (!fullRes.offline_fallback) {
        writeLocalCache(fullCacheKey, fullRes.results);
      }
      setSuggestions(fullRes.results);
      setOfflineFallback(fullRes.offline_fallback);
      setSearchedQuery(q);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (localHits > 0) {
        setOfflineFallback(true);
      } else {
        const msg = err instanceof Error ? err.message : "Gagal terhubung ke server";
        setSearchError(`Server pencari sedang sibuk / tidak merespons (${msg}).`);
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoadingRemote(false);
      }
    }
  };

  const handleInputChange = (val: string) => {
    setText(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const trimmed = val.trim();
    if (trimmed.length < 2) {
      cancelSearch();
      setSuggestions([]);
      setSearchError(null);
      setOpenDropdown(false);
      setLoadingLocal(false);
      setLoadingRemote(false);
      setSearchedQuery("");
      return;
    }
    const stopIntent = isStopIntentQuery(trimmed);
    if (isStopsIndexReady()) {
      const instantStops = searchLocalStopsIndex(trimmed, 8);
      if (instantStops.length > 0) {
        setSuggestions(instantStops);
        setOpenDropdown(true);
        setSearchError(null);
        setOfflineFallback(false);
        setSearchedQuery(trimmed);
        if (stopIntent) {
          cancelSearch();
          setLoadingLocal(false);
          setLoadingRemote(false);
          return;
        }
      }
    }
    debounceRef.current = setTimeout(() => {
      runSearch(val);
    }, stopIntent ? 75 : 300);
  };

  const handlePickSuggestion = (item: PlaceSuggestion) => {
    cancelSearch();
    setOpenDropdown(false);
    setSuggestions([]);
    onSelectPoint({
      label: item.label,
      lat: item.lat,
      lon: item.lon,
      stop_id: item.stop_id ?? null,
    });
  };

  const handleUseGps = () => {
    if (!navigator.geolocation || locatingGps) return;
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        let label = `Lokasi Saya (${lat.toFixed(4)}, ${lon.toFixed(4)})`;
        try {
          const rev = await fetchReverse(lat, lon);
          if (rev.label) label = rev.label;
        } catch {
        }
        setLocatingGps(false);
        onSelectPoint({ label, lat, lon, stop_id: null });
      },
      () => {
        setLocatingGps(false);
      },
      { enableHighAccuracy: true, timeout: 7000 }
    );
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (suggestions.length > 0) {
        setOpenDropdown(true);
        setActiveIndex((prev) => (prev + 1) % suggestions.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (suggestions.length > 0) {
        setOpenDropdown(true);
        setActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (openDropdown && activeIndex >= 0 && suggestions[activeIndex]) {
        handlePickSuggestion(suggestions[activeIndex]);
      } else {
        runSearch(text);
      }
    } else if (e.key === "Escape") {
      setOpenDropdown(false);
    }
  };

  const pinLabel = roleType === "origin" ? "Pin A" : "Pin B";
  const isHero = variant === "hero";

  return (
    <div ref={wrapRef} className="relative">
      <div
        className={`flex items-center gap-1 sm:gap-1.5 border border-hud-border bg-white focus-within:border-hud-cyan focus-within:ring-2 focus-within:ring-hud-cyan/20 transition-all ${
          isHero ? "rounded-xl px-3 py-2.5 shadow-xs" : "rounded-lg px-2 sm:px-2.5 py-1.5"
        }`}
      >
        <input
          ref={inputRef}
          type="search"
          value={text}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => {
            if (!isStopsIndexReady()) {
              preloadStopsIndex().catch(() => {});
            }
            if (suggestions.length > 0) setOpenDropdown(true);
          }}
          placeholder={placeholder}
          aria-label={roleType === "origin" ? "Titik Asal (A)" : "Titik Tujuan (B)"}
          autoComplete="off"
          maxLength={120}
          className={`w-full min-w-0 bg-transparent font-medium text-hud-ink placeholder:text-slate-500 focus:outline-none ${
            isHero ? "text-base sm:text-sm" : "text-base sm:text-[0.8125rem]"
          }`}
        />

        <button
          type="button"
          onClick={() => runSearch(text, true)}
          title={roleType === "origin" ? "Cari alamat asal" : "Cari alamat tujuan"}
          aria-label={roleType === "origin" ? "Cari titik asal" : "Cari titik tujuan"}
          className="hidden sm:inline-flex p-1.5 rounded-md text-hud-muted hover:text-hud-ink hover:bg-hud-inset shrink-0 cursor-pointer"
        >
          <Search className="w-4 h-4" aria-hidden="true" />
        </button>

        {roleType === "origin" && !hideGpsButton && (
          <button
            type="button"
            onClick={handleUseGps}
            disabled={locatingGps}
            title="Gunakan lokasi GPS saat ini sebagai Asal (A)"
            aria-label="Gunakan GPS saat ini"
            className="p-1 sm:p-1.5 rounded-md text-hud-muted hover:text-hud-cyan hover:bg-hud-cyan-tint disabled:opacity-50 shrink-0 cursor-pointer"
          >
            <Crosshair className={`w-4 h-4 ${locatingGps ? "animate-spin" : ""}`} aria-hidden="true" />
          </button>
        )}

        {(text || value) && onClear && (
          <button
            type="button"
            onClick={() => {
              cancelSearch();
              setText("");
              setSuggestions([]);
              setSearchError(null);
              setOpenDropdown(false);
              onClear();
            }}
            title="Kosongkan"
            aria-label="Kosongkan"
            className="p-1 sm:p-1.5 rounded-md text-hud-muted hover:text-rose-700 hover:bg-rose-50 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        )}

        {!hidePinButton && (
          <button
            type="button"
            onClick={onTogglePinMode}
            aria-label={pinLabel}
            title={`Klik titik mana saja di peta sebagai ${roleType === "origin" ? "Asal (A)" : "Tujuan (B)"}`}
            className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-lg text-xs font-bold transition-colors shrink-0 cursor-pointer ${
              isPinArmed
                ? "bg-hud-cyan text-white"
                : "bg-hud-inset border border-hud-border text-hud-ink hover:bg-hud-cyan hover:text-white hover:border-hud-cyan"
            }`}
          >
            <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">{pinLabel}</span>
          </button>
        )}
      </div>

      {openDropdown && (
        <div
          role="listbox"
          aria-label={roleType === "origin" ? "Saran titik asal" : "Saran titik tujuan"}
          className="absolute left-0 right-0 top-full mt-1 z-50 max-h-60 overflow-y-auto slim-scroll rounded-md border border-hud-border bg-white shadow-xl divide-y divide-slate-100"
        >
          {suggestions.map((item, idx) => (
            <button
              key={`${item.label}-${item.lat}-${item.lon}-${idx}`}
              type="button"
              role="option"
              aria-selected={idx === activeIndex}
              onClick={() => handlePickSuggestion(item)}
              className={`w-full text-left px-3 py-2 flex flex-col gap-0.5 transition-colors cursor-pointer ${
                idx === activeIndex ? "bg-hud-cyan-tint" : "hover:bg-hud-inset"
              }`}
            >
              <span className="flex items-center justify-between gap-2 w-full">
                <span className="text-[0.8125rem] font-bold text-hud-ink leading-snug truncate">
                  {item.label}
                </span>
                {item.source === "stop" && (
                  <span className="px-1.5 py-0.5 rounded bg-hud-cyan-tint text-hud-cyan-deep text-xs font-bold shrink-0">
                    Halte/Stasiun
                  </span>
                )}
              </span>
              <span className="text-xs text-hud-muted leading-snug">{item.sublabel}</span>
            </button>
          ))}

          {loadingLocal && suggestions.length === 0 && (
            <div className="px-3 py-2 text-xs font-medium text-hud-muted bg-hud-inset">
              Mencari halte &amp; alamat...
            </div>
          )}

          {loadingRemote && (
            <div className="px-3 py-2 text-xs font-medium text-hud-muted bg-hud-inset">
              Mencari alamat OSM lainnya...
            </div>
          )}

          {!loadingLocal && !loadingRemote && searchError && suggestions.length === 0 && (
            <div role="alert" className="px-3 py-2 text-xs font-medium text-rose-700 bg-rose-50">
              {searchError}
            </div>
          )}

          {!loadingLocal &&
            !loadingRemote &&
            !searchError &&
            suggestions.length === 0 &&
            searchedQuery === text.trim() &&
            searchedQuery.length >= 2 && (
              <div className="px-3 py-2 text-xs text-hud-muted">
                Tidak ditemukan alamat untuk &ldquo;{text.trim()}&rdquo;.
                {offlineFallback && " (Pencari alamat sedang offline — gunakan tombol Pin di peta.)"}
              </div>
            )}
        </div>
      )}
    </div>
  );
}
