"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Calculator,
  Compass,
  CreditCard,
  Newspaper,
  ShieldCheck,
} from "lucide-react";
import { fetchMeta } from "@/lib/api";
import type { GeoPoint, MetaResponse } from "@/lib/types";
import { AiTripPlanner } from "./AiTripPlanner";
import { LocationInput } from "./LocationInput";
import { SiteShell } from "./SiteShell";
import { GoTransitMark, PreloaderOverlay } from "./WelcomeFlow";

const QUICK_DESTINATIONS: GeoPoint[] = [
  { label: "Monas, Jakarta Pusat", lat: -6.1754, lon: 106.8272, stop_id: null },
  { label: "Blok M, Jakarta Selatan", lat: -6.2442, lon: 106.8012, stop_id: null },
  { label: "Grand Indonesia", lat: -6.1951, lon: 106.82, stop_id: null },
  { label: "Stasiun Sudirman", lat: -6.2024, lon: 106.8235, stop_id: null },
  { label: "Stasiun Universitas Pancasila", lat: -6.3393, lon: 106.8323, stop_id: null },
];

const FEATURE_ROWS = [
  {
    href: "/kalkulator",
    title: "Kalkulator Tarif Halte ke Halte",
    description:
      "Simulasikan ongkos antar-halte dan bandingkan Kartu Reguler, Integrasi, dan JakLingko.",
    Icon: Calculator,
  },
  {
    href: "/kartu",
    title: "Panduan Kartu & Metode Pembayaran",
    description:
      "Cek kecocokan JakLingko, e-Money, Flazz, TapCash, BRIZZI, JakCard, KMT, dan QRIS Tap.",
    Icon: CreditCard,
  },
  {
    href: "/berita",
    title: "Berita & Info Layanan Transit",
    description:
      "Pembaruan koridor, perubahan layanan operasional, dan kabar transportasi\u00A0Jabodetabek.",
    Icon: Newspaper,
  },
  {
    href: "/tarif",
    title: "Ringkasan Tarif & Aturan Moda",
    description:
      "Acuan ongkos KRL, MRT, LRT Jakarta & Jabodebek, TransJakarta, dan JakLingko Mikrotrans.",
    Icon: ShieldCheck,
  },
];

const WAYFINDING_STEPS = [
  {
    title: "Ketik tujuan atau stasiun",
    detail: "Cari halte, stasiun, kampus, mal, atau area di seluruh Jabodetabek.",
    dotColor: "#0284c7",
  },
  {
    title: "Pilih titik keberangkatan",
    detail: "Gunakan posisi GPS saat ini, ketik alamat awal, atau sentuh pin di peta.",
    dotColor: "#294a9b",
  },
  {
    title: "Bandingkan rute & ongkosnya",
    detail: "Lihat estimasi waktu tempuh, perpindahan koridor, dan biaya per segmen.",
    dotColor: "#0f766e",
  },
];

