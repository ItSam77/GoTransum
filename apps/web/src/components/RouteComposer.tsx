"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowUpDown,
  ChevronDown,
  ChevronLeft,
  Clock,
  Home,
  Minus,
  Pencil,
  Plus,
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
  isRealtimeClock?: boolean;
  onResetToRealtime?: () => void;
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

const DAY_OPTIONS: { value: string; label: string }[] = [
  { value: "weekday", label: "Sen–Jum" },
  { value: "saturday", label: "Sabtu" },
  { value: "sunday", label: "Minggu / CFD" },
];

const DAY_LABELS: Record<string, string> = {
  weekday: "Sen–Jum",
  saturday: "Sabtu",
  sunday: "Minggu / CFD",
};

const TIME_PRESETS: { label: string; time: string }[] = [
  { label: "Pagi", time: "07:30" },
  { label: "Siang", time: "12:00" },
  { label: "Sore", time: "17:30" },
  { label: "Malam", time: "21:00" },
  { label: "Dini Hari", time: "00:30" },
];

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, i) => i);
const BASE_MINUTE_OPTIONS = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

function parseHHMM(hhmm: string): { h: number; m: number } {
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  return {
    h: Number.isFinite(h) && h >= 0 && h < 24 ? Math.floor(h) : 10,
    m: Number.isFinite(m) && m >= 0 && m < 60 ? Math.floor(m) : 0,
  };
}

function formatHHMM(h: number, m: number): string {
  return `${String(((h % 24) + 24) % 24).padStart(2, "0")}:${String(((m % 60) + 60) % 60).padStart(2, "0")}`;
}

function shiftTimeMinutes(hhmm: string, deltaMin: number): string {
  const { h, m } = parseHHMM(hhmm);
  const total = (((h * 60 + m + deltaMin) % 1440) + 1440) % 1440;
  return formatHHMM(Math.floor(total / 60), total % 60);
}

