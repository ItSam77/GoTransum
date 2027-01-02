"use client";

import React, { useState } from "react";
import {
  Check,
  ChevronDown,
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
  type TransitCardInfo,
} from "@/data/cards";

function CardInstrumentIcon({ type }: { type: TransitCardInfo["icon"] }) {
  if (type === "nfc") {
    return <Smartphone className="w-4 h-4 shrink-0" strokeWidth={2} aria-hidden="true" />;
  }
  if (type === "qr") {
    return <QrCode className="w-4 h-4 shrink-0" strokeWidth={2} aria-hidden="true" />;
  }
  return <CreditCard className="w-4 h-4 shrink-0" strokeWidth={2} aria-hidden="true" />;
}

function SummaryBadge({
  fullCount,
  partialCount,
  totalModes,
}: {
  fullCount: number;
  partialCount: number;
  totalModes: number;
}) {
  if (fullCount === totalModes) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900 tabular-nums whitespace-nowrap">
        <Check className="w-3 h-3 shrink-0" strokeWidth={2.4} aria-hidden="true" />
        <span>Semua {totalModes} moda</span>
      </span>
    );
  }
  if (partialCount > 0) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-dashed border-amber-400 text-xs font-bold text-amber-950 tabular-nums whitespace-nowrap">
        <Minus className="w-3 h-3 shrink-0" strokeWidth={2.4} aria-hidden="true" />
        <span>
          {fullCount}/{totalModes} penuh
        </span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-xs font-bold text-[#334155] tabular-nums whitespace-nowrap">
      <Check className="w-3 h-3 shrink-0" strokeWidth={2.4} aria-hidden="true" />
      <span>
        {fullCount}/{totalModes} moda
      </span>
    </span>
  );
}