const TRANSIT_FACTS = [
  {
    category: "Sejarah Rute",
    lead: "Koridor 1 TransJakarta (Blok M–Kota)",
    body: "resmi beroperasi sejak 15 Januari 2004, menjadikannya sistem Bus Rapid Transit (BRT) pertama di Asia Tenggara.",
  },
  {
    category: "Sejarah Rute",
    lead: "MRT Jakarta Fase 1 (Lebak Bulus–Bundaran HI)",
    body: "mulai melayani penumpang secara komersial pada 24 Maret 2019 sebagai kereta bawah tanah pertama di Indonesia.",
  },
  {
    category: "Fakta Stasiun",
    lead: "Stasiun Jakarta Kota",
    body: "yang dibangun pada 1929 (dikenal juga sebagai Beos) masih beroperasi aktif sebagai cagar budaya sekaligus ujung jalur KRL Bogor dan Tanjung Priok.",
  },
  {
    category: "Fakta Stasiun",
    lead: "Stasiun Manggarai",
    body: "menjadi simpul KRL tersibuk di Jabodetabek dengan struktur bertingkat yang memisahkan jalur Bogor di lantai atas dan jalur Cikarang di lantai bawah.",
  },
  {
    category: "Fakta Stasiun",
    lead: "Stasiun Gambir",
    body: "tidak melayani naik-turun penumpang KRL sejak 2012—untuk ke kawasan Monas naik KRL, penumpang turun di Stasiun Juanda atau Gondangdia.",
  },
  {
    category: "Fakta Stasiun",
    lead: "Kawasan Dukuh Atas",
    body: "menjadi titik temu lima moda angkutan umum sekaligus: KRL, MRT, LRT Jabodebek, TransJakarta, dan KA Bandara Soekarno-Hatta.",
  },
  {
    category: "Fakta Stasiun",
    lead: "Stasiun MRT Bundaran HI",
    body: "berada sekitar 17 meter di bawah Jalan M.H. Thamrin, menjadikannya salah satu stasiun bawah tanah terdalam pada jaringan MRT Fase 1.",
  },
  {
    category: "Rekor Jaringan",
    lead: "Jaringan TransJakarta",
    body: "tercatat sebagai salah satu sistem BRT terpanjang di dunia dengan panjang lintasan lebih dari 250 km lintas koridor utama dan pengumpan.",
  },
  {
    category: "Rekor Jaringan",
    lead: "KRL Commuter Line Jabodetabek",
    body: "melayani sekitar 1 juta penumpang pada hari kerja puncak, menjadikannya tulang punggung komuter harian terbesar di Indonesia.",
  },
  {
    category: "Sejarah Rute",
    lead: "LRT Jabodebek",
    body: "mulai beroperasi pada Agustus 2023 menggunakan sistem kendali kereta otomatis tanpa masinis (Grade of Automation 3 / GoA 3).",
  },
  {
    category: "Fakta Rute",
    lead: "Layanan AMARI (Angkutan Malam Hari)",
    body: "membuat koridor utama TransJakarta tetap beroperasi 24 jam penuh sehingga perjalanan tetap tersedia hingga dini hari.",
  },
  {
    category: "Fakta Rute",
    lead: "Rangkasbitung hingga Cikarang",
    body: "menjadi dua ujung terjauh jaringan KRL Jabodetabek yang tetap bisa ditempuh lintas provinsi dengan satu kartu uang elektronik.",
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
  const [heroSearchTab, setHeroSearchTab] = useState<"search" | "ai">("search");
  const [factIndex, setFactIndex] = useState(0);
  const [isFactVisible, setIsFactVisible] = useState(true);

  useEffect(() => {
    try {
      const stored = sessionStorage.getItem("gotransit_fact_idx");
      const prev = stored !== null ? Number(stored) : -1;
      let next = Math.floor(Math.random() * TRANSIT_FACTS.length);
      if (TRANSIT_FACTS.length > 1 && next === prev) {
        next = (next + 1) % TRANSIT_FACTS.length;
      }
      sessionStorage.setItem("gotransit_fact_idx", String(next));
      setFactIndex(next);
    } catch {
      setFactIndex(Math.floor(Math.random() * TRANSIT_FACTS.length));
    }

    let fadeTimer: ReturnType<typeof setTimeout> | null = null;
    const interval = setInterval(() => {
      setIsFactVisible(false);
      fadeTimer = setTimeout(() => {
        setFactIndex((prev) => {
          const next = (prev + 1) % TRANSIT_FACTS.length;
          try {
            sessionStorage.setItem("gotransit_fact_idx", String(next));
          } catch {
            // ignore storage failure
          }
          return next;
        });
        setIsFactVisible(true);
      }, 280);
    }, 4500);

    return () => {
      clearInterval(interval);
      if (fadeTimer) clearTimeout(fadeTimer);
    };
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
  }, []);

  const handleGoToMap = (destOverride?: GeoPoint | null) => {
    const targetDest = destOverride !== undefined ? destOverride : selectedDest;
    router.push(buildMapHref(targetDest));
  };

  const stopsCount = meta?.stops_count ?? 7462;
  const linesCount = meta?.lines_count ?? 222;
  const mapHref = buildMapHref(selectedDest);
  const currentFact = TRANSIT_FACTS[factIndex] ?? TRANSIT_FACTS[0];

  return (
    <>
      <PreloaderOverlay visible={showPreloader} stopsCount={meta?.stops_count ?? 7462} />

      <SiteShell mapHref={mapHref} hideMobileBackLink>
        {/* Hero: Calm Daylight Sky Canvas */}
        <section className="relative border-b border-[#dce6f2] bg-gradient-to-b from-[#ebf4fc] via-[#f4f8fd] to-[#f6f9fc]">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-7 sm:py-12 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-10 items-center">
            <div className="lg:col-span-7 space-y-5">
              <div className="md:hidden flex items-center gap-2">
                <GoTransitMark className="w-7 h-7" />
                <span className="font-display text-base font-bold text-[#111c33] tracking-tight">
                  GoTransit
                </span>
              </div>

              <div className="space-y-3">
                <h1 className="font-display text-3xl sm:text-4xl lg:text-[2.75rem] font-bold text-[#111c33] leading-[1.12] tracking-[-0.02em]">
                  Mau bepergian sekarang?
                </h1>
                <p className="text-sm sm:text-base text-[#42546e] leading-relaxed max-w-[58ch] text-pretty">
                  Temukan rute transportasi umum Jabodetabek — KRL, MRT, LRT, TransJakarta, dan
                  JakLingko secara cepat.
                </p>
              </div>

              {/* Primary Search Surface */}
              <div className="rounded-2xl bg-white border border-[#cbd9e8] shadow-[0_14px_34px_-16px_rgba(17,28,51,0.14)] p-4 sm:p-5 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    role="tablist"
                    aria-label="Mode pencarian rute"
                    className="inline-flex items-center rounded-xl bg-[#eef5fb] p-1 border border-[#d8e5f2]"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={heroSearchTab === "search"}
                      onClick={() => setHeroSearchTab("search")}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        heroSearchTab === "search"
                          ? "bg-white text-[#111c33] shadow-xs"
                          : "text-[#42546e] hover:text-[#111c33]"
                      }`}
                    >
                      Cari Tujuan
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={heroSearchTab === "ai"}
                      onClick={() => setHeroSearchTab("ai")}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        heroSearchTab === "ai"
                          ? "bg-white text-[#0369a1] shadow-xs"
                          : "text-[#42546e] hover:text-[#111c33]"
                      }`}
                    >
                      Tanya Rute AI
                    </button>
                  </div>
                  <span className="text-xs font-medium text-[#42546e]">
                    {heroSearchTab === "search"
                      ? "Pilih tujuan lalu masuk ke peta"
                      : "Ketik bebas dalam Bahasa Indonesia"}
                  </span>
                </div>

                {heroSearchTab === "ai" ? (
                  <AiTripPlanner />
                ) : (
                  <>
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
                        className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#0369a1] hover:bg-[#075985] text-white text-sm font-bold shadow-xs transition-colors cursor-pointer shrink-0"
                      >
                        <span>{selectedDest ? "Gas ke Peta" : "Ayo Mulai di Peta"}</span>
                        <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                      <span className="text-xs font-semibold text-[#42546e] mr-1">Tujuan cepat:</span>
                      {QUICK_DESTINATIONS.map((item) => (
                        <button
                          key={item.label}
                          type="button"
                          onClick={() => handleGoToMap(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#f1f6fb] border border-[#d8e5f2] text-xs font-semibold text-[#1e324a] hover:bg-[#e3f1fc] hover:text-[#0369a1] hover:border-[#7cc4ec] transition-colors cursor-pointer"
                        >
                          <Compass className="w-3 h-3 text-[#0284c7] shrink-0" aria-hidden="true" />
                          <span>{item.label}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Right: Live-Feeling Transit Pulse (Stats + Rotating Fact + Official Operator Channels) */}
            <aside
              aria-label="Fakta jaringan transit GoTransit"
              className="lg:col-span-5 rounded-2xl bg-white border border-[#dce6f2] shadow-[0_14px_34px_-16px_rgba(17,28,51,0.12)] p-5 sm:p-6 space-y-5"
            >
              {/* Network Scale Numbers */}
              <div className="grid grid-cols-2 gap-4 divide-x divide-[#e5edf6]">
                <div>
                  <strong className="block font-display text-4xl sm:text-[2.5rem] font-bold tracking-[-0.03em] text-[#0369a1] tabular-nums leading-none">
                    {stopsCount.toLocaleString("id-ID")}
                  </strong>
                  <span className="mt-1.5 block text-xs text-[#42546e] leading-snug">
                    Halte &amp; stasiun aktif di Jabodetabek
                  </span>
                </div>
                <div className="pl-4">
                  <strong className="block font-display text-4xl sm:text-[2.5rem] font-bold tracking-[-0.03em] text-[#111c33] tabular-nums leading-none">
                    {linesCount.toLocaleString("id-ID")}
                  </strong>
                  <span className="mt-1.5 block text-xs text-[#42546e] leading-snug">
                    Koridor dari Rangkasbitung{" "}
                    <span className="whitespace-nowrap">hingga Cikarang</span>
                  </span>
                </div>
              </div>

              {/* Rotating "Tahukah kamu?" Fact (auto-cycles every 4.5s with fade) */}
              <div className="border-t border-[#e5edf6] pt-4 space-y-2">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#111c33]">
                    Tahukah kamu?
                  </h2>
                  <span
                    className={`text-xs font-semibold text-[#0369a1] truncate transition-[opacity,transform] duration-300 ease-out motion-reduce:transition-none ${
                      isFactVisible
                        ? "opacity-100 translate-y-0"
                        : "opacity-0 translate-y-0.5"
                    }`}
                  >
                    {currentFact.category}
                  </span>
                </div>
                <p
                  aria-live="polite"
                  className={`min-h-[4.25rem] text-xs sm:text-[0.8125rem] text-[#42546e] leading-relaxed text-pretty transition-[opacity,transform] duration-300 ease-out motion-reduce:transition-none ${
                    isFactVisible
                      ? "opacity-100 translate-y-0"
                      : "opacity-0 translate-y-1"
                  }`}
                >
                  <strong className="font-semibold text-[#111c33]">
                    {currentFact.lead}
                  </strong>{" "}
                  {currentFact.body}
                </p>
              </div>
            </aside>
          </div>
        </section>

        {/* Asymmetric Editorial Wayfinding Directory */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-10 sm:py-12">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
            {/* Left: Single Unified Station-Board Style Directory */}
            <div className="lg:col-span-7 space-y-4">
              <div className="space-y-1">
                <h2 className="font-display text-2xl font-bold text-[#111c33]">
                  Alat &amp; Informasi Perjalanan
                </h2>
                <p className="text-xs sm:text-sm text-[#42546e]">
                  Setiap panduan disusun dalam halaman tersendiri agar mudah dicari dan cepat
                  dibuka.
                </p>
              </div>

              <div className="rounded-2xl bg-white border border-[#dce6f2] divide-y divide-[#e8eff7] overflow-hidden">
                {FEATURE_ROWS.map(({ href, title, description, Icon }) => (
                  <Link
                    key={href}
                    href={href}
                    className="group flex items-center justify-between gap-4 p-4 sm:px-5 sm:py-4 hover:bg-[#f4f9fe] transition-colors"
                  >
                    <div className="flex items-start gap-3.5 min-w-0">
                      <span className="w-10 h-10 rounded-xl bg-[#e8f3fc] text-[#0284c7] flex items-center justify-center shrink-0">
                        <Icon className="w-5 h-5" aria-hidden="true" />
                      </span>
                      <div className="space-y-0.5 min-w-0">
                        <h3 className="font-display text-base font-bold text-[#111c33] group-hover:text-[#0369a1] transition-colors">
                          {title}
                        </h3>
                        <p className="text-xs sm:text-sm text-[#42546e] leading-relaxed">
                          {description}
                        </p>
                      </div>
                    </div>

                    <ArrowRight
                      className="w-4 h-4 text-[#42546e] group-hover:text-[#0369a1] group-hover:translate-x-0.5 transition-all shrink-0"
                      aria-hidden="true"
                    />
                  </Link>
                ))}
              </div>
            </div>

            {/* Right: Calm Misty-Sky Quick Start Panel */}
            <aside
              aria-label="Cara memulai perjalanan di GoTransit"
              className="lg:col-span-5 rounded-2xl bg-[#ebf3fa] border border-[#d5e3f0] p-5 sm:p-6 space-y-5"
            >
              <div className="space-y-1">
                <h2 className="font-display text-xl font-bold text-[#111c33]">
                  Sudah siap berangkat?
                </h2>
                <p className="text-xs sm:text-sm text-[#354b66] leading-relaxed text-pretty">
                  Tiga langkah ringkas di peta GoTransit sebelum berangkat menuju halte atau
                  stasiun terdekat:
                </p>
              </div>

              <ol className="space-y-3.5">
                {WAYFINDING_STEPS.map((step) => (
                  <li key={step.title} className="flex items-start gap-3">
                    <span
                      className="mt-1.5 w-2.5 h-2.5 rounded-full ring-4 ring-white shrink-0"
                      style={{ backgroundColor: step.dotColor }}
                      aria-hidden="true"
                    />
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-sm font-bold text-[#111c33]">{step.title}</div>
                      <p className="text-xs text-[#354b66] leading-relaxed">{step.detail}</p>
                    </div>
                  </li>
                ))}
              </ol>

              <Link
                href={mapHref}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#0369a1] hover:bg-[#075985] text-white text-sm font-bold shadow-xs transition-colors"
              >
                <span>Buka Peta Interaktif GoTransit</span>
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </Link>
            </aside>
          </div>
        </section>
      </SiteShell>
    </>
  );
}
