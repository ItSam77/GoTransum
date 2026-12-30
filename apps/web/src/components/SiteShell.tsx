"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowRight,
  Calculator,
  CreditCard,
  Download,
  Home,
  Map as MapIcon,
  Newspaper,
  ShieldCheck,
  X,
} from "lucide-react";
import { usePwa } from "./PwaProvider";
import { GoTransitMark } from "./WelcomeFlow";

interface SiteShellProps {
  children: React.ReactNode;
  mapHref?: string;
  hideMobileBackLink?: boolean;
}

const DESKTOP_NAV_ITEMS = [
  { href: "/", label: "Beranda" },
  { href: "/kalkulator", label: "Kalkulator Tarif" },
  { href: "/kartu", label: "Panduan Kartu" },
  { href: "/berita", label: "Berita & Info" },
  { href: "/tarif", label: "Tarif & Moda" },
];

export function SiteShell({
  children,
  mapHref = "/peta?fromLanding=1",
  hideMobileBackLink = false,
}: SiteShellProps) {
  const pathname = usePathname() || "/";
  const {
    isStandalone,
    canPromptInstall,
    isIosInstallable,
    installDismissed,
    promptInstall,
    openIosGuide,
    dismissInstall,
  } = usePwa();
  const showInstallUi = (canPromptInstall || isIosInstallable) && !isStandalone;
  const handleInstallClick = () => {
    if (canPromptInstall) {
      void promptInstall();
    } else if (isIosInstallable) {
      openIosGuide();
    }
  };

  return (
    <div className="min-h-dvh bg-[#f6f9fc] text-[#111c33] flex flex-col overflow-x-clip">
      <header className="hidden md:block sticky top-0 z-30 bg-white/92 backdrop-blur-md border-b border-[#dce6f2]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2.5 shrink-0">
            <GoTransitMark className="w-8 h-8" />
            <span className="font-display text-lg font-bold text-[#111c33] tracking-tight">
              GoTransum
            </span>
          </Link>

          <nav
            aria-label="Navigasi utama"
            className="hidden md:flex items-center gap-1.5 text-sm font-semibold"
          >
            {DESKTOP_NAV_ITEMS.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`px-3 py-1.5 rounded-lg transition-colors ${
                    active
                      ? "bg-[#e5f2fc] text-[#0369a1] font-bold"
                      : "text-[#42546e] hover:text-[#111c33] hover:bg-[#eef5fb]"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            {showInstallUi && (
              <button
                type="button"
                onClick={handleInstallClick}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#eef5fb] hover:bg-[#e5f2fc] border border-[#dce6f2] text-[#0369a1] text-xs sm:text-sm font-bold transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Install App</span>
              </button>
            )}
            <Link
              href={mapHref}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0369a1] hover:bg-[#075985] text-white text-xs sm:text-sm font-bold transition-colors shadow-xs"
            >
              <MapIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Buka Peta</span>
            </Link>
          </div>
        </div>
      </header>

      {!hideMobileBackLink && pathname !== "/" && (
        <div className="md:hidden bg-white border-b border-[#dce6f2] px-4 py-3 flex items-center gap-2">
          <Link href="/" className="flex items-center gap-2 min-w-0">
            <GoTransitMark className="w-7 h-7 shrink-0" />
            <span className="font-display text-base font-bold text-[#111c33] tracking-tight truncate">
              GoTransum
            </span>
          </Link>
        </div>
      )}

      <main className="flex-1">{children}</main>

      {pathname !== "/" && (
        <section
          aria-label="Coba Peta Interaktif GoTransum"
          className="border-t border-[#dce6f2] bg-[#ebf3fa]"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-7 sm:py-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 max-w-[54ch]">
              <h2 className="font-display text-lg sm:text-xl font-bold text-[#111c33]">
                Siap cari rute terbaik di Jabodetabek?
              </h2>
              <p className="text-xs sm:text-sm text-[#354b66] leading-relaxed text-pretty">
                Coba langsung peta interaktif GoTransum untuk membandingkan rute KRL, MRT,
                LRT, TransJakarta, dan JakLingko beserta estimasi ongkosnya.
              </p>
            </div>
            <Link
              href={mapHref}
              className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#0369a1] hover:bg-[#075985] text-white text-sm font-bold shadow-xs transition-colors shrink-0"
            >
              <MapIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Coba Peta GoTransum</span>
              <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </Link>
          </div>
        </section>
      )}

      <footer className="border-t border-[#dce6f2] bg-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-[#42546e]">
          <div className="flex items-center gap-2 font-semibold text-[#111c33]">
            <GoTransitMark className="w-5 h-5" />
            <span>GoTransum — Panduan Transportasi Umum Jabodetabek</span>
          </div>
          <div>
            Peta &amp; Data ©{" "}
            <a
              href="https://www.openstreetmap.org/copyright"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-hud-ink"
            >
              OpenStreetMap
            </a>{" "}
            (ODbL) ·{" "}
            <a
              href="https://openfreemap.org/"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-hud-ink"
            >
              OpenFreeMap
            </a>{" "}
            ·{" "}
            <a
              href="https://transjakarta.co.id/"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-hud-ink"
            >
              TransJakarta
            </a>{" "}
            (CC BY 4.0)
          </div>
        </div>
      </footer>

      {showInstallUi && !installDismissed && (
        <div
          role="region"
          aria-label="Pasang aplikasi GoTransum"
          className="md:hidden fixed bottom-[calc(64px+env(safe-area-inset-bottom))] inset-x-3 z-30 rounded-2xl bg-[#0f172a]/96 backdrop-blur-md border border-slate-700 text-white shadow-xl px-3 py-2.5 flex items-center gap-2.5"
        >
          <GoTransitMark className="w-8 h-8 shrink-0" />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="text-xs font-bold truncate">Pasang GoTransum</div>
            <div className="text-[11px] text-slate-300 truncate">
              Bisa dibuka offline dari layar utama
            </div>
          </div>
          <button
            type="button"
            onClick={handleInstallClick}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#38bdf8] hover:bg-[#7dd3fc] text-[#0f172a] text-xs font-extrabold cursor-pointer shrink-0 transition-colors"
          >
            <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Install</span>
          </button>
          <button
            type="button"
            onClick={dismissInstall}
            aria-label="Tutup ajakan install"
            className="p-1 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      <nav
        aria-label="Navigasi bawah mobile"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#dce6f2] shadow-[0_-8px_24px_-12px_rgba(17,28,51,0.14)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 items-center max-w-lg mx-auto px-1.5 h-[58px] gap-1">
          <Link
            href="/kalkulator"
            className={`flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-xl text-xs font-bold leading-none transition-colors ${
              pathname === "/kalkulator"
                ? "bg-[#e5f2fc] text-[#0369a1]"
                : "text-[#42546e] hover:text-[#111c33]"
            }`}
          >
            <Calculator className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate max-w-full">Kalkulator</span>
          </Link>

          <Link
            href="/kartu"
            className={`flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-xl text-xs font-bold leading-none transition-colors ${
              pathname === "/kartu"
                ? "bg-[#e5f2fc] text-[#0369a1]"
                : "text-[#42546e] hover:text-[#111c33]"
            }`}
          >
            <CreditCard className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate max-w-full">Kartu</span>
          </Link>

          <Link
            href="/"
            className={`flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-xl text-xs font-bold leading-none transition-colors ${
              pathname === "/"
                ? "bg-[#0369a1] text-white shadow-xs"
                : "bg-[#eef5fb] text-[#111c33] hover:bg-[#e5f2fc] hover:text-[#0369a1]"
            }`}
          >
            <Home className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate max-w-full">Beranda</span>
          </Link>

          <Link
            href="/berita"
            className={`flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-xl text-xs font-bold leading-none transition-colors ${
              pathname === "/berita"
                ? "bg-[#e5f2fc] text-[#0369a1]"
                : "text-[#42546e] hover:text-[#111c33]"
            }`}
          >
            <Newspaper className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate max-w-full">Berita</span>
          </Link>

          <Link
            href="/tarif"
            className={`flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-xl text-xs font-bold leading-none transition-colors ${
              pathname === "/tarif"
                ? "bg-[#e5f2fc] text-[#0369a1]"
                : "text-[#42546e] hover:text-[#111c33]"
            }`}
          >
            <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate max-w-full">Tarif</span>
          </Link>
        </div>
      </nav>
    </div>
  );
}
