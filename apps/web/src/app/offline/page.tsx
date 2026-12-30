"use client";

import React from "react";
import Link from "next/link";
import {
  Calculator,
  CreditCard,
  Map as MapIcon,
  RefreshCw,
  ShieldCheck,
  WifiOff,
} from "lucide-react";
import { SiteShell } from "@/components/SiteShell";

export default function OfflinePage() {
  return (
    <SiteShell>
      <section className="max-w-3xl mx-auto px-4 sm:px-6 py-12 sm:py-16 space-y-6">
        <div className="rounded-2xl bg-white border border-[#dce6f2] shadow-sm p-6 sm:p-8 space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-50 border border-amber-300 text-amber-950 text-xs font-bold">
            <WifiOff className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-hidden="true" />
            <span>Koneksi Internet Terputus</span>
          </div>

          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#111c33] tracking-tight">
            Anda sedang dalam Mode Offline
          </h1>
          <p className="text-sm text-[#354b66] leading-relaxed">
            Halaman ini belum tersimpan di perangkat Anda. Namun Anda tetap dapat membuka{" "}
            <strong>rute yang sudah disimpan offline</strong> di halaman Peta serta membaca panduan
            tarif dan kartu pembayaran yang sudah ter-cache.
          </p>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0369a1] hover:bg-[#075985] text-white text-sm font-bold transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Coba Muat Ulang</span>
            </button>
            <Link
              href="/peta?fromLanding=1"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#eef5fb] hover:bg-[#e5f2fc] border border-[#dce6f2] text-[#111c33] text-sm font-bold transition-colors"
            >
              <MapIcon className="w-4 h-4 text-[#0369a1] shrink-0" aria-hidden="true" />
              <span>Buka Rute Tersimpan</span>
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Link
            href="/tarif"
            className="rounded-xl bg-white border border-[#dce6f2] hover:border-[#0369a1] p-4 space-y-1 transition-colors"
          >
            <ShieldCheck className="w-5 h-5 text-[#0369a1]" aria-hidden="true" />
            <div className="font-display text-sm font-bold text-[#111c33]">Ringkasan Tarif</div>
            <p className="text-xs text-[#42546e]">Acuan Pergub 31/2026 &amp; AMARI 24 jam.</p>
          </Link>
          <Link
            href="/kartu"
            className="rounded-xl bg-white border border-[#dce6f2] hover:border-[#0369a1] p-4 space-y-1 transition-colors"
          >
            <CreditCard className="w-5 h-5 text-[#0369a1]" aria-hidden="true" />
            <div className="font-display text-sm font-bold text-[#111c33]">Panduan Kartu</div>
            <p className="text-xs text-[#42546e]">Kecocokan KUE, KMT, JakLingko &amp; QRIS Tap.</p>
          </Link>
          <Link
            href="/kalkulator"
            className="rounded-xl bg-white border border-[#dce6f2] hover:border-[#0369a1] p-4 space-y-1 transition-colors"
          >
            <Calculator className="w-5 h-5 text-[#0369a1]" aria-hidden="true" />
            <div className="font-display text-sm font-bold text-[#111c33]">Kalkulator Tarif</div>
            <p className="text-xs text-[#42546e]">Simulasi ongkos saat sinyal kembali aktif.</p>
          </Link>
        </div>
      </section>
    </SiteShell>
  );
}