export function CardGuideContent({ compact = false }: { compact?: boolean }) {
  const [openIds, setOpenIds] = useState<Set<string>>(() =>
    compact ? new Set() : new Set(["jaklingko"])
  );
  const [rulesOpen, setRulesOpen] = useState(!compact);

  const allExpanded = openIds.size === TRANSIT_CARDS.length;

  const toggleCard = (id: string) => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleAll = () => {
    if (allExpanded) {
      setOpenIds(new Set());
    } else {
      setOpenIds(new Set(TRANSIT_CARDS.map((card) => card.id)));
    }
  };

  return (
    <div className={compact ? "space-y-3.5" : "space-y-4"}>
      <div className="rounded-xl bg-[#eef6fd] border border-[#cde3f6] px-3.5 py-2.5 sm:px-4 sm:py-3 text-xs sm:text-[13px] text-[#1e324a] leading-relaxed">
        <strong className="font-bold text-[#0f172a]">Paling praktis:</strong> pakai 1 kartu uang
        elektronik bank (e-Money, Flazz, TapCash, BRIZZI, JakCard) atau Kartu JakLingko — bisa
        untuk semua moda Jabodetabek.
      </div>

      <div className="flex items-center justify-between gap-3 px-0.5">
        <span className="text-xs font-medium text-[#475569]">
          Pilih kartu untuk melihat detail
        </span>
        <button
          type="button"
          onClick={toggleAll}
          className="text-xs font-bold text-[#0369a1] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0284c7] rounded cursor-pointer shrink-0"
        >
          {allExpanded ? "Tutup semua" : "Buka semua"}
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-200 overflow-hidden">
        {TRANSIT_CARDS.map((card) => {
          const isOpen = openIds.has(card.id);
          const totalModes = TRANSIT_MODES.length;
          const fullCount = TRANSIT_MODES.filter((m) => card.support[m.key] === "full").length;
          const partialCount = TRANSIT_MODES.filter(
            (m) => card.support[m.key] === "partial"
          ).length;

          return (
            <div key={card.id}>
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={`card-panel-${card.id}`}
                onClick={() => toggleCard(card.id)}
                className="w-full px-3.5 py-3 sm:px-4 sm:py-3.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-[#f6fafe] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0284c7] cursor-pointer"
              >
                <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                  <span className="mt-0.5 sm:mt-0 w-9 h-9 rounded-lg bg-[#edf5fc] text-[#0284c7] flex items-center justify-center shrink-0">
                    <CardInstrumentIcon type={card.icon} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold text-[#0f172a] leading-snug">
                      {card.name}
                    </div>
                    <div className="text-xs text-[#475569] leading-snug mt-0.5 sm:truncate">
                      {card.issuers}
                    </div>
                    <div className="mt-1.5 sm:hidden">
                      <SummaryBadge
                        fullCount={fullCount}
                        partialCount={partialCount}
                        totalModes={totalModes}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="hidden sm:block">
                    <SummaryBadge
                      fullCount={fullCount}
                      partialCount={partialCount}
                      totalModes={totalModes}
                    />
                  </div>

                  <ChevronDown
                    className={`w-4 h-4 text-[#475569] transition-transform duration-200 ease-out motion-reduce:transition-none shrink-0 ${
                      isOpen ? "rotate-180 text-[#0369a1]" : ""
                    }`}
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                </div>
              </button>

              <div
                id={`card-panel-${card.id}`}
                aria-hidden={!isOpen}
                className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
                  isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
                }`}
              >
                <div className="overflow-hidden">
                  <div className="px-3.5 pb-4 pt-3 sm:px-4 sm:pb-4 bg-[#f8fbfe] border-t border-slate-100 space-y-3">
                    <p
                      className={`text-xs sm:text-[13px] text-[#334155] leading-relaxed ${
                        compact ? "max-w-[64ch]" : "max-w-[78ch]"
                      }`}
                    >
                      {card.description}
                    </p>

                    <div className="flex flex-wrap gap-1.5">
                      {TRANSIT_MODES.map((m) => {
                        const lvl = card.support[m.key];
                        if (lvl === "full") {
                          return (
                            <span
                              key={m.key}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-emerald-200/90 text-xs font-semibold text-[#0f172a]"
                            >
                              <Check
                                className="w-3.5 h-3.5 text-emerald-700 shrink-0"
                                strokeWidth={2.4}
                                aria-hidden="true"
                              />
                              <span>{m.shortLabel}</span>
                            </span>
                          );
                        }
                        if (lvl === "partial") {
                          return (
                            <span
                              key={m.key}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50/80 border border-dashed border-amber-400 text-xs font-semibold text-amber-950"
                            >
                              <Minus
                                className="w-3.5 h-3.5 text-amber-700 shrink-0"
                                strokeWidth={2.4}
                                aria-hidden="true"
                              />
                              <span>{m.shortLabel}</span>
                              <span className="text-xs font-normal text-amber-900">
                                terbatas
                              </span>
                            </span>
                          );
                        }
                        return (
                          <span
                            key={m.key}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-xs font-medium text-slate-500"
                          >
                            <X
                              className="w-3.5 h-3.5 text-slate-500 shrink-0"
                              strokeWidth={2.2}
                              aria-hidden="true"
                            />
                            <span className="line-through">{m.shortLabel}</span>
                          </span>
                        );
                      })}
                    </div>

                    <div className="pt-2.5 border-t border-slate-200/80 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      <div className="space-y-0.5">
                        <div className="font-semibold text-[#475569]">Saldo aman</div>
                        <div className="font-bold text-[#0f172a] tabular-nums leading-snug">
                          {card.safeBalanceLabel}
                        </div>
                      </div>
                      <div className="space-y-0.5">
                        <div className="font-semibold text-[#475569]">Catatan</div>
                        <div className="text-[#334155] leading-relaxed">{card.note}</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <button
          type="button"
          aria-expanded={rulesOpen}
          aria-controls="card-tap-rules-panel"
          onClick={() => setRulesOpen((v) => !v)}
          className="w-full px-3.5 py-3 sm:px-4 sm:py-3.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-[#f6fafe] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0284c7] cursor-pointer"
        >
          <span className="flex items-center gap-2 text-sm font-bold text-[#0f172a] tabular-nums">
            <ShieldCheck
              className="w-4 h-4 text-[#0284c7] shrink-0"
              strokeWidth={2}
              aria-hidden="true"
            />
            <span>Aturan Penting Tap &amp; Cashback ({TAP_GOLDEN_RULES.length})</span>
          </span>
          <ChevronDown
            className={`w-4 h-4 text-[#475569] transition-transform duration-200 ease-out motion-reduce:transition-none shrink-0 ${
              rulesOpen ? "rotate-180 text-[#0369a1]" : ""
            }`}
            strokeWidth={2}
            aria-hidden="true"
          />
        </button>

        <div
          id="card-tap-rules-panel"
          aria-hidden={!rulesOpen}
          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
            rulesOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
          }`}
        >
          <div className="overflow-hidden">
            <div
              className={`bg-[#f8fbfe] border-t border-slate-100 px-3.5 sm:px-4 ${
                compact
                  ? "divide-y divide-slate-200/80"
                  : "py-3.5 grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4"
              }`}
            >
              {TAP_GOLDEN_RULES.map((rule) => (
                <div
                  key={rule.title}
                  className={compact ? "py-3 space-y-1" : "space-y-1"}
                >
                  <div className="text-xs sm:text-[13px] font-bold text-[#0f172a]">
                    {rule.title}
                  </div>
                  <p className="text-xs sm:text-[13px] text-[#334155] leading-relaxed">
                    {rule.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
