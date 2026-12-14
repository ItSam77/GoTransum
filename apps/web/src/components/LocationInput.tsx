"use client";

import React, { useEffect, useRef, useState } from "react";
import { MapPin, Search, X, Crosshair } from "lucide-react";
import { fetchGeocode, fetchReverse } from "@/lib/api";
import type { GeoPoint, PlaceSuggestion } from "@/lib/types";

interface LocationInputProps {
  roleType: "origin" | "dest";
  value: GeoPoint | null;
  placeholder: string;
  isPinArmed: boolean;
  onSelectPoint: (pt: GeoPoint) => void;
  onClear?: () => void;
  onTogglePinMode: () => void;
}

export function LocationInput({
  roleType,
  value,
  placeholder,
  isPinArmed,
  onSelectPoint,
  onClear,
  onTogglePinMode,
}: LocationInputProps) {
  const [text, setText] = useState(value?.label ?? "");
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [offlineFallback, setOfflineFallback] = useState(false);
  const [openDropdown, setOpenDropdown] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [locatingGps, setLocatingGps] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setText(value?.label ?? "");
    setSuggestions([]);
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

  const runSearch = async (queryText: string) => {
    const q = queryText.trim();
    if (q.length < 2) {
      cancelSearch();
      setSuggestions([]);
      setOpenDropdown(false);
      setLoadingRemote(false);
      return;
    }

    cancelSearch();
    const controller = new AbortController();
    abortRef.current = controller;
    setOpenDropdown(true);
    setActiveIndex(-1);

    try {
      const localRes = await fetchGeocode(q, "local", controller.signal);
      if (controller.signal.aborted) return;
      if (localRes.results.length > 0) {
        setSuggestions(localRes.results);
      }

      setLoadingRemote(true);
      const fullRes = await fetchGeocode(q, "full", controller.signal);
      if (controller.signal.aborted) return;
      setSuggestions(fullRes.results);
      setOfflineFallback(fullRes.offline_fallback);
    } catch {
      // ignore aborted requests
    } finally {
      if (!controller.signal.aborted) {
        setLoadingRemote(false);
      }
    }
  };

  const handleInputChange = (val: string) => {
    setText(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (val.trim().length < 2) {
      cancelSearch();
      setSuggestions([]);
      setOpenDropdown(false);
      return;
    }
    debounceRef.current = setTimeout(() => {
      runSearch(val);
    }, 200);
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
          // keep fallback label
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

  return (
    <div ref={wrapRef} className="relative">
      <div className="flex items-center gap-1 rounded-md border border-hud-border bg-white px-2 py-1 focus-within:border-hud-cyan focus-within:ring-2 focus-within:ring-hud-cyan/20 transition-all">
        <input
          type="search"
          value={text}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => {
            if (suggestions.length > 0) setOpenDropdown(true);
          }}
          placeholder={placeholder}
          aria-label={roleType === "origin" ? "Titik Asal (A)" : "Titik Tujuan (B)"}
          autoComplete="off"
          className="w-full min-w-0 bg-transparent text-[0.8125rem] font-medium text-hud-ink placeholder:text-slate-500 focus:outline-none"
        />

        <button
          type="button"
          onClick={() => runSearch(text)}
          title={roleType === "origin" ? "Cari alamat asal" : "Cari alamat tujuan"}
          aria-label={roleType === "origin" ? "Cari titik asal" : "Cari titik tujuan"}
          className="p-1 rounded text-hud-muted hover:text-hud-ink hover:bg-hud-inset shrink-0 cursor-pointer"
        >
          <Search className="w-3.5 h-3.5" aria-hidden="true" />
        </button>

        {roleType === "origin" && (
          <button
            type="button"
            onClick={handleUseGps}
            disabled={locatingGps}
            title="Gunakan lokasi GPS saat ini sebagai Asal (A)"
            aria-label="Gunakan GPS saat ini"
            className="p-1 rounded text-hud-muted hover:text-hud-cyan hover:bg-hud-cyan-tint disabled:opacity-50 shrink-0 cursor-pointer"
          >
            <Crosshair className={`w-3.5 h-3.5 ${locatingGps ? "animate-spin" : ""}`} aria-hidden="true" />
          </button>
        )}

        {(text || value) && onClear && (
          <button
            type="button"
            onClick={() => {
              cancelSearch();
              setText("");
              setSuggestions([]);
              setOpenDropdown(false);
              onClear();
            }}
            title="Kosongkan"
            aria-label="Kosongkan"
            className="p-1 rounded text-hud-muted hover:text-rose-700 hover:bg-rose-50 shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          onClick={onTogglePinMode}
          title={`Klik titik mana saja di peta sebagai ${roleType === "origin" ? "Asal (A)" : "Tujuan (B)"}`}
          className={`inline-flex items-center gap-1 px-2 py-1 hud-chamfer text-xs font-bold transition-colors shrink-0 cursor-pointer ${
            isPinArmed
              ? "bg-hud-cyan text-white"
              : "bg-hud-navy text-white hover:bg-hud-cyan"
          }`}
        >
          <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{pinLabel}</span>
        </button>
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
              <span className="text-[0.8125rem] font-bold text-hud-ink leading-snug">
                {item.label}
              </span>
              <span className="text-xs text-hud-muted leading-snug">{item.sublabel}</span>
            </button>
          ))}

          {loadingRemote && (
            <div className="px-3 py-2 text-xs font-medium text-hud-muted bg-hud-inset">
              Mencari alamat OSM lainnya...
            </div>
          )}

          {!loadingRemote && suggestions.length === 0 && text.trim().length >= 2 && (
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
