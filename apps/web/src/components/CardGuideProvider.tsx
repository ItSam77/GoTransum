"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, CreditCard, X } from "lucide-react";
import { CardGuideContent } from "./CardGuideSection";

interface CardGuideContextValue {
  isOpen: boolean;
  openCardGuide: () => void;
  closeCardGuide: () => void;
}

const CardGuideContext = createContext<CardGuideContextValue | null>(null);

export function useCardGuide(): CardGuideContextValue {
  const ctx = useContext(CardGuideContext);
  if (!ctx) {
    return {
      isOpen: false,
      openCardGuide: () => {},
      closeCardGuide: () => {},
    };
  }
  return ctx;
}

export function CardGuideProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);

  const openCardGuide = useCallback(() => setIsOpen(true), []);
  const closeCardGuide = useCallback(() => setIsOpen(false), []);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  const value = useMemo(
    () => ({ isOpen, openCardGuide, closeCardGuide }),
    [isOpen, openCardGuide, closeCardGuide]
  );

  return (
    <CardGuideContext.Provider value={value}>
      {children}
      {isOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4"
          onClick={closeCardGuide}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="card-guide-modal-title"
            className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl border border-[#cbd9e8] shadow-[0_24px_56px_-18px_rgba(15,23,42,0.32)] max-h-[88dvh] sm:max-h-[86dvh] flex flex-col overflow-hidden"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <CreditCard
                  className="w-5 h-5 text-hud-cyan shrink-0"
                  strokeWidth={2}
                  aria-hidden="true"
                />
                <h2
                  id="card-guide-modal-title"
                  className="font-display text-base sm:text-lg font-bold text-hud-navy truncate"
                >
                  Panduan Kartu &amp; Pembayaran
                </h2>
              </div>
              <button
                type="button"
                onClick={closeCardGuide}
                aria-label="Tutup panduan kartu"
                className="p-1.5 rounded-lg text-hud-muted hover:text-hud-navy hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-[#0284c7] cursor-pointer transition-colors shrink-0"
              >
                <X className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
              </button>
            </div>

            <div className="overflow-y-auto slim-scroll p-4 sm:p-5 flex-1">
              <CardGuideContent compact />
            </div>

            <div className="border-t border-slate-200 bg-[#f6f9fc] px-4 sm:px-5 py-3 flex items-center justify-between gap-3">
              <Link
                href="/tarif#kartu"
                onClick={closeCardGuide}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-hud-cyan-deep hover:underline"
              >
                <span>Lihat bersama Ringkasan Tarif</span>
                <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={closeCardGuide}
                className="px-3.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-bold text-hud-navy hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-[#0284c7] cursor-pointer transition-colors"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </CardGuideContext.Provider>
  );
}
