export function formatWaterCm(cm: number): string {
  if (!Number.isFinite(cm)) return "—";
  const formatted = new Intl.NumberFormat("id-ID", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(cm);
  return `${formatted} cm`;
}

export function formatKmId(km: number): string {
  if (!Number.isFinite(km)) return "—";
  return new Intl.NumberFormat("id-ID", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(km);
}

export function formatBanjirkuWib(
  iso?: string | null,
  timeOnly = false
): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  if (timeOnly) {
    const t = new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .format(date)
      .replace(".", ":");
    return `${t} WIB`;
  }
  const dt = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
    .format(date)
    .replace(".", ":");
  return `${dt} WIB`;
}

export function formatBanjirkuTrend(
  trend?: string | null,
  deltaCm?: number | null
): string {
  const base =
    trend === "naik_cepat"
      ? "Naik cepat"
      : trend === "naik"
      ? "Naik"
      : trend === "turun"
      ? "Turun"
      : "Stabil";

  if (typeof deltaCm === "number" && Number.isFinite(deltaCm)) {
    const sign = deltaCm > 0 ? "+" : "";
    return `${base} (${sign}${formatWaterCm(deltaCm)})`;
  }
  return base;
}

export function formatStatusSiagaLabel(
  status?: string | null,
  fallback?: string | null
): string {
  if (status === "siaga_1") return "Siaga 1";
  if (status === "siaga_2") return "Siaga 2";
  if (status === "siaga_3") return "Siaga 3";
  if (status === "normal") return "Normal";
  return fallback && fallback.trim() ? fallback.trim() : "Normal";
}
