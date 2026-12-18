"use client";

import React, { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Minus,
  QrCode,
  ShieldCheck,
  Smartphone,
  X,
} from "lucide-react";
import {
  TAP_GOLDEN_RULES,
  TRANSIT_CARDS,
  TRANSIT_MODES,
  type CardSupportLevel,
  type TransitCardInfo,
  type TransitModeKey,
} from "@/data/cards";

function CardInstrumentIcon({ type }: { type: TransitCardInfo["icon"] }) {
  if (type === "nfc") {
    return <Smartphone className="w-5 h-5 text-hud-cyan shrink-0" strokeWidth={1.9} aria-hidden="true" />;
  }
  if (type === "qr") {
    return <QrCode className="w-5 h-5 text-hud-cyan shrink-0" strokeWidth={1.9} aria-hidden="true" />;
  }
  return <CreditCard className="w-5 h-5 text-hud-cyan shrink-0" strokeWidth={1.9} aria-hidden="true" />;
}

function SupportStatusPill({ level }: { level: CardSupportLevel }) {
  if (level === "full") {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-300 text-xs font-bold text-emerald-900 shrink-0">
        <Check className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
        <span>Bisa Dipakai</span>
      </span>
    );
  }
  if (level === "partial") {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 border border-dashed border-amber-400 text-xs font-bold text-amber-950 shrink-0">
        <Minus className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
        <span>Terbatas</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-300 text-xs font-bold text-slate-700 shrink-0">
      <X className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
      <span>Tidak Bisa</span>
    </span>
  );
}

