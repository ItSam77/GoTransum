"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  ArrowUpDown,
  Calendar,
  ChevronLeft,
  Clock,
  Home,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import { LocationInput } from "./LocationInput";
import { GoTransitMark } from "./WelcomeFlow";
import type { GeoPoint } from "@/lib/types";

interface RouteComposerProps {
  origin: GeoPoint | null;
  dest: GeoPoint | null;
  pickMode: "origin" | "dest" | null;
  statusMessage: string;
  isBusy: boolean;
  departTime: string;
  onDepartTimeChange: (v: string) => void;
  dayType: string;
  onDayTypeChange: (v: string) => void;
  period: string;
  onPeriodChange: (v: string) => void;
  useIntegration: boolean;
  onUseIntegrationChange: (v: boolean) => void;
  latencyMs: number | null;
  onSelectOrigin: (pt: GeoPoint) => void;
  onSelectDest: (pt: GeoPoint) => void;
  onClearOrigin: () => void;
  onClearDest: () => void;
  onSwap: () => void;
  onResetAll: () => void;
  onTogglePinMode: (which: "origin" | "dest") => void;
  onRestartWelcome: () => void;
  onCollapseHud?: () => void;
}

const DAY_LABELS: Record<string, string> = {
  weekday: "Sen–Jum",
  saturday: "Sabtu",
  sunday: "Minggu / CFD",
};

export function RouteComposer({
  origin,
  dest,
  pickMode,
  statusMessage,
  isBusy,
  departTime,
  onDepartTimeChange,
  dayType,
  onDayTypeChange,
  period,
  onPeriodChange,
  useIntegration,
  onUseIntegrationChange,
  latencyMs,
  onSelectOrigin,
  onSelectDest,
  onClearOrigin,
  onClearDest,
  onSwap,
  onResetAll,
  onTogglePinMode,
  onRestartWelcome,
  onCollapseHud,
}: RouteComposerProps) {
  const [optionsOpen, setOptionsOpen] = useState(false);

  return (
    <section
      aria-label="Navigasi rute GoTransit"
      className="maps-surface rounded-2xl p-3.5 relative z-30 shrink-0 space-y-2.5"
    >
      {/* Top Bar: GoTransit Brand + Quick Actions */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <GoTransitMark className="w-6 h-6 shrink-0" />
          <h1 className="font-display text-sm font-bold text-hud-navy tracking-tight truncate">
            GoTransit
          </h1>
          {latencyMs !== null && (
            <span className="px-2 py-0.5 rounded-full bg-hud-inset border border-hud-border text-xs font-bold text-hud-muted tabular-nums">
              {Math.round(latencyMs)} ms
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <Link
            href="/"
            title="Kembali ke Beranda & Berita GoTransit"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep transition-colors"
          >
            <Home className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Beranda</span>
          </Link>

          <button
            type="button"
            onClick={onRestartWelcome}
            title="Mulai pencarian tujuan baru dari awal"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>Rute Baru</span>
          </button>

          <button
            type="button"
            onClick={() => setOptionsOpen((v) => !v)}
            aria-expanded={optionsOpen}
            title="Atur jam berangkat, hari, dan Tarif Integrasi"
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
              optionsOpen
                ? "bg-hud-cyan text-white border-hud-cyan"
                : "bg-hud-inset border-hud-border text-hud-muted hover:text-hud-ink hover:border-hud-cyan"
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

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

      {/* Origin -> Destination Inputs */}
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

      {/* Inline Schedule & Tariff Summary / Controls */}
      <div className="flex items-center justify-between gap-2 text-xs text-hud-muted">
        <button
          type="button"
          onClick={() => setOptionsOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 font-semibold text-hud-ink hover:text-hud-cyan-deep cursor-pointer tabular-nums"
        >
          <Clock className="w-3.5 h-3.5 text-hud-cyan shrink-0" aria-hidden="true" />
          <span>
            Berangkat {departTime} · {DAY_LABELS[dayType] ?? "Sen–Jum"} ·{" "}
            {useIntegration ? "Integrasi Aktif" : "Tarif Reguler"}
          </span>
        </button>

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

      {optionsOpen && (
        <div className="rounded-xl bg-hud-inset border border-hud-border p-2.5 grid grid-cols-2 gap-2 text-xs">
          <label className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-white border border-hud-border text-hud-ink tabular-nums">
            <Clock className="w-3.5 h-3.5 text-hud-cyan shrink-0" aria-hidden="true" />
            <input
              type="time"
              value={departTime}
              onChange={(e) => onDepartTimeChange(e.target.value || "10:00")}
              aria-label="Jam berangkat"
              className="bg-transparent text-xs font-bold text-hud-ink focus:outline-none w-full tabular-nums"
            />
          </label>

          <div className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-white border border-hud-border text-hud-ink">
            <Calendar className="w-3.5 h-3.5 text-hud-cyan shrink-0" aria-hidden="true" />
            <select
              value={dayType}
              onChange={(e) => onDayTypeChange(e.target.value)}
              aria-label="Hari perjalanan"
              className="bg-transparent text-xs font-bold text-hud-ink focus:outline-none cursor-pointer w-full"
            >
              <option value="weekday">Sen–Jum</option>
              <option value="saturday">Sabtu</option>
              <option value="sunday">Minggu / CFD</option>
            </select>
          </div>

          <select
            value={period}
            onChange={(e) => onPeriodChange(e.target.value)}
            aria-label="Periode headway"
            className="px-2 py-1.5 rounded-lg bg-white border border-hud-border text-xs font-bold text-hud-ink focus:outline-none cursor-pointer"
          >
            <option value="auto">Headway Otomatis</option>
            <option value="peak">Jam Sibuk</option>
            <option value="offpeak">Normal</option>
            <option value="night">Malam</option>
          </select>

          <label
            className="inline-flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-hud-border cursor-pointer select-none"
            title="Tarif Integrasi JakLingko: MRT + LRT Jakarta + TJ BRT (Rp2.500 + Rp250/km, maks Rp10.000 dalam 180 mnt)"
          >
            <span className="text-xs font-bold text-hud-ink">Integrasi</span>
            <input
              type="checkbox"
              checked={useIntegration}
              onChange={(e) => onUseIntegrationChange(e.target.checked)}
              className="sr-only peer"
            />
            <span className="w-7 h-4 rounded-full bg-slate-400 peer-checked:bg-hud-cyan relative transition-colors shrink-0 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-3 after:h-3 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-3" />
          </label>
        </div>
      )}

      {/* Compact Live Status */}
      <div className="pt-2 border-t border-slate-200 flex items-center gap-1.5 text-xs text-hud-muted min-w-0">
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
    </section>
  );
}
