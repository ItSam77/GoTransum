"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Calendar, Clock, X } from "lucide-react";
import {
  buildJakartaDateOptions,
  getJakartaNow,
  type JakartaDateOption,
} from "@/lib/format";

const ITEM_HEIGHT = 40;
const WHEEL_PADDING = 80;

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));

const TIME_PRESETS = [
  { label: "Pagi", time: "07:30", h: 7, m: 30 },
  { label: "Siang", time: "12:00", h: 12, m: 0 },
  { label: "Sore", time: "17:30", h: 17, m: 30 },
  { label: "Malam", time: "21:00", h: 21, m: 0 },
  { label: "Dini Hari", time: "00:30", h: 0, m: 30 },
] as const;

function parseTimeParts(hhmm: string): { h: number; m: number } {
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  return {
    h: Number.isFinite(h) && h >= 0 && h < 24 ? Math.floor(h) : 10,
    m: Number.isFinite(m) && m >= 0 && m < 60 ? Math.floor(m) : 0,
  };
}

function inferPeriodPreview(
  h: number,
  m: number,
  dayType: "weekday" | "saturday" | "sunday"
): { label: string; toneClass: string } {
  const mins = h * 60 + m;
  if (mins < 300 || mins >= 1290) {
    return {
      label: "Malam / AMARI",
      toneClass: "bg-slate-100 border-slate-300 text-slate-800",
    };
  }
  if (dayType === "weekday" && ((mins >= 360 && mins <= 570) || (mins >= 990 && mins <= 1200))) {
    return {
      label: "Jam Sibuk",
      toneClass: "bg-amber-50 border-amber-300 text-amber-950",
    };
  }
  return {
    label: "Non-Sibuk",
    toneClass: "bg-emerald-50 border-emerald-200 text-emerald-900",
  };
}

interface WheelColumnProps {
  label: string;
  items: { key: string; text: string }[];
  selectedIndex: number;
  onSelectIndex: (index: number) => void;
  tabular?: boolean;
  align?: "left" | "center";
  scrollNonce: number;
}

function WheelColumn({
  label,
  items,
  selectedIndex,
  onSelectIndex,
  tabular = false,
  align = "center",
  scrollNonce,
}: WheelColumnProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const programmaticRef = useRef(false);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    programmaticRef.current = true;
    el.scrollTo({ top: selectedIndex * ITEM_HEIGHT, behavior: "auto" });
    const t = setTimeout(() => {
      programmaticRef.current = false;
    }, 80);
    return () => clearTimeout(t);
  }, [scrollNonce]);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    };
  }, []);

  const handleScroll = () => {
    if (programmaticRef.current) return;
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      const el = listRef.current;
      if (!el) return;
      const rawIdx = Math.round(el.scrollTop / ITEM_HEIGHT);
      const clamped = Math.max(0, Math.min(items.length - 1, rawIdx));
      if (clamped !== selectedIndex) {
        onSelectIndex(clamped);
      }
    }, 60);
  };

  const handlePick = (idx: number) => {
    const el = listRef.current;
    programmaticRef.current = true;
    onSelectIndex(idx);
    if (el) {
      el.scrollTo({ top: idx * ITEM_HEIGHT, behavior: "smooth" });
    }
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      programmaticRef.current = false;
    }, 260);
  };

  return (
    <div className="flex flex-col min-w-0">
      <div
        className={`text-xs font-bold text-[#475569] mb-1.5 ${
          align === "left" ? "pl-2.5 text-left" : "text-center"
        }`}
      >
        {label}
      </div>
      <div
        ref={listRef}
        onScroll={handleScroll}
        role="listbox"
        aria-label={label}
        className="relative h-[200px] overflow-y-auto snap-y snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div style={{ height: WHEEL_PADDING }} aria-hidden="true" />
        {items.map((item, idx) => {
          const active = idx === selectedIndex;
          return (
            <button
              key={item.key}
              type="button"
              role="option"
              aria-selected={active}
              onClick={() => handlePick(idx)}
              style={{ height: ITEM_HEIGHT }}
              className={`w-full snap-center flex items-center cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0284c7] rounded-lg ${
                align === "left" ? "justify-start pl-2.5 pr-1 text-left" : "justify-center"
              } ${tabular ? "tabular-nums" : ""} ${
                active
                  ? "text-sm font-bold text-[#0f172a]"
                  : "text-xs font-medium text-[#64748b] hover:text-[#1e324a]"
              }`}
            >
              <span className="truncate">{item.text}</span>
            </button>
          );
        })}
        <div style={{ height: WHEEL_PADDING }} aria-hidden="true" />
      </div>
    </div>
  );
}

