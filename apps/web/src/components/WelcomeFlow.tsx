"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Compass, Crosshair, Home, Loader2, Map as MapIcon, MapPin } from "lucide-react";
import { fetchReverse } from "@/lib/api";
import type { GeoPoint } from "@/lib/types";
import { LocationInput } from "./LocationInput";

const POPULAR_DESTINATIONS: GeoPoint[] = [
  { label: "Monas, Jakarta Pusat", lat: -6.1754, lon: 106.8272, stop_id: null },
  { label: "Blok M, Jakarta Selatan", lat: -6.2442, lon: 106.8012, stop_id: null },
  { label: "Grand Indonesia", lat: -6.1951, lon: 106.82, stop_id: null },
  { label: "Stasiun Sudirman", lat: -6.2024, lon: 106.8235, stop_id: null },
  { label: "Stasiun Universitas Pancasila", lat: -6.3393, lon: 106.8323, stop_id: null },
];

export function GoTransitMark({ className = "w-7 h-7" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="#0f172a" />
      <path
        d="M8 22L13.5 10.5L18.5 19L24 10"
        stroke="#38bdf8"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="22" r="2.5" fill="#ffffff" />
      <circle cx="24" cy="10" r="2.75" fill="#38bdf8" stroke="#ffffff" strokeWidth="1.2" />
    </svg>
  );
}

interface PreloaderOverlayProps {
  visible: boolean;
  stopsCount: number | null;
}

