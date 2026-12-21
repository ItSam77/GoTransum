"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Loader2, RotateCcw, Send, X } from "lucide-react";
import { fetchAiPlan } from "@/lib/api";
import { formatDistance, getJakartaNow } from "@/lib/format";
import type { AiPlanResponse, GeoPoint } from "@/lib/types";
import { GoTransitMark } from "./WelcomeFlow";

const STARTER_PROMPTS = [
  "Kartu apa yang bisa dipakai di KRL, MRT, dan TJ?",
  "Cara kerja tarif integrasi Rp10.000?",
  "Starbucks near Setiabudi Astra",
  "Rekomendasi tempat ngopi",
];

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  data?: AiPlanResponse;
  error?: boolean;
}

function createMessageId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildDestOnlyMapLink(dest: GeoPoint): string {
  const params = new URLSearchParams({
    fromLanding: "1",
    destLabel: dest.label,
    destLat: String(dest.lat),
    destLon: String(dest.lon),
  });
  if (dest.stop_id) params.set("destStopId", dest.stop_id);
  return `/peta?${params.toString()}`;
}

function buildRouteMapLink(orig: GeoPoint, dest: GeoPoint): string {
  const params = new URLSearchParams({
    fromLanding: "1",
    origLabel: orig.label,
    origLat: String(orig.lat),
    origLon: String(orig.lon),
    destLabel: dest.label,
    destLat: String(dest.lat),
    destLon: String(dest.lon),
  });
  if (orig.stop_id) params.set("origStopId", orig.stop_id);
  if (dest.stop_id) params.set("destStopId", dest.stop_id);
  return `/peta?${params.toString()}`;
}

interface AiTripPlannerProps {
  messages?: ChatMessage[];
  onMessagesChange?: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  onNavigate?: () => void;
}

