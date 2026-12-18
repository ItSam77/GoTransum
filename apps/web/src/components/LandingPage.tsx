"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  Calculator,
  Compass,
  CreditCard,
  ExternalLink,
  Map as MapIcon,
  Newspaper,
  ShieldCheck,
  X,
} from "lucide-react";
import { fetchMeta } from "@/lib/api";
import type { GeoPoint, MetaResponse } from "@/lib/types";
import {
  CURATED_TRANSIT_NEWS,
  type NewsCategory,
  type TransitNewsItem,
} from "@/data/news";
import { LocationInput } from "./LocationInput";
import { FareCalculator } from "./FareCalculator";
import { CardGuideSection } from "./CardGuideSection";
import { GoTransitMark, PreloaderOverlay } from "./WelcomeFlow";

const QUICK_DESTINATIONS: GeoPoint[] = [
  { label: "Monas, Jakarta Pusat", lat: -6.1754, lon: 106.8272, stop_id: null },
  { label: "Blok M, Jakarta Selatan", lat: -6.2442, lon: 106.8012, stop_id: null },
  { label: "Grand Indonesia", lat: -6.1951, lon: 106.82, stop_id: null },
  { label: "Stasiun Sudirman", lat: -6.2024, lon: 106.8235, stop_id: null },
  { label: "Stasiun Universitas Pancasila", lat: -6.3393, lon: 106.8323, stop_id: null },
];

const MODE_BADGES = [
  { name: "KRL Commuter", color: "#D62126", light: false },
  { name: "MRT Jakarta", color: "#E30613", light: false },
  { name: "LRT Jakarta", color: "#C2185B", light: false },
  { name: "LRT Jabodebek", color: "#0072BC", light: false },
  { name: "TransJakarta BRT", color: "#2F489C", light: false },
  { name: "Non-BRT", color: "#4CAC67", light: false },
  { name: "Transjabodetabek", color: "#FFFF6D", light: true },
  { name: "JakLingko", color: "#00609C", light: false },
];

const FARE_TABLE = [
  {
    mode: "JakLingko Mikrotrans",
    fare: "Rp0 (Gratis)",
    note: "Wajib tap kartu e-money; tidak memutus Integrasi",
    estimated: true,
  },
  {
    mode: "TransJakarta BRT / Non-BRT",
    fare: "Rp3.500",
    note: "Tap ulang Rp3.500 jika keluar/pindah di Bus Stop Non-BRT (Bandara SH2 Rp15.000)",
    estimated: true,
  },
  {
    mode: "MRT Jakarta",
    fare: "Rp3.000 – Rp14.000",
    note: "Sesuai matriks jarak antar 13 stasiun resmi",
    estimated: false,
  },
  {
    mode: "LRT Jakarta",
    fare: "Rp5.000",
    note: "Tarif flat hingga Manggarai",
    estimated: false,
  },
  {
    mode: "KRL Commuter Line",
    fare: "Rp3.000 + Rp1.000/10 km",
    note: "Tarif Rp3.000 untuk 25 km pertama (di luar plafon JakLingko)",
    estimated: false,
  },
  {
    mode: "LRT Jabodebek",
    fare: "Rp5.000 – Rp20.000",
    note: "Plafon Rp10.000 (off-peak) / Rp20.000 (peak)",
    estimated: false,
  },
  {
    mode: "Ojol Langsung / Akses",
    fare: "Mulai Rp15.000 (est.)",
    note: "Pembanding biaya & waktu bila jauh dari halte/stasiun",
    estimated: true,
  },
];

function buildMapHref(dest: GeoPoint | null): string {
  const params = new URLSearchParams({ fromLanding: "1" });
  if (dest) {
    params.set("destLabel", dest.label);
    params.set("destLat", String(dest.lat));
    params.set("destLon", String(dest.lon));
    if (dest.stop_id) params.set("destStopId", dest.stop_id);
  }
  return `/peta?${params.toString()}`;
}

