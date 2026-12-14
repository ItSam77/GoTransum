"use client";

import React from "react";
import { Clock, Calendar, Compass, Gauge, Navigation, Route as RouteIcon } from "lucide-react";

interface HeaderBarProps {
  activeTab: "route" | "recommendations" | "itinerary";
  onTabChange: (tab: "route" | "recommendations" | "itinerary") => void;
  departTime: string;
  onDepartTimeChange: (v: string) => void;
  dayType: string;
  onDayTypeChange: (v: string) => void;
  period: string;
  onPeriodChange: (v: string) => void;
  useIntegration: boolean;
  onUseIntegrationChange: (v: boolean) => void;
  latencyMs: number | null;
}

export function HeaderBar({
  activeTab,
  onTabChange,
  departTime,
  onDepartTimeChange,
  dayType,
  onDayTypeChange,
  period,
  onPeriodChange,
  useIntegration,
  onUseIntegrationChange,
  latencyMs,
}: HeaderBarProps) {
  return (
    <header className="relative p-2 pb-1 md:p-0 md:fixed md:top-2.5 md:left-2.5 md:right-2.5 z-30 pointer-events-none shrink-0">
      <div className="hud-surface rounded-lg px-2.5 py-2 flex items-center justify-between gap-2 flex-wrap pointer-events-auto">
        {/* Left: Tactical Identity Plate */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="hud-chamfer bg-hud-navy text-white px-2.5 py-1.5 flex items-center gap-2 shrink-0">
            <svg className="w-5 h-5 text-hud-cyan-bright shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M4 17L12 4L20 17H4Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
              <circle cx="12" cy="13" r="2" fill="#38bdf8" />
            </svg>
            <h1 className="font-display text-[0.95rem] md:text-[1.02rem] font-bold tracking-wide leading-none text-white whitespace-nowrap">
              Jakarta Transit Guide
            </h1>
          </div>
          <span className="hidden xl:inline-flex items-center px-2 py-1 rounded bg-hud-cyan-tint text-hud-cyan-deep text-xs font-bold tracking-wide">
            Jabodetabek
          </span>
        </div>

        {/* Center: Mode Switcher */}
        <nav
          role="tablist"
          aria-label="Mode navigasi"
          className="flex items-center gap-1 bg-hud-inset p-1 rounded-md border border-hud-border"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "route"}
            onClick={() => onTabChange("route")}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === "route"
                ? "bg-hud-cyan text-white shadow-xs"
                : "text-hud-muted hover:text-hud-ink hover:bg-white/70"
            }`}
          >
            <RouteIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Rute A → B</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "recommendations"}
            onClick={() => onTabChange("recommendations")}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === "recommendations"
                ? "bg-hud-cyan text-white shadow-xs"
                : "text-hud-muted hover:text-hud-ink hover:bg-white/70"
            }`}
          >
            <Compass className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Rekomendasi</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "itinerary"}
            onClick={() => onTabChange("itinerary")}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === "itinerary"
                ? "bg-hud-cyan text-white shadow-xs"
                : "text-hud-muted hover:text-hud-ink hover:bg-white/70"
            }`}
          >
            <Navigation className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Itinerary</span>
          </button>
        </nav>

        {/* Right: Operational Schedule, JakLingko Switch & Live Rust Telemetry */}
        <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Waktu dan tarif">
          <label
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-hud-inset border border-hud-border text-xs text-hud-ink tabular-nums"
            title="Jam keberangkatan"
          >
            <Clock className="w-3.5 h-3.5 text-hud-cyan shrink-0" aria-hidden="true" />
            <input
              type="time"
              value={departTime}
              onChange={(e) => onDepartTimeChange(e.target.value || "10:00")}
              aria-label="Jam berangkat"
              className="bg-transparent text-xs font-bold text-hud-ink focus:outline-none tabular-nums"
            />
          </label>

          <div className="inline-flex items-center gap-1 px-2 py-1 rounded bg-hud-inset border border-hud-border text-xs text-hud-ink">
            <Calendar className="w-3.5 h-3.5 text-hud-cyan shrink-0" aria-hidden="true" />
            <select
              value={dayType}
              onChange={(e) => onDayTypeChange(e.target.value)}
              aria-label="Hari perjalanan"
              className="bg-transparent text-xs font-bold text-hud-ink focus:outline-none cursor-pointer"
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
            className="px-2 py-1 rounded bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink focus:outline-none cursor-pointer"
          >
            <option value="auto">Otomatis</option>
            <option value="peak">Jam Sibuk</option>
            <option value="offpeak">Normal</option>
            <option value="night">Malam</option>
          </select>

          <label
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-hud-inset border border-hud-border cursor-pointer select-none"
            title="Tarif Integrasi JakLingko: MRT + LRT Jakarta + TJ BRT (Rp2.500 + Rp250/km, maks Rp10.000 dalam 180 mnt)"
          >
            <input
              type="checkbox"
              checked={useIntegration}
              onChange={(e) => onUseIntegrationChange(e.target.checked)}
              className="sr-only peer"
            />
            <span className="w-7 h-4 rounded-full bg-slate-400 peer-checked:bg-hud-cyan relative transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-3 after:h-3 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-3" />
            <span className="text-xs font-bold text-hud-ink">Integrasi</span>
          </label>

          {latencyMs !== null && (
            <span
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 hud-chamfer bg-hud-navy text-hud-cyan-bright text-xs font-display font-bold tabular-nums"
              title="Latensi mesin routing Rust di server"
            >
              <Gauge className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              RUST · {latencyMs.toFixed(1)} ms
            </span>
          )}
        </div>
      </div>
    </header>
  );
}