export interface ScheduleApplyPayload {
  dateIso: string;
  shortDateLabel: string;
  time: string;
  dayType: "weekday" | "saturday" | "sunday";
}

interface SchedulePickerModalProps {
  open: boolean;
  isRealtimeClock: boolean;
  selectedDateIso: string;
  departTime: string;
  onSelectNow: () => void;
  onApply: (payload: ScheduleApplyPayload) => void;
  onClose: () => void;
}

export function SchedulePickerModal({
  open,
  isRealtimeClock,
  selectedDateIso,
  departTime,
  onSelectNow,
  onApply,
  onClose,
}: SchedulePickerModalProps) {
  const dateOptions = useMemo<JakartaDateOption[]>(
    () => (open ? buildJakartaDateOptions(14) : []),
    [open]
  );

  const [mode, setMode] = useState<"now" | "custom">("now");
  const [dateIdx, setDateIdx] = useState(0);
  const [hourIdx, setHourIdx] = useState(10);
  const [minuteIdx, setMinuteIdx] = useState(0);
  const [scrollNonce, setScrollNonce] = useState(0);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const opts = buildJakartaDateOptions(14);
    if (isRealtimeClock) {
      const now = getJakartaNow();
      const { h, m } = parseTimeParts(now.time);
      setMode("now");
      setDateIdx(0);
      setHourIdx(h);
      setMinuteIdx(m);
    } else {
      const foundDate = opts.findIndex((d) => d.iso === selectedDateIso);
      const { h, m } = parseTimeParts(departTime);
      setMode("custom");
      setDateIdx(foundDate >= 0 ? foundDate : 0);
      setHourIdx(h);
      setMinuteIdx(m);
    }
    setScrollNonce((n) => n + 1);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, isRealtimeClock, selectedDateIso, departTime, onClose]);

  if (!open) return null;

  const activeDate = dateOptions[dateIdx] ?? dateOptions[0];
  const hh = String(hourIdx).padStart(2, "0");
  const mm = String(minuteIdx).padStart(2, "0");
  const timeStr = `${hh}:${mm}`;
  const periodInfo = inferPeriodPreview(hourIdx, minuteIdx, activeDate?.dayType ?? "weekday");

  const handleModeNow = () => {
    const now = getJakartaNow();
    const { h, m } = parseTimeParts(now.time);
    setMode("now");
    setDateIdx(0);
    setHourIdx(h);
    setMinuteIdx(m);
    setScrollNonce((n) => n + 1);
  };

  const handlePreset = (h: number, m: number) => {
    setMode("custom");
    setHourIdx(h);
    setMinuteIdx(m);
    setScrollNonce((n) => n + 1);
  };

  const handleSubmit = () => {
    if (mode === "now" || !activeDate) {
      onSelectNow();
      onClose();
      return;
    }
    onApply({
      dateIso: activeDate.iso,
      shortDateLabel: activeDate.shortLabel,
      time: timeStr,
      dayType: activeDate.dayType,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-picker-title"
        className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-[#cbd9e8] shadow-[0_24px_56px_-18px_rgba(15,23,42,0.34)] overflow-hidden flex flex-col max-h-[90dvh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Clock className="w-4 h-4 text-[#0284c7] shrink-0" strokeWidth={2} aria-hidden="true" />
            <h2
              id="schedule-picker-title"
              className="font-display text-base font-bold text-[#0f172a] truncate"
            >
              Atur Waktu Berangkat
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pengatur waktu"
            className="p-1.5 rounded-lg text-[#475569] hover:text-[#0f172a] hover:bg-slate-100 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto slim-scroll">
          <div
            role="group"
            aria-label="Mode waktu berangkat"
            className="grid grid-cols-2 gap-1 rounded-xl bg-[#f1f6fb] p-1 border border-[#dce6f2]"
          >
            <button
              type="button"
              aria-pressed={mode === "now"}
              onClick={handleModeNow}
              className={`px-2.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                mode === "now"
                  ? "bg-white text-[#0369a1] shadow-xs border border-[#cde3f6]"
                  : "text-[#475569] hover:text-[#0f172a] border border-transparent"
              }`}
            >
              Berangkat sekarang
            </button>
            <button
              type="button"
              aria-pressed={mode === "custom"}
              onClick={() => setMode("custom")}
              className={`px-2.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                mode === "custom"
                  ? "bg-white text-[#0369a1] shadow-xs border border-[#cde3f6]"
                  : "text-[#475569] hover:text-[#0f172a] border border-transparent"
              }`}
            >
              Pilih waktu &amp; tanggal
            </button>
          </div>

          <div className="relative rounded-2xl border border-slate-200 bg-white px-2 pt-2.5 pb-1.5">
            <div
              className="pointer-events-none absolute inset-x-2 top-[calc(0.625rem+1.5rem+80px)] h-[40px] rounded-xl bg-[#eef6fd] border border-[#cde3f6]"
              aria-hidden="true"
            />
            <div
              className="pointer-events-none absolute inset-x-0 top-[calc(0.625rem+1.5rem)] h-14 bg-gradient-to-b from-white via-white/85 to-transparent rounded-t-2xl z-10"
              aria-hidden="true"
            />
            <div
              className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-white via-white/85 to-transparent rounded-b-2xl z-10"
              aria-hidden="true"
            />

            <div className="relative z-[5] grid grid-cols-[1.85fr_0.65fr_0.65fr] gap-1">
              <WheelColumn
                label="Tanggal"
                align="left"
                scrollNonce={scrollNonce}
                selectedIndex={dateIdx}
                items={dateOptions.map((d) => ({ key: d.iso, text: d.label }))}
                onSelectIndex={(idx) => {
                  setMode("custom");
                  setDateIdx(idx);
                }}
              />
              <WheelColumn
                label="Jam"
                tabular
                scrollNonce={scrollNonce}
                selectedIndex={hourIdx}
                items={HOURS.map((h) => ({ key: h, text: h }))}
                onSelectIndex={(idx) => {
                  setMode("custom");
                  setHourIdx(idx);
                }}
              />
              <WheelColumn
                label="Menit"
                tabular
                scrollNonce={scrollNonce}
                selectedIndex={minuteIdx}
                items={MINUTES.map((m) => ({ key: m, text: m }))}
                onSelectIndex={(idx) => {
                  setMode("custom");
                  setMinuteIdx(idx);
                }}
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 text-xs px-0.5 tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-[#334155] font-semibold min-w-0 truncate">
              <Calendar className="w-3.5 h-3.5 text-[#0284c7] shrink-0" aria-hidden="true" />
              <span className="truncate">
                {mode === "now"
                  ? "Mengikuti jam live WIB"
                  : `${activeDate?.shortLabel ?? "Hari ini"}, ${timeStr} WIB`}
              </span>
            </span>
            <span
              className={`px-2 py-0.5 rounded-full border text-xs font-bold shrink-0 ${periodInfo.toneClass}`}
            >
              {periodInfo.label}
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {TIME_PRESETS.map((preset) => {
              const active =
                mode === "custom" && hourIdx === preset.h && minuteIdx === preset.m;
              return (
                <button
                  key={preset.time}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handlePreset(preset.h, preset.m)}
                  className={`px-2.5 py-1 rounded-full border text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                    active
                      ? "bg-[#e5f2fc] border-[#7cc4ec] text-[#0369a1]"
                      : "bg-[#f8fbfe] border-slate-200 text-[#334155] hover:border-[#0284c7]"
                  }`}
                >
                  {preset.label} {preset.time}
                </button>
              );
            })}
          </div>
        </div>

        <div className="px-4 sm:px-5 py-3 border-t border-slate-200 bg-[#f6f9fc] flex items-center justify-between gap-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-3">
          <button
            type="button"
            onClick={() => {
              onSelectNow();
              onClose();
            }}
            className="text-xs font-bold text-[#0369a1] hover:underline cursor-pointer"
          >
            Sekarang
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 text-xs font-bold text-[#334155] hover:bg-slate-50 cursor-pointer transition-colors"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              className="px-4 py-2 rounded-xl bg-[#0369a1] hover:bg-[#075985] text-white text-xs font-bold cursor-pointer transition-colors shadow-xs"
            >
              Terapkan
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
