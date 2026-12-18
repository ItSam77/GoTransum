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