export function PreloaderOverlay({ visible, stopsCount }: PreloaderOverlayProps) {
  return (
    <div
      aria-hidden={!visible}
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#f4f8fc]/96 backdrop-blur-md transition-opacity duration-300 px-6 ${
        visible ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
      }`}
    >
      <div className="flex flex-col items-center text-center max-w-xs w-full space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-hud-navy shadow-lg flex items-center justify-center ring-4 ring-sky-100">
          <GoTransitMark className="w-10 h-10" />
        </div>

        <div className="space-y-1">
          <div className="font-display text-2xl font-bold tracking-tight text-hud-navy">
            GoTransit
          </div>
          <p className="text-xs font-medium text-hud-muted tabular-nums">
            {stopsCount
              ? `${stopsCount.toLocaleString("id-ID")} stasiun & halte Jabodetabek siap`
              : "Menyiapkan peta & jaringan transportasi umum..."}
          </p>
        </div>

        {/* Transit corridor track progress indicator */}
        <div className="w-full space-y-2 pt-1">
          <div className="relative h-2 w-full rounded-full bg-slate-200 overflow-hidden">
            <div className="absolute inset-y-0 left-0 w-1/3 rounded-full bg-gradient-to-r from-sky-500 to-hud-navy animate-gotransit-track" />
          </div>
          <div className="flex items-center justify-between px-1" aria-hidden="true">
            <span className="w-2.5 h-2.5 rounded-full bg-hud-cyan ring-2 ring-white" />
            <span className="w-2 h-2 rounded-full bg-slate-400" />
            <span className="w-2.5 h-2.5 rounded-full bg-hud-navy ring-2 ring-white" />
          </div>
        </div>
      </div>
    </div>
  );
}

interface WelcomeModalProps {
  step: "dest" | "origin";
  dest: GeoPoint | null;
  onSelectDest: (pt: GeoPoint) => void;
  onSelectOrigin: (pt: GeoPoint) => void;
  onPickOnMap: (which: "origin" | "dest") => void;
  onBackToDest: () => void;
  onSkipToMap: () => void;
}

export function WelcomeModal({
  step,
  dest,
  onSelectDest,
  onSelectOrigin,
  onPickOnMap,
  onBackToDest,
  onSkipToMap,
}: WelcomeModalProps) {
  const [locating, setLocating] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const handleUseCurrentLocation = () => {
    if (locating) return;
    if (!navigator.geolocation) {
      setGpsError("Browser ini tidak mendukung lokasi GPS. Ketik lokasi atau pilih di peta.");
      return;
    }
    setLocating(true);
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        let label = `Lokasi Saya (${lat.toFixed(4)}, ${lon.toFixed(4)})`;
        const inBbox =
          lat >= -6.68 && lat <= -5.98 && lon >= 106.18 && lon <= 107.24;
        if (!inBbox) {
          setLocating(false);
          setGpsError(
            "Lokasi GPS kamu berada di luar jangkauan GoTransit (batas hanya sampai ujung KRL: Rangkasbitung, Tangerang, Bogor/Nambo, hingga Cikarang)."
          );
          return;
        }
        try {
          const rev = await fetchReverse(lat, lon);
          if (rev.label) label = rev.label;
        } catch (err) {
          const msg = err instanceof Error ? err.message : "";
          if (msg.includes("luar jangkauan") || msg.includes("Batas")) {
            setLocating(false);
            setGpsError(msg);
            return;
          }
        }
        setLocating(false);
        onSelectOrigin({ label, lat, lon, stop_id: null });
      },
      () => {
        setLocating(false);
        setGpsError(
          "Tidak bisa mengambil lokasi otomatis. Pastikan izin lokasi aktif, ketik alamat, atau pilih di peta."
        );
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-modal-title"
      className="fixed inset-0 z-40 flex items-start sm:items-center justify-center p-3 sm:p-4 pt-6 sm:pt-4 overflow-y-auto bg-slate-900/20 backdrop-blur-[2px]"
    >
      <div className="my-auto animate-gotransit-fade-up w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200/90 p-4 sm:p-6 space-y-4">
        {/* Card Top Row */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GoTransitMark className="w-7 h-7 shrink-0" />
            <span className="font-display text-base font-bold text-hud-navy">GoTransit</span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5">
            <div className="flex items-center gap-1" aria-label={`Langkah ${step === "dest" ? 1 : 2} dari 2`}>
              <span className="w-3.5 sm:w-5 h-1.5 rounded-full bg-hud-cyan" />
              <span
                className={`w-3.5 sm:w-5 h-1.5 rounded-full transition-colors ${
                  step === "origin" ? "bg-hud-cyan" : "bg-slate-200"
                }`}
              />
              <span className="ml-1 text-xs font-semibold text-hud-muted tabular-nums">
                {step === "dest" ? "1/2" : "2/2"}
              </span>
            </div>

            <Link
              href="/"
              title="Kembali ke Beranda & Berita GoTransit"
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-semibold text-hud-muted hover:text-hud-ink hover:bg-hud-inset transition-colors"
            >
              <Home className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Beranda</span>
            </Link>

            <button
              type="button"
              onClick={onSkipToMap}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-semibold text-hud-muted hover:text-hud-ink hover:bg-hud-inset transition-colors cursor-pointer"
            >
              <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Lihat peta</span>
            </button>
          </div>
        </div>

        {step === "dest" ? (
          <div className="space-y-4">
            <div className="space-y-1">
              <h2
                id="welcome-modal-title"
                className="font-display text-xl font-bold text-hud-navy leading-snug"
              >
                Hai, selamat datang di GoTransit
              </h2>
              <p className="text-sm text-hud-muted">Mau ke mana sekarang?</p>
            </div>

            <LocationInput
              roleType="dest"
              variant="hero"
              autoFocus
              hidePinButton
              value={dest}
              placeholder="Cari tujuan: stasiun, mal, kampus, alamat..."
              isPinArmed={false}
              onSelectPoint={onSelectDest}
              onTogglePinMode={() => onPickOnMap("dest")}
            />

            <div className="space-y-2">
              <div className="text-xs font-semibold text-hud-muted">Tujuan populer:</div>
              <div className="flex flex-wrap gap-1.5">
                {POPULAR_DESTINATIONS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => onSelectDest(item)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-hud-inset border border-hud-border text-xs font-semibold text-hud-ink hover:bg-hud-cyan-tint hover:text-hud-cyan-deep hover:border-hud-cyan transition-colors cursor-pointer"
                  >
                    <Compass className="w-3 h-3 text-hud-cyan shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-1 border-t border-slate-100 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onPickOnMap("dest")}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep transition-colors cursor-pointer"
              >
                <MapPin className="w-4 h-4 text-rose-600 shrink-0" aria-hidden="true" />
                <span>Pilih tujuan langsung di peta</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {dest && (
              <div className="flex items-center justify-between gap-2 rounded-xl bg-hud-inset border border-hud-border px-3 py-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-600 shrink-0" aria-hidden="true" />
                  <span className="text-xs font-semibold text-hud-ink truncate">
                    Tujuan: <strong>{dest.label}</strong>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onBackToDest}
                  className="inline-flex items-center gap-1 text-xs font-bold text-hud-cyan-deep hover:underline shrink-0 cursor-pointer"
                >
                  <ArrowLeft className="w-3 h-3" aria-hidden="true" />
                  <span>Ubah</span>
                </button>
              </div>
            )}

            <div className="space-y-1">
              <h2
                id="welcome-modal-title"
                className="font-display text-xl font-bold text-hud-navy leading-snug"
              >
                Lokasi kamu sekarang di mana?
              </h2>
              <p className="text-sm text-hud-muted">
                Pilih titik berangkat untuk melihat rekomendasi perjalanan terbaik.
              </p>
            </div>

            <div className="space-y-1.5">
              <button
                type="button"
                onClick={handleUseCurrentLocation}
                disabled={locating}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-hud-cyan hover:bg-hud-cyan-deep disabled:opacity-70 text-white text-sm font-bold shadow-sm transition-colors cursor-pointer"
              >
                {locating ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <Crosshair className="w-4 h-4 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {locating ? "Mencari lokasi kamu..." : "Gunakan Lokasi Saya Sekarang"}
                </span>
              </button>

              {gpsError && (
                <p role="alert" className="text-xs font-medium text-rose-700 leading-relaxed">
                  {gpsError}
                </p>
              )}
            </div>

            <div className="flex items-center gap-2.5 text-xs text-hud-muted">
              <span className="h-px flex-1 bg-slate-200" />
              <span>atau ketik alamat / stasiun</span>
              <span className="h-px flex-1 bg-slate-200" />
            </div>

            <LocationInput
              roleType="origin"
              variant="hero"
              autoFocus
              hidePinButton
              hideGpsButton
              value={null}
              placeholder="Ketik lokasi awal: rumah, halte, stasiun..."
              isPinArmed={false}
              onSelectPoint={onSelectOrigin}
              onTogglePinMode={() => onPickOnMap("origin")}
            />

            <button
              type="button"
              onClick={() => onPickOnMap("origin")}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep transition-colors cursor-pointer"
            >
              <MapPin className="w-4 h-4 text-hud-cyan shrink-0" aria-hidden="true" />
              <span>Pilih lokasi awal di peta</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
