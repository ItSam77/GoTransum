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

