import type { RouteLeg } from "./types";

export function formatRupiah(amount: number): string {
  const n = Math.round(amount || 0);
  return "Rp" + n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export function formatRupiahRange(low: number, high: number): string {
  const l = Math.round(low || 0);
  const h = Math.round(high || 0);
  return l === h ? formatRupiah(l) : `${formatRupiah(l)}–${formatRupiah(h)}`;
}

export function formatRange(low: number, high: number): string {
  const l = Math.round(low);
  const h = Math.round(high);
  return l === h ? `${l} mnt` : `${l}–${h} mnt`;
}

export function formatDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

export function formatModeLabel(mode?: string | null): string {
  const map: Record<string, string> = {
    krl: "KRL",
    mrt: "MRT",
    lrt_jakarta: "LRT JKT",
    lrt_jabodebek: "LRT Jabodebek",
    tj: "TJ BRT",
    tj_non_brt: "TJ Non-BRT",
    mikrotrans: "JakLingko",
  };
  if (!mode) return "";
  return map[mode] || mode.toUpperCase();
}

export function isLightHexColor(hex?: string | null): boolean {
  const cleaned = String(hex || "").trim().replace(/^#/, "");
  if (cleaned.length !== 6) return false;
  const r = parseInt(cleaned.slice(0, 2), 16);
  const g = parseInt(cleaned.slice(2, 4), 16);
  const b = parseInt(cleaned.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return false;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62;
}

export function formatEstimatedBadgeLabel(legs: RouteLeg[]): string {
  const hasMikro = legs.some((l) => l.kind === "ride" && l.mode === "mikrotrans");
  const hasTj = legs.some(
    (l) => l.kind === "ride" && (l.mode === "tj" || l.mode === "tj_non_brt")
  );
  if (hasMikro && hasTj) return "estimasi (TJ & JakLingko)";
  if (hasMikro) return "estimasi (JakLingko)";
  return "estimasi (TJ)";
}

export function getJakartaNow(): {
  time: string;
  dayType: "weekday" | "saturday" | "sunday";
} {
  const now = new Date();
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      weekday: "short",
      hour12: false,
    }).formatToParts(now);

    let hour = parts.find((p) => p.type === "hour")?.value ?? "10";
    const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
    const weekday = (parts.find((p) => p.type === "weekday")?.value ?? "").toLowerCase();

    if (hour === "24") hour = "00";
    const time = `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
    const dayType =
      weekday.startsWith("sun")
        ? "sunday"
        : weekday.startsWith("sat")
        ? "saturday"
        : "weekday";
    return { time, dayType };
  } catch {
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const dow = now.getDay();
    return {
      time: `${hh}:${mm}`,
      dayType: dow === 0 ? "sunday" : dow === 6 ? "saturday" : "weekday",
    };
  }
}

export interface JakartaDateOption {
  iso: string;
  label: string;
  shortLabel: string;
  dayType: "weekday" | "saturday" | "sunday";
}

const ID_SHORT_WEEKDAYS = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"] as const;
const ID_SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
] as const;

export function getJakartaTodayIso(): string {
  const now = new Date();
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
  }
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function buildJakartaDateOptions(days = 14): JakartaDateOption[] {
  const todayIso = getJakartaTodayIso();
  const [yStr, mStr, dStr] = todayIso.split("-");
  const baseMs = Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr), 12, 0, 0);
  const out: JakartaDateOption[] = [];

  for (let i = 0; i < days; i++) {
    const dt = new Date(baseMs + i * 86_400_000);
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth();
    const d = dt.getUTCDate();
    const dow = dt.getUTCDay();
    const iso = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const wd = ID_SHORT_WEEKDAYS[dow] ?? "Sen";
    const mon = ID_SHORT_MONTHS[m] ?? "Jan";
    const datePart = `${wd}, ${d} ${mon}`;
    const dayType: JakartaDateOption["dayType"] =
      dow === 0 ? "sunday" : dow === 6 ? "saturday" : "weekday";

    out.push({
      iso,
      label: i === 0 ? `Hari ini (${datePart})` : i === 1 ? `Besok (${datePart})` : datePart,
      shortLabel: i === 0 ? "Hari ini" : i === 1 ? "Besok" : datePart,
      dayType,
    });
  }

  return out;
}

