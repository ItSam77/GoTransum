import React from "react";
import Link from "next/link";
import { ArrowRight, Calculator, CreditCard, ShieldCheck } from "lucide-react";

const FARE_TABLE = [
  {
    mode: "JakLingko Mikrotrans",
    fare: "Rp2.000",
    note: "Berlaku maks 3 jam jika hanya naik Mikrotrans; lanjut ke TransJakarta bayar selisih maks Rp5.000. Layanan AMARI 24 jam tersedia di JAK.36, JAK.47, JAK.52, dan JAK.75; jendela tarif 3 jam tetap berlaku melintasi tengah malam.",
    estimated: false,
  },
  {
    mode: "TransJakarta BRT / Non-BRT",
    fare: "Rp5.000",
    note: "Maks Rp5.000 / 3 jam bebas pindah antar BRT, Non-BRT, dan Mikrotrans",
    estimated: false,
  },
  {
    mode: "Transjabodetabek",
    fare: "Rp10.000",
    note: "Maks Rp10.000 / 3 jam (di luar Transbandara SH2 Rp15.000). Naik & turun di Halte BRT: tarif BRT Rp5.000. Jika lanjut MRT/LRT Jakarta ikut rumus integrasi multimoda Rp2.500 + Rp250/km (maks Rp10.000) dengan cashback selisih.",
    estimated: false,
  },
  {
    mode: "Tarif Berlangganan (Opsional)",
    fare: "Rp200.000 / Rp400.000",
    note: "Per bulan khusus pengguna rutin — Rp200.000 (Intramoda TJ) atau Rp400.000 (Antarmoda TJ, MRT, & LRT Jakarta)",
    estimated: false,
  },
  {
    mode: "MRT Jakarta",
    fare: "Rp3.000 – Rp14.000",
    note: "Tarif tunggal sesuai matriks jarak 13 stasiun; bila digabung TransJakarta (BRT, Non-BRT, Mikrotrans, Transjabodetabek) atau LRT Jakarta ikut Tarif Integrasi maks Rp10.000 / 3 jam",
    estimated: false,
  },
  {
    mode: "LRT Jakarta",
    fare: "Rp5.000",
    note: "Tarif flat Rp5.000; bila digabung TransJakarta atau MRT Jakarta ikut Tarif Integrasi maks Rp10.000 / 3 jam",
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

export function FareSummarySection() {
  return (
    <section className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-6">
      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-hud-navy">
              Ringkasan Tarif Resmi &amp; Integrasi JakLingko
            </h1>
            <p className="text-xs sm:text-sm text-hud-muted">
              Acuan ongkos per moda Jabodetabek (Pergub DKI Jakarta No. 31 Tahun 2026, efektif 2 Januari 2027).
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900 shrink-0 self-start sm:self-auto">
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

        {/* Cashback Info Callout */}
        <div className="rounded-xl bg-amber-50/80 border border-amber-300 px-3.5 py-2.5 text-xs text-amber-950 leading-relaxed space-y-1">
          <div className="font-bold">Info Cashback Tarif Integrasi (Aplikasi JakLingko)</div>
          <p>
            Jika potongan awal saat tap-out moda pertama (misalnya Transjabodetabek{" "}
            <strong className="tabular-nums">Rp10.000</strong> atau MRT hingga{" "}
            <strong className="tabular-nums">Rp14.000</strong>) lebih besar dari tarif integrasi
            akhir (<strong className="tabular-nums">Rp2.500 + Rp250/km</strong>, maks{" "}
            <strong className="tabular-nums">Rp10.000</strong>), maka tap-out moda lanjutan{" "}
            <strong className="tabular-nums">Rp0</strong> dan selisihnya kembali sebagai{" "}
            <strong>cashback</strong>. Daftarkan kartu uang elektronik (KUE) Anda di{" "}
            <strong>Aplikasi JakLingko</strong> agar cashback dapat di-cashout ke e-wallet.
          </p>
        </div>

        {/* Related Feature Links */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2.5">
          <Link
            href="/kalkulator"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-hud-cyan hover:bg-hud-cyan-deep text-white text-xs font-bold transition-colors"
          >
            <Calculator className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Simulasikan di Kalkulator Tarif</span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </Link>
          <Link
            href="/kartu"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep transition-colors"
          >
            <CreditCard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Cek Kartu yang Bisa Dipakai</span>
          </Link>
        </div>
      </div>
    </section>
  );
}