export function AiTripPlanner({
  messages: controlledMessages,
  onMessagesChange,
  onNavigate,
}: AiTripPlannerProps = {}) {
  const [internalMessages, setInternalMessages] = useState<ChatMessage[]>([]);
  const messages = controlledMessages ?? internalMessages;
  const setMessages = onMessagesChange ?? setInternalMessages;

  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, loading]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const submitMessage = async (textOverride?: string) => {
    const q = (textOverride ?? prompt).trim();
    if (q.length < 2) {
      setMessages((prev) => [
        ...prev,
        {
          id: createMessageId(),
          role: "assistant",
          text: "Tulis pertanyaan minimal 2 karakter dulu ya.",
          error: true,
        },
      ]);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setPrompt("");
    setMessages((prev) => [
      ...prev,
      {
        id: createMessageId(),
        role: "user",
        text: q,
      },
    ]);
    setLoading(true);

    try {
      const now = getJakartaNow();
      const resp = await fetchAiPlan(
        {
          prompt: q,
          depart_time: now.time,
          day_type: now.dayType,
        },
        controller.signal
      );
      if (controller.signal.aborted) return;

      const replyText =
        resp.summary?.trim() ||
        resp.message?.trim() ||
        "Berikut informasi yang bisa aku bantu.";

      setMessages((prev) => [
        ...prev,
        {
          id: createMessageId(),
          role: "assistant",
          text: replyText,
          data: resp,
        },
      ]);
    } catch (err) {
      if (controller.signal.aborted) return;
      setMessages((prev) => [
        ...prev,
        {
          id: createMessageId(),
          role: "assistant",
          text:
            err instanceof Error
              ? err.message
              : "Gagal memproses pertanyaan. Coba ulangi beberapa saat lagi.",
          error: true,
        },
      ]);
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        inputRef.current?.focus();
      }
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        className="flex-1 min-h-0 overflow-y-auto slim-scroll px-3.5 py-3 space-y-3"
      >
        {messages.length === 0 ? (
          <div className="space-y-3">
            <div className="rounded-2xl rounded-bl-sm bg-[#f4f9fe] border border-[#dce6f2] px-3.5 py-2.5 text-xs sm:text-[0.8125rem] text-[#111c33] leading-relaxed max-w-[92%]">
              Halo! Tanyakan apa saja soal GoTransum — kartu pembayaran, tarif,
              cari tempat di sekitar stasiun, atau info rute.
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-[#42546e] px-0.5">
                Contoh pertanyaan:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {STARTER_PROMPTS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => submitMessage(chip)}
                    disabled={loading}
                    className="px-2.5 py-1.5 rounded-full bg-[#f1f6fb] border border-[#d8e5f2] text-xs font-medium text-[#1e324a] hover:bg-[#e3f1fc] hover:text-[#0369a1] hover:border-[#7cc4ec] disabled:opacity-60 transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284c7]"
                  >
                    {chip}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.role === "user") {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-[#0369a1] text-white px-3.5 py-2 text-xs sm:text-[0.8125rem] leading-relaxed break-words">
                    {msg.text}
                  </div>
                </div>
              );
            }

            const data = msg.data;
            const nearbyPlaces =
              data?.mode === "explore" && data.nearby_places
                ? data.nearby_places.slice(0, 6)
                : [];
            const recommendations =
              data?.mode === "explore" && nearbyPlaces.length === 0
                ? data.recommendations.slice(0, 5)
                : [];
            const suggestedLinks =
              data?.mode === "answer" && data.suggested_links
                ? data.suggested_links
                : [];

            return (
              <div key={msg.id} className="flex justify-start">
                <div
                  className={
                    msg.error
                      ? "max-w-[92%] rounded-2xl rounded-bl-sm bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs sm:text-[0.8125rem] text-rose-800 leading-relaxed"
                      : "max-w-[92%] rounded-2xl rounded-bl-sm bg-[#f4f9fe] border border-[#dce6f2] px-3.5 py-2.5 text-xs sm:text-[0.8125rem] text-[#111c33] space-y-2.5"
                  }
                >
                  <p className="leading-relaxed whitespace-pre-line break-words">
                    {msg.text}
                  </p>

                  {!msg.error && suggestedLinks.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                      {suggestedLinks.map((link) => (
                        <Link
                          key={link.href}
                          href={link.href}
                          onClick={onNavigate}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-[#cbd9e8] hover:border-[#0369a1] hover:text-[#0369a1] text-xs font-bold text-[#111c33] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284c7]"
                        >
                          <span>{link.label}</span>
                          <ArrowRight className="w-3 h-3 shrink-0" aria-hidden="true" />
                        </Link>
                      ))}
                    </div>
                  )}

                  {!msg.error && nearbyPlaces.length > 0 && (
                    <div className="rounded-xl bg-white border border-[#dce6f2] divide-y divide-[#e8eff7] overflow-hidden">
                      {nearbyPlaces.map((place) => (
                        <Link
                          key={place.id}
                          href={buildDestOnlyMapLink({
                            label: place.name,
                            lat: place.lat,
                            lon: place.lon,
                            stop_id: null,
                          })}
                          onClick={onNavigate}
                          className="w-full px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-[#f4f9fe] transition-colors focus-visible:outline-none focus-visible:bg-[#e5f2fc]"
                        >
                          <div className="min-w-0">
                            <span className="font-bold text-[#111c33] block truncate">
                              {place.name}
                            </span>
                            <span className="text-[#42546e] tabular-nums block truncate">
                              {formatDistance(place.distance_m)} · {place.sublabel}
                            </span>
                          </div>
                          <span className="inline-flex items-center gap-0.5 text-xs font-bold text-[#0369a1] shrink-0 whitespace-nowrap">
                            <span>Set Tujuan</span>
                            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}

                  {!msg.error && recommendations.length > 0 && (
                    <div className="rounded-xl bg-white border border-[#dce6f2] divide-y divide-[#e8eff7] overflow-hidden">
                      {recommendations.map((rec) => (
                        <Link
                          key={rec.poi.id}
                          href={buildDestOnlyMapLink({
                            label: rec.poi.name,
                            lat: rec.poi.lat,
                            lon: rec.poi.lon,
                            stop_id: null,
                          })}
                          onClick={onNavigate}
                          className="w-full px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-[#f4f9fe] transition-colors focus-visible:outline-none focus-visible:bg-[#e5f2fc]"
                        >
                          <div className="min-w-0">
                            <span className="font-bold text-[#111c33] block truncate">
                              {rec.poi.name}
                            </span>
                            <span className="text-[#42546e] block truncate">
                              {rec.category_label} · Dekat {rec.access.stop_name}
                            </span>
                          </div>
                          <span className="inline-flex items-center gap-0.5 text-xs font-bold text-[#0369a1] shrink-0 whitespace-nowrap">
                            <span>Set Tujuan</span>
                            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}

                  {!msg.error &&
                    data?.mode === "route" &&
                    data.origin &&
                    data.dest && (
                      <Link
                        href={buildRouteMapLink(data.origin, data.dest)}
                        onClick={onNavigate}
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0369a1] hover:underline focus-visible:outline-none focus-visible:underline"
                      >
                        <span>Buka rute di peta</span>
                        <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      </Link>
                    )}
                </div>
              </div>
            );
          })
        )}

        {loading && (
          <div className="flex justify-start">
            <div className="rounded-2xl rounded-bl-sm bg-[#f4f9fe] border border-[#dce6f2] px-3.5 py-2.5 flex items-center gap-2 text-xs text-[#42546e]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0369a1] shrink-0" aria-hidden="true" />
              <span>Mencari jawaban...</span>
            </div>
          </div>
        )}

        <div ref={endRef} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitMessage();
        }}
        className="border-t border-[#dce6f2] bg-white p-2.5 flex items-center gap-2 shrink-0"
      >
        <input
          ref={inputRef}
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          maxLength={240}
          disabled={loading}
          placeholder="Tanya seputar GoTransum atau cari tempat..."
          aria-label="Tanya seputar GoTransum, kartu, tarif, atau cari tempat"
          className="flex-1 min-w-0 rounded-full border border-[#cbd9e8] bg-[#f8fbff] px-3.5 py-2 text-xs sm:text-sm text-[#111c33] placeholder:text-[#64748b] disabled:opacity-60 focus:outline-none focus:border-[#0369a1] focus:ring-2 focus:ring-[#0369a1]/20"
        />
        <button
          type="submit"
          disabled={loading || prompt.trim().length < 2}
          aria-label="Kirim pertanyaan"
          className="w-9 h-9 rounded-full bg-[#0369a1] hover:bg-[#075985] disabled:opacity-50 text-white flex items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284c7] focus-visible:ring-offset-1"
        >
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          ) : (
            <Send className="w-4 h-4" aria-hidden="true" />
          )}
        </button>
      </form>
    </div>
  );
}

export function FloatingRouteHelper() {
  const [open, setOpen] = useState(false);
  const [bubbleVisible, setBubbleVisible] = useState(true);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      {open && (
        <section
          role="dialog"
          aria-modal="false"
          aria-labelledby="floating-helper-title"
          className="fixed z-40 bottom-[calc(132px+env(safe-area-inset-bottom))] inset-x-3 sm:inset-x-auto sm:right-3.5 sm:w-[392px] md:bottom-[82px] md:right-5 h-[480px] max-h-[72dvh] flex flex-col rounded-2xl bg-white border border-[#cbd9e8] shadow-[0_18px_40px_-12px_rgba(15,23,42,0.26),0_4px_12px_rgba(15,23,42,0.08)] overflow-hidden animate-gotransit-fade-up motion-reduce:animate-none"
        >
          <div className="flex items-center justify-between gap-2 px-4 py-3 bg-[#f4f9fe] border-b border-[#dce6f2] shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <GoTransitMark className="w-7 h-7 shrink-0" />
              <div className="space-y-0.5 min-w-0">
                <h2
                  id="floating-helper-title"
                  className="font-display text-sm font-bold text-[#111c33] leading-tight"
                >
                  Asisten GoTransum
                </h2>
                <p className="text-xs text-[#42546e] leading-snug truncate">
                  Tanya soal GoTransum, kartu, tarif, atau cari tempat.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setMessages([])}
                  aria-label="Mulai percakapan baru"
                  title="Percakapan baru"
                  className="p-1.5 rounded-lg text-[#42546e] hover:text-[#111c33] hover:bg-white transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284c7]"
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Tutup bantuan rute"
                className="p-1.5 rounded-lg text-[#42546e] hover:text-[#111c33] hover:bg-white transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284c7]"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0">
            <AiTripPlanner
              messages={messages}
              onMessagesChange={setMessages}
              onNavigate={() => setOpen(false)}
            />
          </div>
        </section>
      )}

      <div className="fixed z-40 bottom-[calc(70px+env(safe-area-inset-bottom))] right-3.5 md:bottom-5 md:right-5 flex items-center gap-2.5">
        {!open && bubbleVisible && (
          <div className="relative flex items-center gap-1.5 rounded-2xl bg-white border border-[#cbd9e8] pl-3.5 pr-1.5 py-2 shadow-[0_10px_28px_-10px_rgba(15,23,42,0.22),0_2px_8px_rgba(15,23,42,0.08)] max-w-[calc(100vw-5.75rem)] sm:max-w-[270px] animate-gotransit-fade-up motion-reduce:animate-none">
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="text-left text-xs font-bold text-[#111c33] hover:text-[#0369a1] leading-snug transition-colors cursor-pointer focus-visible:outline-none focus-visible:underline"
            >
              Masih bingung? Tanyakan di sini yuk
            </button>
            <button
              type="button"
              onClick={() => setBubbleVisible(false)}
              aria-label="Sembunyikan pesan bantuan"
              className="p-1 rounded-full text-[#42546e] hover:text-[#111c33] hover:bg-[#eef5fb] transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284c7]"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <span
              aria-hidden="true"
              className="hidden sm:block absolute -right-[5px] top-1/2 -translate-y-1/2 w-2.5 h-2.5 rotate-45 bg-white border-r border-t border-[#cbd9e8]"
            />
          </div>
        )}

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={open ? "Tutup bantuan rute" : "Masih bingung? Tanyakan di sini yuk"}
          className="w-[52px] h-[52px] rounded-full bg-[#0f172a] hover:bg-[#1e293b] text-white border border-[#38bdf8]/40 hover:border-[#38bdf8] shadow-[0_12px_28px_-8px_rgba(15,23,42,0.38),0_2px_8px_rgba(15,23,42,0.12)] flex items-center justify-center transition-all active:scale-95 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284c7] focus-visible:ring-offset-2"
        >
          {open ? (
            <X className="w-5 h-5 text-white" strokeWidth={2.25} aria-hidden="true" />
          ) : (
            <svg className="w-7 h-7" viewBox="0 0 32 32" fill="none" aria-hidden="true">
              <path
                d="M7 22L13 10.5L18.5 19L25 10"
                stroke="#38bdf8"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="7" cy="22" r="2.6" fill="#ffffff" />
              <circle cx="25" cy="10" r="2.8" fill="#38bdf8" stroke="#ffffff" strokeWidth="1.25" />
            </svg>
          )}
        </button>
      </div>
    </>
  );
}
