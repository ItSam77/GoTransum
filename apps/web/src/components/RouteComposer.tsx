"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpDown, ChevronLeft, Home, Pencil } from "lucide-react";
import { LocationInput } from "./LocationInput";
import { GoTransitMark } from "./WelcomeFlow";
import type { GeoPoint } from "@/lib/types";

interface RouteComposerProps {
  origin: GeoPoint | null;
  dest: GeoPoint | null;
  pickMode: "origin" | "dest" | null;
  statusMessage: string;
  isBusy: boolean;
  latencyMs: number | null;
  onSelectOrigin: (pt: GeoPoint) => void;
  onSelectDest: (pt: GeoPoint) => void;
  onClearOrigin: () => void;
  onClearDest: () => void;
  onSwap: () => void;
  onResetAll: () => void;
  onTogglePinMode: (which: "origin" | "dest") => void;
  onRestartWelcome?: () => void;
  onCollapseHud?: () => void;
  hasRoutes?: boolean;
  mobileEditing?: boolean;
  onMobileEditingChange?: (editing: boolean) => void;
}

export function RouteComposer({
  origin,
  dest,
  pickMode,
  statusMessage,
  isBusy,
  latencyMs,
  onSelectOrigin,
  onSelectDest,
  onClearOrigin,
  onClearDest,
  onSwap,
  onResetAll,
  onTogglePinMode,
  onRestartWelcome: _onRestartWelcome,
  onCollapseHud,
  hasRoutes = false,
  mobileEditing: controlledMobileEditing,
  onMobileEditingChange,
}: RouteComposerProps) {
  const [internalMobileEditing, setInternalMobileEditing] = useState(false);

  const isMobileEditing = controlledMobileEditing ?? internalMobileEditing;
  const setIsMobileEditing = onMobileEditingChange ?? setInternalMobileEditing;

  useEffect(() => {
    if (hasRoutes && origin && dest && controlledMobileEditing === undefined) {
      setInternalMobileEditing(false);
    }
  }, [hasRoutes, origin?.lat, origin?.lon, dest?.lat, dest?.lon, controlledMobileEditing]);

  const showCompactMobile = Boolean(hasRoutes && origin && dest && !isMobileEditing);

  return (
    <section
      aria-label="Navigasi rute GoTransum"
      className="maps-surface rounded-2xl p-2.5 sm:p-3.5 relative z-30 shrink-0 space-y-2 sm:space-y-2.5"
    >
      {showCompactMobile && origin && dest && (
        <div className="md:hidden">
          <div className="flex items-center gap-1.5">
            <Link
              href="/"
              aria-label="Kembali ke Beranda"
              title="Kembali ke Beranda"
              className="p-2 rounded-xl border border-hud-border bg-hud-inset text-hud-ink hover:text-hud-cyan-deep hover:border-hud-cyan shrink-0 transition-colors"
            >
              <Home className="w-4 h-4" aria-hidden="true" />
            </Link>

            <button
              type="button"
              onClick={() => setIsMobileEditing(true)}
              aria-label="Ubah alamat asal dan tujuan"
              className="flex-1 min-w-0 rounded-xl bg-hud-inset border border-hud-border px-2.5 py-1.5 flex items-center justify-between gap-2 text-left hover:border-hud-cyan cursor-pointer transition-colors"
            >
              <div className="min-w-0 space-y-0.5 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-hud-cyan shrink-0" aria-hidden="true" />
                  <span className="text-xs font-bold text-hud-ink truncate">{origin.label}</span>
                </div>
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-rose-600 shrink-0" aria-hidden="true" />
                  <span className="text-xs font-bold text-hud-ink truncate">{dest.label}</span>
                </div>
              </div>
              <Pencil className="w-3.5 h-3.5 text-hud-muted shrink-0" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={onSwap}
              title="Tukar Asal dan Tujuan"
              aria-label="Tukar Asal A dan Tujuan B"
              className="p-2 rounded-xl border border-hud-border bg-hud-inset text-hud-muted hover:text-hud-cyan hover:border-hud-cyan shrink-0 cursor-pointer"
            >
              <ArrowUpDown className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      <div className={showCompactMobile ? "hidden md:block space-y-2.5" : "space-y-2 sm:space-y-2.5"}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <GoTransitMark className="w-6 h-6 shrink-0" />
            <h1 className="font-display text-sm font-bold text-hud-navy tracking-tight truncate">
              GoTransum
            </h1>
            {latencyMs !== null && (
              <span className="hidden sm:inline-flex whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full bg-hud-inset border border-hud-border text-xs font-bold text-hud-muted tabular-nums">
                {Math.round(latencyMs)} ms
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <Link
              href="/"
              title="Kembali ke Beranda & Berita GoTransum"
              aria-label="Kembali ke Beranda"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep transition-colors"
            >
              <Home className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Beranda</span>
            </Link>

            {hasRoutes && isMobileEditing && (
              <button
                type="button"
                onClick={() => setIsMobileEditing(false)}
                className="md:hidden px-2.5 py-1.5 rounded-lg bg-hud-cyan text-white text-xs font-bold cursor-pointer"
              >
                Selesai
              </button>
            )}

            {onCollapseHud && (
              <button
                type="button"
                onClick={onCollapseHud}
                title="Sembunyikan panel agar peta lebih luas"
                aria-label="Sembunyikan panel rute"
                className="hidden md:inline-flex items-center justify-center p-1.5 rounded-lg bg-hud-inset border border-hud-border text-hud-muted hover:text-hud-ink cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-stretch gap-2">
          <div className="flex flex-col items-center justify-center py-1.5 shrink-0" aria-hidden="true">
            <span className="w-5 h-5 rounded-full bg-hud-cyan text-white font-display text-xs font-bold flex items-center justify-center shadow-xs">
              A
            </span>
            <span className="w-0.5 flex-1 my-1 border-l-2 border-dotted border-slate-400 min-h-[16px]" />
            <span className="w-5 h-5 rounded-full bg-rose-600 text-white font-display text-xs font-bold flex items-center justify-center shadow-xs">
              B
            </span>
          </div>

          <div className="flex-1 min-w-0 flex flex-col gap-1.5">
            <LocationInput
              roleType="origin"
              value={origin}
              placeholder="Lokasi awal / stasiun..."
              isPinArmed={pickMode === "origin"}
              onSelectPoint={onSelectOrigin}
              onClear={onClearOrigin}
              onTogglePinMode={() => onTogglePinMode("origin")}
            />

            <LocationInput
              roleType="dest"
              value={dest}
              placeholder="Mau ke mana?"
              isPinArmed={pickMode === "dest"}
              onSelectPoint={onSelectDest}
              onClear={onClearDest}
              onTogglePinMode={() => onTogglePinMode("dest")}
            />
          </div>

          <button
            type="button"
            onClick={onSwap}
            title="Tukar Asal dan Tujuan"
            aria-label="Tukar Asal A dan Tujuan B"
            className="self-center w-8 h-8 rounded-lg border border-hud-border bg-hud-inset text-hud-muted hover:text-hud-cyan hover:border-hud-cyan flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <ArrowUpDown className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div
          className={`${
            hasRoutes ? "hidden md:flex" : "flex"
          } pt-2 border-t border-slate-200 items-center justify-between gap-2 text-xs text-hud-muted min-w-0`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                isBusy ? "bg-amber-500 animate-pulse" : "bg-hud-cyan"
              }`}
              aria-hidden="true"
            />
            <span aria-live="polite" className="truncate font-medium text-hud-ink">
              {statusMessage}
            </span>
          </div>

          {(origin || dest) && (
            <button
              type="button"
              onClick={onResetAll}
              title="Kosongkan asal dan tujuan"
              className="text-xs font-bold text-hud-muted hover:text-rose-700 cursor-pointer shrink-0"
            >
              Reset
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