export function CardGuideSection() {
  const [activeMode, setActiveMode] = useState<"all" | TransitModeKey>("all");
  const [showMatrix, setShowMatrix] = useState(false);

  const selectedModeMeta =
    activeMode === "all"
      ? null
      : TRANSIT_MODES.find((m) => m.key === activeMode) ?? null;

  return (
    <section id="kartu" className="scroll-mt-4 md:scroll-mt-20 max-w-6xl mx-auto px-4 sm:px-6 pt-12 space-y-5">
      {/* Header + Mode Filter Chips */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-2xl font-bold text-hud-navy flex items-center gap-2">
            <CreditCard className="w-6 h-6 text-hud-cyan shrink-0" aria-hidden="true" />
            <span>Panduan Kartu &amp; Metode Pembayaran</span>
          </h2>
          <p className="text-xs sm:text-sm text-hud-muted max-w-2xl">
            Cek kartu uang elektronik, KMT, QRIS Tap NFC, dan aplikasi apa saja yang bisa dipakai
            di tiap moda transportasi umum Jabodetabek.
          </p>
        </div>

        <div
          className="flex items-center gap-1.5 flex-wrap"
          role="group"
          aria-label="Filter kecocokan kartu menurut moda"
        >
          <button
            type="button"
            aria-pressed={activeMode === "all"}
            onClick={() => setActiveMode("all")}
            className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
              activeMode === "all"
                ? "bg-hud-navy text-white border-hud-navy"
                : "bg-white text-hud-muted border-hud-border hover:text-hud-ink hover:border-slate-400"
            }`}
          >
            Semua Moda
          </button>

          {TRANSIT_MODES.map((m) => {
            const selected = activeMode === m.key;
            return (
              <button
                key={m.key}
                type="button"
                aria-pressed={selected}
                onClick={() => setActiveMode(selected ? "all" : m.key)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
                  selected
                    ? "bg-hud-cyan-tint text-hud-cyan-deep border-hud-cyan"
                    : "bg-white text-hud-ink border-hud-border hover:border-hud-cyan"
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: m.color }}
                  aria-hidden="true"
                />
                <span>{m.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Mode Filter Banner */}
      {selectedModeMeta && (
        <div className="rounded-xl bg-white border border-sky-300 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-hud-ink font-semibold">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: selectedModeMeta.color }}
              aria-hidden="true"
            />
            <span>
              Menampilkan kartu yang mendukung{" "}
              <strong className="text-hud-navy">{selectedModeMeta.label}</strong>
            </span>
          </div>
          <button
            type="button"
            onClick={() => setActiveMode("all")}
            className="text-xs font-bold text-hud-cyan-deep hover:underline cursor-pointer"
          >
            Tampilkan semua moda
          </button>
        </div>
      )}

      {/* Visual Payment Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {TRANSIT_CARDS.map((card) => {
          const modeSupport = activeMode === "all" ? null : card.support[activeMode];

          const containerStyle =
            modeSupport === "unsupported"
              ? "bg-slate-50 border-slate-200 opacity-65"
              : modeSupport === "partial"
                ? "bg-amber-50/35 border-dashed border-amber-400"
                : modeSupport === "full"
                  ? "bg-white border-hud-cyan"
                  : "bg-white border-slate-200";

          return (
            <article
              key={card.id}
              className={`rounded-2xl border p-4 sm:p-5 flex flex-col justify-between gap-3.5 transition-colors ${containerStyle}`}
            >
              <div className="space-y-3">
                {/* Title + Status */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <CardInstrumentIcon type={card.icon} />
                    <h3 className="font-display text-base font-bold text-hud-navy leading-tight">
                      {card.name}
                    </h3>
                  </div>

                  {modeSupport ? (
                    <SupportStatusPill level={modeSupport} />
                  ) : (
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-xs font-bold border shrink-0 ${
                        card.integrationBenefit
                          ? "bg-emerald-50 text-emerald-900 border-emerald-200"
                          : "bg-hud-inset text-hud-ink border-hud-border"
                      }`}
                    >
                      {card.integrationBenefit ? "Integrasi" : "Reguler"}
                    </span>
                  )}
                </div>

                {/* Issuers */}
                <p className="text-xs font-semibold text-hud-cyan-deep leading-snug">
                  {card.issuers}
                </p>

                {/* Description */}
                <p className="text-xs text-hud-muted leading-relaxed">{card.description}</p>

                {/* Mode Coverage Chips */}
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {TRANSIT_MODES.map((m) => {
                    const level = card.support[m.key];
                    const isFocusedMode = activeMode === m.key;
                    let chipStyle =
                      "bg-emerald-50/70 border-emerald-200 text-emerald-950";
                    if (level === "partial") {
                      chipStyle =
                        "bg-amber-50 border-dashed border-amber-400 text-amber-950";
                    } else if (level === "unsupported") {
                      chipStyle =
                        "bg-slate-100 border-slate-200 text-slate-600 line-through";
                    }
                    return (
                      <span
                        key={m.key}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-xs font-semibold ${chipStyle} ${
                          isFocusedMode ? "ring-2 ring-hud-cyan" : ""
                        }`}
                      >
                        {level === "full" && (
                          <Check className="w-3 h-3 text-emerald-700 shrink-0" strokeWidth={2.3} aria-hidden="true" />
                        )}
                        {level === "partial" && (
                          <Minus className="w-3 h-3 text-amber-700 shrink-0" strokeWidth={2.3} aria-hidden="true" />
                        )}
                        {level === "unsupported" && (
                          <X className="w-3 h-3 text-slate-500 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                        )}
                        <span>{m.shortLabel}</span>
                      </span>
                    );
                  })}
                </div>
              </div>

              {/* Safe Balance & Note Footer */}
              <div className="pt-3 border-t border-slate-200/80 space-y-1 text-xs">
                <div className="flex flex-wrap items-baseline justify-between gap-1.5 tabular-nums">
                  <span className="font-semibold text-hud-muted">Saldo aman:</span>
                  <strong className="text-hud-navy font-bold">{card.safeBalanceLabel}</strong>
                </div>
                <p className="text-xs text-hud-muted leading-relaxed">{card.note}</p>
              </div>
            </article>
          );
        })}
      </div>

      {/* Collapsible Matrix Table Toggle */}
      <div className="space-y-3">
        <button
          type="button"
          aria-expanded={showMatrix}
          onClick={() => setShowMatrix((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-hud-border text-xs font-bold text-hud-navy hover:border-hud-cyan hover:text-hud-cyan-deep cursor-pointer transition-colors"
        >
          <span>{showMatrix ? "Tutup tabel matriks" : "Bandingkan dalam tabel matriks"}</span>
          {showMatrix ? (
            <ChevronUp className="w-4 h-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-4 h-4" aria-hidden="true" />
          )}
        </button>

        {showMatrix && (
          <div className="rounded-2xl bg-white border border-slate-200 p-4 sm:p-5 overflow-x-auto slim-scroll">
            <table className="w-full text-left border-collapse text-xs min-w-[680px]">
              <thead>
                <tr className="border-b border-slate-200 text-hud-muted">
                  <th className="py-2.5 pr-4 font-bold">Kartu / Pembayaran</th>
                  {TRANSIT_MODES.map((m) => (
                    <th key={m.key} className="py-2.5 px-2 font-bold text-center whitespace-nowrap">
                      {m.shortLabel}
                    </th>
                  ))}
                  <th className="py-2.5 pl-3 font-bold text-center whitespace-nowrap">Integrasi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {TRANSIT_CARDS.map((card) => (
                  <tr key={card.id}>
                    <td className="py-2.5 pr-4 font-bold text-hud-navy whitespace-nowrap">
                      {card.name}
                    </td>
                    {TRANSIT_MODES.map((m) => {
                      const lvl = card.support[m.key];
                      return (
                        <td key={m.key} className="py-2.5 px-2 text-center whitespace-nowrap">
                          {lvl === "full" ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-900 font-bold">
                              <Check className="w-3 h-3" strokeWidth={2.4} aria-hidden="true" />
                              <span>Ya</span>
                            </span>
                          ) : lvl === "partial" ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-dashed border-amber-400 bg-amber-50 text-amber-950 font-bold">
                              <Minus className="w-3 h-3" strokeWidth={2.4} aria-hidden="true" />
                              <span>Terbatas</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold">
                              <X className="w-3 h-3" strokeWidth={2.2} aria-hidden="true" />
                              <span>Tidak</span>
                            </span>
                          )}
                        </td>
                      );
                    })}
                    <td className="py-2.5 pl-3 text-center whitespace-nowrap">
                      {card.flatTjBenefit ? (
                        <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-600 text-white font-bold">
                          Integrasi + Flat Rp5rb
                        </span>
                      ) : card.integrationBenefit ? (
                        <span className="inline-block px-2 py-0.5 rounded-full bg-sky-50 border border-sky-300 text-hud-cyan-deep font-bold">
                          Ya (BCT/QR)
                        </span>
                      ) : (
                        <span className="text-hud-muted font-semibold">Reguler</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 3 Practical Tap Rules Strip (single unified surface with dividers) */}
      <div className="rounded-2xl bg-white border border-slate-200 divide-y md:divide-y-0 md:divide-x divide-slate-200 grid grid-cols-1 md:grid-cols-3">
        {TAP_GOLDEN_RULES.map((rule) => (
          <div key={rule.title} className="p-4 space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-bold text-hud-navy">
              <ShieldCheck className="w-4 h-4 text-hud-cyan shrink-0" aria-hidden="true" />
              <span>{rule.title}</span>
            </div>
            <p className="text-xs text-hud-muted leading-relaxed">{rule.detail}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