export function LandingPage() {
  const router = useRouter();
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [showPreloader, setShowPreloader] = useState(true);
  const [selectedDest, setSelectedDest] = useState<GeoPoint | null>(null);

  const [newsItems, setNewsItems] = useState<TransitNewsItem[]>(CURATED_TRANSIT_NEWS);
  const [liveCount, setLiveCount] = useState(0);
  const [newsLoading, setNewsLoading] = useState(true);
  const [newsCategory, setNewsCategory] = useState<"Semua" | NewsCategory>("Semua");
  const [readingArticle, setReadingArticle] = useState<TransitNewsItem | null>(null);
  const [activeSection, setActiveSection] = useState<
    "kalkulator" | "kartu" | "berita" | "tarif" | null
  >(null);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const ids = ["kalkulator", "kartu", "berita", "tarif"] as const;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveSection(
              entry.target.id as "kalkulator" | "kartu" | "berita" | "tarif"
            );
          }
        }
      },
      { rootMargin: "-20% 0px -55% 0px", threshold: 0.01 }
    );
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let alreadyVisited = false;
    try {
      alreadyVisited = sessionStorage.getItem("gotransit_loaded") === "1";
      sessionStorage.setItem("gotransit_loaded", "1");
    } catch {
      // ignore storage failure
    }

    if (alreadyVisited) {
      setShowPreloader(false);
    } else {
      const timer = setTimeout(() => setShowPreloader(false), 350);
      return () => clearTimeout(timer);
    }
  }, []);

  useEffect(() => {
    fetchMeta()
      .then((m) => setMeta(m))
      .catch(() => {});

    fetch("/transit-news")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { items?: TransitNewsItem[]; liveCount?: number } | null) => {
        if (data?.items && data.items.length > 0) {
          setNewsItems(data.items);
          setLiveCount(data.liveCount ?? 0);
        }
      })
      .catch(() => {})
      .finally(() => setNewsLoading(false));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setReadingArticle(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const filteredNews = useMemo(() => {
    if (newsCategory === "Semua") return newsItems;
    return newsItems.filter((item) => item.category === newsCategory);
  }, [newsItems, newsCategory]);

  const featuredNews = useMemo(() => {
    return filteredNews.find((item) => item.featured) ?? filteredNews[0] ?? null;
  }, [filteredNews]);

  const remainingNews = useMemo(() => {
    if (!featuredNews) return [];
    return filteredNews.filter((item) => item.id !== featuredNews.id);
  }, [filteredNews, featuredNews]);

  const handleGoToMap = (destOverride?: GeoPoint | null) => {
    const targetDest = destOverride !== undefined ? destOverride : selectedDest;
    router.push(buildMapHref(targetDest));
  };

  const stopsCount = meta?.stops_count ?? 7462;
  const linesCount = meta?.lines_count ?? 222;

  return (
    <div className="min-h-dvh bg-[#f4f8fc] text-hud-ink flex flex-col overflow-x-clip">
      <PreloaderOverlay visible={showPreloader} stopsCount={meta?.stops_count ?? 7462} />

      {/* Top Sticky Navbar (Desktop) */}
      <header className="hidden md:block sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2.5 shrink-0">
            <GoTransitMark className="w-8 h-8" />
            <span className="font-display text-lg font-bold text-hud-navy tracking-tight">
              GoTransit
            </span>
          </Link>

          <nav aria-label="Navigasi utama" className="hidden md:flex items-center gap-6 text-sm font-semibold text-hud-muted">
            <a href="#kalkulator" className="hover:text-hud-navy transition-colors">
              Kalkulator Tarif
            </a>
            <a href="#kartu" className="hover:text-hud-navy transition-colors">
              Panduan Kartu
            </a>
            <a href="#berita" className="hover:text-hud-navy transition-colors">
              Berita &amp; Info
            </a>
            <a href="#tarif" className="hover:text-hud-navy transition-colors">
              Tarif &amp; Moda
            </a>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <Link
              href={buildMapHref(null)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-hud-navy hover:bg-hud-cyan text-white text-xs sm:text-sm font-bold transition-colors shadow-xs"
            >
              <MapIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Buka Peta</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero: Mau bepergian sekarang? */}
        <section className="relative border-b border-slate-200 bg-gradient-to-b from-[#eaf2fa] via-[#f4f8fc] to-white">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-7 sm:py-14 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-center">
            <div className="lg:col-span-7 space-y-5">
              <div className="md:hidden flex items-center gap-2">
                <GoTransitMark className="w-7 h-7" />
                <span className="font-display text-base font-bold text-hud-navy tracking-tight">
                  GoTransit
                </span>
              </div>

              <div className="space-y-3">
                <h1 className="font-display text-3xl sm:text-4xl lg:text-[2.75rem] font-bold text-hud-navy leading-[1.12] tracking-tight">
                  Mau bepergian sekarang?
                </h1>
                <p className="text-sm sm:text-base text-hud-muted leading-relaxed max-w-2xl">
                  Ayo cek pilihan rute transportasi umum Jabodetabek — KRL, MRT, LRT Jakarta &amp;
                  Jabodebek, TransJakarta, dan JakLingko — disusun dari tarif paling hemat.
                </p>
              </div>

              {/* Quick Route Launcher Card */}
              <div className="rounded-2xl bg-white border border-slate-200 shadow-xl p-4 sm:p-5 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-bold text-hud-navy">
                    Mau ke mana sekarang?
                  </span>
                  <span className="text-xs font-semibold text-hud-muted">
                    Pilih tujuan lalu masuk ke peta
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <div className="flex-1 min-w-0">
                    <LocationInput
                      roleType="dest"
                      variant="hero"
                      hidePinButton
                      value={selectedDest}
                      placeholder="Ketik tujuan: Monas, Blok M, Stasiun Sudirman..."
                      isPinArmed={false}
                      onSelectPoint={(pt) => setSelectedDest(pt)}
                      onClear={() => setSelectedDest(null)}
                      onTogglePinMode={() => handleGoToMap(null)}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => handleGoToMap()}
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-hud-cyan hover:bg-hud-cyan-deep text-white text-sm font-bold shadow-sm transition-colors cursor-pointer shrink-0"
                  >
                    <span>{selectedDest ? "Gas ke Peta" : "Ayo Mulai di Peta"}</span>
                    <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </button>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                  <span className="text-xs font-semibold text-hud-muted mr-1">Tujuan cepat:</span>
                  {QUICK_DESTINATIONS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => handleGoToMap(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-hud-inset border border-hud-border text-xs font-semibold text-hud-ink hover:bg-hud-cyan-tint hover:text-hud-cyan-deep hover:border-hud-cyan transition-colors cursor-pointer"
                    >
                      <Compass className="w-3 h-3 text-hud-cyan shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Right: Jabodetabek Network Telemetry Board */}
            <aside
              aria-label="Ringkasan jaringan GoTransit"
              className="lg:col-span-5 rounded-2xl bg-hud-navy text-white p-5 sm:p-6 shadow-2xl space-y-5"
            >
              <div className="space-y-1">
                <h2 className="font-display text-lg font-bold text-white">
                  Jaringan Terpadu Jabodetabek
                </h2>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Seluruh halte, stasiun, jembatan penghubung, dan tarif integrasi dalam satu peta.
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2 sm:gap-2.5">
                <div className="rounded-xl bg-slate-800/80 border border-slate-700 px-2.5 sm:px-3 py-2 sm:py-2.5">
                  <strong className="block font-display text-lg sm:text-xl font-bold text-hud-cyan-bright tabular-nums leading-tight">
                    {stopsCount.toLocaleString("id-ID")}
                  </strong>
                  <span className="text-xs text-slate-300">Halte &amp; Stasiun</span>
                </div>
                <div className="rounded-xl bg-slate-800/80 border border-slate-700 px-2.5 sm:px-3 py-2 sm:py-2.5">
                  <strong className="block font-display text-lg sm:text-xl font-bold text-white tabular-nums leading-tight">
                    {linesCount.toLocaleString("id-ID")}
                  </strong>
                  <span className="text-xs text-slate-300">Koridor Aktif</span>
                </div>
                <div className="rounded-xl bg-slate-800/80 border border-slate-700 px-2.5 sm:px-3 py-2 sm:py-2.5">
                  <strong className="block font-display text-lg sm:text-xl font-bold text-emerald-400 tabular-nums leading-tight">
                    180
                  </strong>
                  <span className="text-xs text-slate-300">Skybridge/JPO</span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-300">Moda tercakup:</div>
                <div className="flex flex-wrap gap-1.5">
                  {MODE_BADGES.map((m) => (
                    <span
                      key={m.name}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-100"
                    >
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          m.light ? "ring-1 ring-white/40" : ""
                        }`}
                        style={{ backgroundColor: m.color }}
                        aria-hidden="true"
                      />
                      <span>{m.name}</span>
                    </span>
                  ))}
                </div>
              </div>

              <div className="rounded-xl bg-slate-800/75 border border-slate-700 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-emerald-300">Prioritas Termurah Dulu</span>
                  <span className="font-bold text-slate-200 tabular-nums">
                    Integrasi maks Rp10.000
                  </span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Rute otomatis dibandingkan dengan{" "}
                  <span className="inline-block px-1.5 py-0.5 rounded border border-dashed border-green-400/80 text-green-200 font-semibold">
                    estimasi ojol
                  </span>{" "}
                  agar kamu langsung melihat opsi paling hemat.
                </p>
              </div>
            </aside>
          </div>
        </section>

        {/* Stop-to-Stop Fare & Card Comparison Calculator */}
        <FareCalculator />

        {/* Supported Transit Cards & Payment Guide */}
        <CardGuideSection />

        {/* News & Service Announcements */}
        <section id="berita" className="scroll-mt-4 md:scroll-mt-20 max-w-6xl mx-auto px-4 sm:px-6 py-12 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1">
              <h2 className="font-display text-2xl font-bold text-hud-navy">
                Berita &amp; Info Layanan Transit
              </h2>
              <p className="text-sm text-hud-muted">
                Pembaruan operasional koridor, panduan tarif integrasi, dan kabar transportasi umum Jabodetabek.
                {!newsLoading && liveCount > 0 && (
                  <span className="ml-1 font-semibold text-hud-cyan-deep tabular-nums">
                    ({liveCount} berita terkini termuat)
                  </span>
                )}
              </p>
            </div>

            <div
              className="flex items-center gap-1.5 flex-wrap shrink-0"
              role="group"
              aria-label="Filter kategori berita"
            >
              {(["Semua", "Info Layanan", "Panduan", "Berita Terkini"] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setNewsCategory(cat)}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
                    newsCategory === cat
                      ? "bg-hud-navy text-white border-hud-navy"
                      : "bg-white text-hud-muted border-hud-border hover:text-hud-ink hover:border-slate-400"
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {filteredNews.length === 0 ? (
            <div className="rounded-2xl bg-white border border-hud-border p-6 text-sm text-hud-muted">
              Belum ada item berita untuk kategori ini.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Featured Lead Article */}
              {featuredNews && (
                <article className="lg:col-span-5 rounded-2xl bg-white border border-hud-border shadow-sm p-4 sm:p-6 flex flex-col justify-between gap-5">
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="px-2.5 py-0.5 rounded-full bg-hud-cyan-tint text-hud-cyan-deep font-bold">
                        {featuredNews.category}
                      </span>
                      <span className="text-hud-muted font-medium tabular-nums">
                        {featuredNews.date} · {featuredNews.readTime}
                      </span>
                    </div>

                    <h3 className="font-display text-xl font-bold text-hud-navy leading-snug">
                      {featuredNews.title}
                    </h3>

                    <p className="text-sm text-hud-muted leading-relaxed">
                      {featuredNews.summary}
                    </p>
                  </div>

                  <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-hud-muted">
                      {featuredNews.source}
                    </span>

                    {featuredNews.url ? (
                      <a
                        href={featuredNews.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-hud-cyan-deep hover:underline"
                      >
                        <span>Baca di sumber</span>
                        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setReadingArticle(featuredNews)}
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-hud-cyan-deep hover:underline cursor-pointer"
                      >
                        <span>Baca selengkapnya</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </article>
              )}

              {/* News Feed List */}
              <div className="lg:col-span-7 rounded-2xl bg-white border border-hud-border shadow-sm divide-y divide-slate-200 overflow-hidden">
                {remainingNews.map((item) => (
                  <article
                    key={item.id}
                    className="p-4 sm:p-5 hover:bg-hud-inset/50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap text-xs">
                        <span
                          className={`px-2 py-0.5 rounded-full font-bold ${
                            item.category === "Panduan"
                              ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                              : item.category === "Berita Terkini"
                                ? "bg-amber-50 text-amber-900 border border-amber-200"
                                : "bg-hud-inset text-hud-ink border border-hud-border"
                          }`}
                        >
                          {item.category}
                        </span>
                        <span className="text-hud-muted font-medium tabular-nums">
                          {item.date} · {item.source}
                        </span>
                      </div>

                      <h3 className="font-display text-base font-bold text-hud-navy leading-snug">
                        {item.title}
                      </h3>

                      <p className="text-xs sm:text-sm text-hud-muted leading-relaxed line-clamp-2">
                        {item.summary}
                      </p>
                    </div>

                    <div className="shrink-0">
                      {item.url ? (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep transition-colors"
                        >
                          <Newspaper className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Buka</span>
                          <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setReadingArticle(item)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep transition-colors cursor-pointer"
                        >
                          <BookOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Baca</span>
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Fare Rules Summary + Closing CTA */}
        <section id="tarif" className="scroll-mt-4 md:scroll-mt-20 max-w-6xl mx-auto px-4 sm:px-6 pb-12 space-y-8">
          <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-5 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <h2 className="font-display text-xl font-bold text-hud-navy">
                  Ringkasan Tarif Resmi &amp; Integrasi JakLingko
                </h2>
                <p className="text-xs sm:text-sm text-hud-muted">
                  Acuan ongkos yang dihitung otomatis di mesin routing (Kepgub DKI No. 733/2022).
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900 shrink-0">
                <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Plafon Integrasi maks Rp10.000 / 180 mnt</span>
              </span>
            </div>

            {/* Mobile stacked fare list (no horizontal clipping) */}
            <div className="sm:hidden divide-y divide-slate-100">
              {FARE_TABLE.map((row) => (
                <div key={row.mode} className="py-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-sm font-bold text-hud-ink">{row.mode}</span>
                    <span
                      className={`inline-block px-2 py-0.5 rounded-md font-bold text-xs tabular-nums ${
                        row.estimated
                          ? "bg-amber-50 text-amber-950 border border-dashed border-amber-400"
                          : "bg-emerald-50 text-emerald-900 border border-emerald-200"
                      }`}
                    >
                      {row.fare}
                    </span>
                  </div>
                  <p className="text-xs text-hud-muted leading-relaxed">{row.note}</p>
                </div>
              ))}
            </div>

            {/* Desktop & tablet structured fare table */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-hud-muted">
                    <th className="py-2.5 pr-4 font-bold">Moda</th>
                    <th className="py-2.5 pr-4 font-bold">Tarif</th>
                    <th className="py-2.5 font-bold">Aturan Penting</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {FARE_TABLE.map((row) => (
                    <tr key={row.mode}>
                      <td className="py-2.5 pr-4 font-bold text-hud-ink whitespace-nowrap">
                        {row.mode}
                      </td>
                      <td className="py-2.5 pr-4 tabular-nums whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md font-bold text-xs ${
                            row.estimated
                              ? "bg-amber-50 text-amber-950 border border-dashed border-amber-400"
                              : "bg-emerald-50 text-emerald-900 border border-emerald-200"
                          }`}
                        >
                          {row.fare}
                        </span>
                      </td>
                      <td className="py-2.5 text-hud-muted leading-relaxed">{row.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Closing CTA Band */}
          <div className="rounded-2xl bg-hud-navy text-white p-6 sm:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-xl">
            <div className="space-y-1">
              <h2 className="font-display text-2xl font-bold text-white">
                Sudah siap berangkat sekarang?
              </h2>
              <p className="text-sm text-slate-300">
                Masuk ke peta interaktif GoTransit untuk menentukan tujuan dan posisi kamu saat ini.
              </p>
            </div>
            <Link
              href={buildMapHref(selectedDest)}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-hud-cyan hover:bg-hud-cyan-bright hover:text-hud-navy text-white text-sm font-bold transition-colors shrink-0"
            >
              <span>Ayo ke Peta GoTransit</span>
              <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </Link>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-hud-muted">
          <div className="flex items-center gap-2 font-semibold text-hud-ink">
            <GoTransitMark className="w-5 h-5" />
            <span>GoTransit — Panduan Transportasi Umum Jabodetabek</span>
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

      {/* Fixed Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Navigasi bawah mobile"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-[0_-8px_24px_-12px_rgba(15,23,42,0.16)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 items-center max-w-lg mx-auto px-1.5 py-1.5 gap-1">
          <a
            href="#kalkulator"
            onClick={() => setActiveSection("kalkulator")}
            className={`flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-xl text-xs font-bold leading-none transition-colors ${
              activeSection === "kalkulator"
                ? "bg-hud-cyan-tint text-hud-cyan-deep"
                : "text-hud-muted hover:text-hud-navy"
            }`}
          >
            <Calculator className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate max-w-full">Kalkulator</span>
          </a>

          <a
            href="#kartu"
            onClick={() => setActiveSection("kartu")}
            className={`flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-xl text-xs font-bold leading-none transition-colors ${
              activeSection === "kartu"
                ? "bg-hud-cyan-tint text-hud-cyan-deep"
                : "text-hud-muted hover:text-hud-navy"
            }`}
          >
            <CreditCard className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate max-w-full">Kartu</span>
          </a>

          <Link
            href={buildMapHref(selectedDest)}
            className="flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-xl bg-hud-cyan hover:bg-hud-cyan-deep text-white text-xs font-bold leading-none shadow-xs transition-colors"
          >
            <MapIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate max-w-full">Peta</span>
          </Link>

          <a
            href="#berita"
            onClick={() => setActiveSection("berita")}
            className={`flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-xl text-xs font-bold leading-none transition-colors ${
              activeSection === "berita"
                ? "bg-hud-cyan-tint text-hud-cyan-deep"
                : "text-hud-muted hover:text-hud-navy"
            }`}
          >
            <Newspaper className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate max-w-full">Berita</span>
          </a>

          <a
            href="#tarif"
            onClick={() => setActiveSection("tarif")}
            className={`flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-xl text-xs font-bold leading-none transition-colors ${
              activeSection === "tarif"
                ? "bg-hud-cyan-tint text-hud-cyan-deep"
                : "text-hud-muted hover:text-hud-navy"
            }`}
          >
            <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate max-w-full">Tarif</span>
          </a>
        </div>
      </nav>

      {/* Article Reader Modal */}
      {readingArticle && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="article-modal-title"
          onClick={() => setReadingArticle(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/35 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-gotransit-fade-up w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl p-4 sm:p-6 space-y-4 max-h-[85dvh] overflow-y-auto slim-scroll"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="px-2.5 py-0.5 rounded-full bg-hud-cyan-tint text-hud-cyan-deep text-xs font-bold">
                {readingArticle.category}
              </span>
              <button
                type="button"
                onClick={() => setReadingArticle(null)}
                aria-label="Tutup artikel"
                className="p-1.5 rounded-lg text-hud-muted hover:text-hud-ink hover:bg-hud-inset cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-1.5">
              <h3
                id="article-modal-title"
                className="font-display text-xl font-bold text-hud-navy leading-snug"
              >
                {readingArticle.title}
              </h3>
              <p className="text-xs font-medium text-hud-muted tabular-nums">
                {readingArticle.date} · {readingArticle.source} · {readingArticle.readTime}
              </p>
            </div>

            <div className="space-y-3 text-sm text-hud-ink leading-relaxed">
              {(readingArticle.body ?? [readingArticle.summary]).map((para, idx) => (
                <p key={idx}>{para}</p>
              ))}
            </div>

            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setReadingArticle(null)}
                className="px-3.5 py-2 rounded-xl bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink hover:border-slate-400 cursor-pointer"
              >
                Tutup
              </button>
              <Link
                href={buildMapHref(selectedDest)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-hud-cyan hover:bg-hud-cyan-deep text-white text-xs font-bold transition-colors"
              >
                <span>Coba di Peta GoTransit</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
