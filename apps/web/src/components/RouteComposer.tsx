"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowUpDown,
  Calendar,
  ChevronLeft,
  Clock,
  Home,
  Pencil,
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
  hasRoutes?: boolean;
}

const DAY_LABELS: Record<string, string> = {
  weekday: "Sen–Jum",
  saturday: "Sabtu",
  sunday: "Minggu / CFD",
};

function inferAutoPeriodBadge(
  departTime: string,
  dayType: string
): { label: string; toneClass: string } {
  const [hStr, mStr] = departTime.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  const mins = Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : 600;

  if (mins < 300 || mins >= 1290) {
    return {
      label: "Malam (otomatis)",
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
  hasRoutes = false,
}: RouteComposerProps) {
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [mobileEditing, setMobileEditing] = useState(false);

  useEffect(() => {
    if (hasRoutes && origin && dest) {
      setMobileEditing(false);
    }
  }, [hasRoutes, origin?.lat, origin?.lon, dest?.lat, dest?.lon]);

  const showCompactMobile = Boolean(hasRoutes && origin && dest && !mobileEditing);
  const autoPeriodBadge = inferAutoPeriodBadge(departTime, dayType);

  const scheduleOptionsPanel = optionsOpen ? (
    <div className="rounded-xl bg-hud-inset border border-hud-border p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
      <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-hud-border text-hud-ink tabular-nums">
        <Clock className="w-3.5 h-3.5 text-hud-cyan shrink-0" aria-hidden="true" />
        <input
          type="time"
          value={departTime}
          onChange={(e) => onDepartTimeChange(e.target.value || "10:00")}
          aria-label="Jam berangkat"
          className="bg-transparent text-base sm:text-xs font-bold text-hud-ink focus:outline-none w-full tabular-nums"
        />
      </label>

      <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-hud-border text-hud-ink">
        <Calendar className="w-3.5 h-3.5 text-hud-cyan shrink-0" aria-hidden="true" />
        <select
          value={dayType}
          onChange={(e) => onDayTypeChange(e.target.value)}
          aria-label="Hari perjalanan"
          className="bg-transparent text-base sm:text-xs font-bold text-hud-ink focus:outline-none cursor-pointer w-full"
        >
          <option value="weekday">Sen–Jum</option>
          <option value="saturday">Sabtu</option>
          <option value="sunday">Minggu / CFD</option>
        </select>
      </div>

      <div
        title="Ditentukan otomatis dari jam berangkat & hari (Jam Sibuk: Sen–Jum 06:00–09:30 & 16:30–20:00)"
        className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold flex items-center justify-center ${autoPeriodBadge.toneClass}`}
      >
        {autoPeriodBadge.label}
      </div>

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
  ) : null;

  return (
    <section
      aria-label="Navigasi rute GoTransit"
      className="maps-surface rounded-2xl p-2.5 sm:p-3.5 relative z-30 shrink-0 space-y-2 sm:space-y-2.5"
    >
      {showCompactMobile && origin && dest && (
        <div className="md:hidden space-y-2">
          <div className="flex items-center gap-1.5">
            <Link
              href="/"
              title="Kembali ke Beranda & Berita GoTransit"
              aria-label="Kembali ke Beranda"
              className="p-2 rounded-xl bg-hud-inset border border-hud-border text-hud-ink hover:border-hud-cyan shrink-0"
            >
              <Home className="w-4 h-4" aria-hidden="true" />
            </Link>

            <button
              type="button"
              onClick={() => setMobileEditing(true)}
              aria-label="Ubah alamat asal dan tujuan"
              className="flex-1 min-w-0 rounded-xl bg-hud-inset border border-hud-border px-2.5 py-1.5 text-left space-y-0.5 hover:border-hud-cyan cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="w-2 h-2 rounded-full bg-hud-cyan shrink-0" aria-hidden="true" />
                <span className="text-xs font-bold text-hud-ink truncate">{origin.label}</span>
              </div>
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="w-2 h-2 rounded-full bg-rose-600 shrink-0" aria-hidden="true" />
                <span className="text-xs font-bold text-hud-ink truncate">{dest.label}</span>
              </div>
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

            <button
              type="button"
              onClick={() => setMobileEditing(true)}
              aria-label="Ubah rute"
              title="Ubah alamat asal atau tujuan"
              className="p-2 rounded-xl border border-hud-border bg-hud-inset text-hud-ink hover:border-hud-cyan shrink-0 cursor-pointer"
            >
              <Pencil className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 text-xs text-hud-muted">
            <button
              type="button"
              onClick={() => setOptionsOpen((v) => !v)}
              aria-expanded={optionsOpen}
              className="inline-flex items-center gap-1.5 min-w-0 font-semibold text-hud-ink hover:text-hud-cyan-deep cursor-pointer tabular-nums"
            >
              <Clock className="w-3.5 h-3.5 text-hud-cyan shrink-0" aria-hidden="true" />
              <span className="truncate">
                {departTime} · {DAY_LABELS[dayType] ?? "Sen–Jum"} ·{" "}
                {useIntegration ? "Integrasi" : "Reguler"}
              </span>
            </button>

            <button
              type="button"
              onClick={onRestartWelcome}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>Rute Baru</span>
            </button>
          </div>

          {scheduleOptionsPanel}
        </div>
      )}

      <div className={showCompactMobile ? "hidden md:block space-y-2.5" : "space-y-2 sm:space-y-2.5"}>
      {/* Top Bar: GoTransit Brand + Quick Actions */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <GoTransitMark className="w-6 h-6 shrink-0" />
          <h1 className="font-display text-sm font-bold text-hud-navy tracking-tight truncate">
            GoTransit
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
            title="Kembali ke Beranda & Berita GoTransit"
            className="inline-flex items-center gap-1 px-2 py-1.5 sm:py-1 rounded-lg bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep transition-colors"
          >
            <Home className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Beranda</span>
          </Link>

          <button
            type="button"
            onClick={onRestartWelcome}
            title="Mulai pencarian tujuan baru dari awal"
            className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-lg bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep transition-colors cursor-pointer"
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

          {hasRoutes && mobileEditing && (
            <button
              type="button"
              onClick={() => setMobileEditing(false)}
              className="md:hidden px-2 py-1.5 rounded-lg bg-hud-cyan text-white text-xs font-bold cursor-pointer"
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
          className="inline-flex items-center gap-1.5 min-w-0 font-semibold text-hud-ink hover:text-hud-cyan-deep cursor-pointer tabular-nums"
        >
          <Clock className="w-3.5 h-3.5 text-hud-cyan shrink-0" aria-hidden="true" />
          <span className="truncate">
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