function inferAutoPeriodBadge(
  departTime: string,
  dayType: string
): { label: string; toneClass: string } {
  const { h, m } = parseHHMM(departTime);
  const mins = h * 60 + m;

  if (mins < 300 || mins >= 1290) {
    return {
      label: "Malam / AMARI (otomatis)",
      toneClass: "bg-slate-100 border-slate-300 text-slate-800",
    };
  }
  if (dayType === "weekday" && ((mins >= 360 && mins <= 570) || (mins >= 990 && mins <= 1200))) {
    return {
      label: "Jam Sibuk (otomatis)",
      toneClass: "bg-amber-50 border-amber-300 text-amber-950",
    };
  }
  return {
    label: "Non-Sibuk (otomatis)",
    toneClass: "bg-emerald-50 border-emerald-200 text-emerald-900",
  };
}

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
  isRealtimeClock = false,
  onResetToRealtime,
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
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [internalMobileEditing, setInternalMobileEditing] = useState(false);

  const isMobileEditing = controlledMobileEditing ?? internalMobileEditing;
  const setIsMobileEditing = onMobileEditingChange ?? setInternalMobileEditing;

  useEffect(() => {
    if (hasRoutes && origin && dest && controlledMobileEditing === undefined) {
      setInternalMobileEditing(false);
    }
  }, [hasRoutes, origin?.lat, origin?.lon, dest?.lat, dest?.lon, controlledMobileEditing]);

  const showCompactMobile = Boolean(hasRoutes && origin && dest && !isMobileEditing);
  const autoPeriodBadge = inferAutoPeriodBadge(departTime, dayType);
  const { h: curHour, m: curMinute } = parseHHMM(departTime);
  const minuteOptions = BASE_MINUTE_OPTIONS.includes(curMinute)
    ? BASE_MINUTE_OPTIONS
    : [...BASE_MINUTE_OPTIONS, curMinute].sort((a, b) => a - b);

  const scheduleOptionsPanel = optionsOpen ? (
    <div className="rounded-xl bg-hud-inset border border-hud-border p-2.5 space-y-2.5 text-xs">
      {/* Row 1: Auto Period Badge + Quick "Sekarang" */}
      <div className="flex items-center justify-between gap-2">
        <span
          title="Ditentukan otomatis dari jam berangkat & hari (Jam Sibuk: Sen–Jum 06:00–09:30 & 16:30–20:00)"
          className={`px-2 py-1 rounded-lg border text-[11px] font-bold truncate ${autoPeriodBadge.toneClass}`}
        >
          {autoPeriodBadge.label}
        </span>

        {onResetToRealtime && (
          <button
            type="button"
            onClick={onResetToRealtime}
            aria-pressed={isRealtimeClock}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors shrink-0 cursor-pointer ${
              isRealtimeClock
                ? "bg-hud-cyan text-white border-hud-cyan"
                : "bg-white text-hud-cyan-deep border-sky-300 hover:bg-hud-cyan-tint"
            }`}
          >
            <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>Sekarang (WIB)</span>
          </button>
        )}
      </div>

      {/* Row 2: Segmented Day Picker */}
      <div
        role="group"
        aria-label="Pilih hari perjalanan"
        className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-white border border-hud-border"
      >
        {DAY_OPTIONS.map((opt) => {
          const active = dayType === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={active}
              onClick={() => onDayTypeChange(opt.value)}
              className={`px-1.5 py-1.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? "bg-hud-navy text-white shadow-xs"
                  : "text-hud-muted hover:text-hud-ink hover:bg-hud-inset"
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* Row 3: Stepper (-15m / HH : MM WIB / +15m) */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onDepartTimeChange(shiftTimeMinutes(departTime, -15))}
          aria-label="Mundur 15 menit"
          title="Mundur 15 menit"
          className="inline-flex items-center justify-center gap-0.5 px-2 py-1.5 rounded-lg bg-white border border-hud-border text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep cursor-pointer shrink-0 tabular-nums transition-colors"
        >
          <Minus className="w-3 h-3" aria-hidden="true" />
          <span>15m</span>
        </button>

        <div className="flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-white border border-hud-border tabular-nums focus-within:border-hud-cyan focus-within:ring-2 focus-within:ring-hud-cyan/20">
          <select
            aria-label="Jam berangkat"
            value={curHour}
            onChange={(e) => onDepartTimeChange(formatHHMM(Number(e.target.value), curMinute))}
            className="bg-transparent font-bold text-base sm:text-sm text-hud-navy cursor-pointer focus:outline-none text-center tabular-nums"
          >
            {HOUR_OPTIONS.map((hh) => (
              <option key={hh} value={hh}>
                {String(hh).padStart(2, "0")}
              </option>
            ))}
          </select>
          <span className="font-bold text-hud-muted select-none">:</span>
          <select
            aria-label="Menit berangkat"
            value={curMinute}
            onChange={(e) => onDepartTimeChange(formatHHMM(curHour, Number(e.target.value)))}
            className="bg-transparent font-bold text-base sm:text-sm text-hud-navy cursor-pointer focus:outline-none text-center tabular-nums"
          >
            {minuteOptions.map((mm) => (
              <option key={mm} value={mm}>
                {String(mm).padStart(2, "0")}
              </option>
            ))}
          </select>
          <span className="text-[11px] font-semibold text-hud-muted ml-0.5">WIB</span>
        </div>

        <button
          type="button"
          onClick={() => onDepartTimeChange(shiftTimeMinutes(departTime, 15))}
          aria-label="Maju 15 menit"
          title="Maju 15 menit"
          className="inline-flex items-center justify-center gap-0.5 px-2 py-1.5 rounded-lg bg-white border border-hud-border text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep cursor-pointer shrink-0 tabular-nums transition-colors"
        >
          <Plus className="w-3 h-3" aria-hidden="true" />
          <span>15m</span>
        </button>
      </div>

      {/* Row 4: Quick Time Presets */}
      <div className="flex flex-wrap gap-1">
        {TIME_PRESETS.map((preset) => {
          const active = !isRealtimeClock && departTime === preset.time;
          return (
            <button
              key={preset.time}
              type="button"
              aria-pressed={active}
              onClick={() => onDepartTimeChange(preset.time)}
              className={`px-2 py-1 rounded-full border text-[11px] font-semibold transition-colors cursor-pointer tabular-nums ${
                active
                  ? "bg-hud-cyan-tint border-sky-300 text-hud-cyan-deep"
                  : "bg-white border-hud-border text-hud-ink hover:border-hud-cyan"
              }`}
            >
              {preset.label} {preset.time}
            </button>
          );
        })}
      </div>
    </div>
  ) : null;

  return (
    <section
      aria-label="Navigasi rute GoTransum"
      className="maps-surface rounded-2xl p-2.5 sm:p-3.5 relative z-30 shrink-0 space-y-2 sm:space-y-2.5"
    >
      {showCompactMobile && origin && dest && (
        <div className="md:hidden space-y-1.5">
          <div className="flex items-center gap-1.5">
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

          <button
            type="button"
            onClick={() => setOptionsOpen((v) => !v)}
            aria-expanded={optionsOpen}
            className="w-full flex items-center justify-between gap-2 px-1 py-0.5 text-xs font-semibold text-hud-ink hover:text-hud-cyan-deep cursor-pointer tabular-nums"
          >
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <Clock className="w-3.5 h-3.5 text-hud-cyan shrink-0" aria-hidden="true" />
              <span className="truncate">
                {isRealtimeClock ? `Sekarang (${departTime})` : departTime} ·{" "}
                {DAY_LABELS[dayType] ?? "Sen–Jum"}
              </span>
            </span>
            <SlidersHorizontal
              className={`w-3.5 h-3.5 shrink-0 ${optionsOpen ? "text-hud-cyan" : "text-hud-muted"}`}
              aria-hidden="true"
            />
          </button>

          {scheduleOptionsPanel}
        </div>
      )}

      <div className={showCompactMobile ? "hidden md:block space-y-2.5" : "space-y-2 sm:space-y-2.5"}>
      {/* Top Bar: GoTransum Brand + Quick Actions */}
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
            className="hidden md:inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep transition-colors"
          >
            <Home className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Beranda</span>
          </Link>

          <button
            type="button"
            onClick={() => setOptionsOpen((v) => !v)}
            aria-expanded={optionsOpen}
            title="Atur jam berangkat dan hari perjalanan"
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
              optionsOpen
                ? "bg-hud-cyan text-white border-hud-cyan"
                : "bg-hud-inset border-hud-border text-hud-muted hover:text-hud-ink hover:border-hud-cyan"
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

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
          aria-expanded={optionsOpen}
          className="inline-flex items-center gap-1.5 min-w-0 font-semibold text-hud-ink hover:text-hud-cyan-deep cursor-pointer tabular-nums"
        >
          <Clock className="w-3.5 h-3.5 text-hud-cyan shrink-0" aria-hidden="true" />
          <span className="truncate">
            {isRealtimeClock
              ? `Berangkat Sekarang (${departTime})`
              : `Berangkat ${departTime}`}{" "}
            · {DAY_LABELS[dayType] ?? "Sen–Jum"}
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-hud-muted shrink-0 transition-transform ${
              optionsOpen ? "rotate-180 text-hud-cyan" : ""
            }`}
            aria-hidden="true"
          />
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

      {scheduleOptionsPanel}

      {/* Compact Live Status */}
      <div
        className={`${
          hasRoutes ? "hidden md:flex" : "flex"
        } pt-2 border-t border-slate-200 items-center gap-1.5 text-xs text-hud-muted min-w-0`}
      >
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
      </div>
    </section>
  );
}
