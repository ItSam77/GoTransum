"use client";

import React from "react";
import { ArrowUpDown, ChevronUp } from "lucide-react";
import { LocationInput } from "./LocationInput";
import type { GeoPoint } from "@/lib/types";

export interface RoutePreset {
  label: string;
  origin: GeoPoint;
  dest: GeoPoint;
}

export const JABODETABEK_PRESETS: RoutePreset[] = [
  {
    label: "Blok M → Monas",
    origin: { label: "Blok M", lat: -6.2442, lon: 106.8012 },
    dest: { label: "Monas", lat: -6.1754, lon: 106.8272 },
  },
  {
    label: "HI → Kota Tua",
    origin: { label: "Bundaran HI", lat: -6.195, lon: 106.823 },
    dest: { label: "Kota Tua Jakarta", lat: -6.1352, lon: 106.8133 },
  },
  {
    label: "BSD → Kemang",
    origin: { label: "BSD City", lat: -6.3018, lon: 106.6524 },
    dest: { label: "Jl. Kemang Raya", lat: -6.2608, lon: 106.8135 },
  },
  {
    label: "Cikarang → GI",
    origin: { label: "Cikarang", lat: -6.258, lon: 107.145 },
    dest: { label: "Grand Indonesia", lat: -6.1951, lon: 106.82 },
  },
];

interface RouteComposerProps {
  activeTab: "route" | "recommendations" | "itinerary";
  origin: GeoPoint | null;
  dest: GeoPoint | null;
  pickMode: "origin" | "dest" | null;
  statusMessage: string;
  isBusy: boolean;
  onSelectOrigin: (pt: GeoPoint) => void;
  onSelectDest: (pt: GeoPoint) => void;
  onClearOrigin: () => void;
  onClearDest: () => void;
  onSwap: () => void;
  onResetAll: () => void;
  onTogglePinMode: (which: "origin" | "dest") => void;
  onApplyPreset: (preset: RoutePreset) => void;
  onCollapseHud?: () => void;
}

export function RouteComposer({
  activeTab,
  origin,
  dest,
  pickMode,
  statusMessage,
  isBusy,
  onSelectOrigin,
  onSelectDest,
  onClearOrigin,
  onClearDest,
  onSwap,
  onResetAll,
  onTogglePinMode,
  onApplyPreset,
  onCollapseHud,
}: RouteComposerProps) {
  const showDest = activeTab === "route";

  return (
    <section
      aria-label="Titik asal dan tujuan"
      className="hud-surface rounded-lg p-3 relative z-30 shrink-0"
    >
      <div className="flex items-stretch gap-2">
        {/* Tactical Vector Rail A -> B */}
        <div className="flex flex-col items-center justify-center py-1 shrink-0" aria-hidden="true">
          <span className="w-5 h-5 rounded-sm bg-hud-cyan text-white font-display text-xs font-bold flex items-center justify-center">
            A
          </span>
          {showDest && (
            <>
              <span className="w-0.5 flex-1 my-1 border-l-2 border-dotted border-slate-400 min-h-[16px]" />
              <span className="w-5 h-5 rounded-sm bg-rose-600 text-white font-display text-xs font-bold flex items-center justify-center">
                B
              </span>
            </>
          )}
        </div>

        {/* Inputs */}
        <div className="flex-1 min-w-0 flex flex-col gap-1.5">
          <LocationInput
            roleType="origin"
            value={origin}
            placeholder="Asal: alamat / stasiun..."
            isPinArmed={pickMode === "origin"}
            onSelectPoint={onSelectOrigin}
            onClear={onClearOrigin}
            onTogglePinMode={() => onTogglePinMode("origin")}
          />

          {showDest && (
            <LocationInput
              roleType="dest"
              value={dest}
              placeholder="Tujuan: mal / alamat..."
              isPinArmed={pickMode === "dest"}
              onSelectPoint={onSelectDest}
              onClear={onClearDest}
              onTogglePinMode={() => onTogglePinMode("dest")}
            />
          )}
        </div>

        {showDest && (
          <button
            type="button"
            onClick={onSwap}
            title="Tukar Asal dan Tujuan"
            aria-label="Tukar Asal A dan Tujuan B"
            className="self-center w-8 h-8 rounded-md border border-hud-border bg-hud-inset text-hud-muted hover:text-hud-cyan hover:border-hud-cyan flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <ArrowUpDown className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Quick Presets */}
      <div className="mt-2.5 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1 flex-wrap">
          <span className="text-xs font-bold text-hud-muted">Coba:</span>
          {JABODETABEK_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => onApplyPreset(preset)}
              className="text-xs font-semibold px-2 py-0.5 rounded bg-hud-inset border border-hud-border text-hud-ink hover:bg-hud-cyan-tint hover:text-hud-cyan-deep hover:border-hud-cyan transition-colors cursor-pointer"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {(origin || dest) && (
          <button
            type="button"
            onClick={onResetAll}
            title="Reset semua pin A dan B"
            className="text-xs font-bold text-hud-muted hover:text-rose-700 cursor-pointer"
          >
            Reset
          </button>
        )}
      </div>

      {/* Compact Telemetry Status + Collapse HUD control */}
      <div className="mt-2 pt-2 border-t border-slate-200 flex items-center justify-between gap-2 text-xs text-hud-muted">
        <div aria-live="polite" className="flex items-center gap-1.5 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isBusy ? "bg-amber-500 animate-pulse" : "bg-hud-cyan"
            }`}
            aria-hidden="true"
          />
          <span className="truncate font-medium text-hud-ink">{statusMessage}</span>
        </div>

        {onCollapseHud && (
          <button
            type="button"
            onClick={onCollapseHud}
            title="Sembunyikan panel HUD agar peta lebih luas"
            className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-hud-inset border border-hud-border text-xs font-semibold text-hud-muted hover:text-hud-ink shrink-0 cursor-pointer"
          >
            <ChevronUp className="w-3.5 h-3.5 -rotate-90" aria-hidden="true" />
            <span>Sembunyikan</span>
          </button>
        )}
      </div>
    </section>
  );
}
