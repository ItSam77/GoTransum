import type { RouteOption } from "@/lib/types";

export type TransitModeKey =
  | "krl"
  | "tj"
  | "tj_non_brt"
  | "mikrotrans"
  | "mrt"
  | "lrt_jakarta"
  | "lrt_jabodebek";

export type CardSupportLevel = "full" | "partial" | "unsupported";

export interface TransitModeMeta {
  key: TransitModeKey;
  label: string;
  shortLabel: string;
  color: string;
  lightText?: boolean;
}

export interface TransitCardInfo {
  id: string;
  name: string;
  shortName: string;
  issuers: string;
  icon: "card" | "nfc" | "qr";
  badge: string;
  integrationBenefit: boolean;
  flatTjBenefit: boolean;
  description: string;
  safeBalanceLabel: string;
  note: string;
  support: Record<TransitModeKey, CardSupportLevel>;
}

export interface TapRule {
  title: string;
  detail: string;
}

export interface RouteCardRecommendation {
  modesUsed: TransitModeKey[];
  recommendedCards: {
    id: string;
    shortName: string;
    note?: string;
    highlightIntegration: boolean;
  }[];
  partialCards: {
    id: string;
    shortName: string;
    reason: string;
  }[];
  unsupportedCards: {
    id: string;
    shortName: string;
    blockedModes: string[];
  }[];
  integrationNeedsSpecificCard: boolean;
  safeBalanceIdr: number;
  mikrotransOnlyFree: boolean;
}

export const TRANSIT_MODES: TransitModeMeta[] = [
  { key: "krl", label: "KRL Commuter", shortLabel: "KRL", color: "#D62126" },
  { key: "mrt", label: "MRT Jakarta", shortLabel: "MRT", color: "#E30613" },
  { key: "lrt_jakarta", label: "LRT Jakarta", shortLabel: "LRT JKT", color: "#C2185B" },
  { key: "lrt_jabodebek", label: "LRT Jabodebek", shortLabel: "LRT JB", color: "#0072BC" },
  { key: "tj", label: "TransJakarta BRT", shortLabel: "TJ BRT", color: "#2F489C" },
  { key: "tj_non_brt", label: "TJ Non-BRT", shortLabel: "Non-BRT", color: "#4CAC67" },
  { key: "mikrotrans", label: "JakLingko Mikrotrans", shortLabel: "Mikrotrans", color: "#00609C" },
];

const MODE_META_BY_KEY: Record<TransitModeKey, TransitModeMeta> = Object.fromEntries(
  TRANSIT_MODES.map((m) => [m.key, m])
) as Record<TransitModeKey, TransitModeMeta>;

export const TRANSIT_CARDS: TransitCardInfo[] = [
  {
    id: "jaklingko",
    name: "Kartu JakLingko",
    shortName: "Kartu JakLingko",
    issuers: "Bank DKI · Mandiri · BNI · BRI · BCA berlogo JakLingko",
    icon: "card",
    badge: "Tarif Integrasi + Intramoda Rp5.000",
    integrationBenefit: true,
    flatTjBenefit: true,
    description:
      "Bisa dipakai di semua moda Jabodetabek sekaligus otomatis mendapat Tarif Integrasi maks Rp10.000 dan plafon intramoda TransJakarta Rp5.000/3 jam (Pergub DKI No. 31/2026).",
    safeBalanceLabel: "Min. Rp10.000 (Rp15.000 untuk MRT/LRT/Transjabodetabek)",
    note: "Paling lengkap untuk transit antar-halte TransJakarta maupun lintas MRT/LRT.",
    support: {
      krl: "full",
      mrt: "full",
      lrt_jakarta: "full",
      lrt_jabodebek: "full",
      tj: "full",
      tj_non_brt: "full",
      mikrotrans: "full",
    },
  },
  {
    id: "bank_kue",
    name: "Uang Elektronik Bank (KUE)",
    shortName: "e-Money / Flazz / TapCash / BRIZZI / JakCard",
    issuers: "Mandiri e-Money · BCA Flazz · BNI TapCash · BRI BRIZZI · JakCard",
    icon: "card",
    badge: "Semua Moda + Hak Integrasi",
    integrationBenefit: true,
    flatTjBenefit: false,
    description:
      "Kartu uang elektronik perbankan diterima di seluruh gerbang rel, halte BRT, Tap On Bus Non-BRT, dan Mikrotrans tanpa ribet ganti kartu.",
    safeBalanceLabel: "Min. Rp15.000",
    note: "Aktivasi sekali di mesin Balance Check Terminal (BCT) stasiun/halte untuk membuka Tarif Integrasi.",
    support: {
      krl: "full",
      mrt: "full",
      lrt_jakarta: "full",
      lrt_jabodebek: "full",
      tj: "full",
      tj_non_brt: "full",
      mikrotrans: "full",
    },
  },
  {
    id: "kmt",
    name: "KMT (Kartu Multi Trip)",
    shortName: "KMT KAI Commuter",
    icon: "card",
    issuers: "KAI Commuter (Loket KRL / Vending Machine)",
    badge: "Rel + Halte BRT (Non-Integrasi)",
    integrationBenefit: false,
    flatTjBenefit: false,
    description:
      "Praktis untuk komuter KRL harian yang terhubung ke MRT, LRT, dan halte utama TransJakarta BRT, namun tidak mendukung perangkat Tap On Bus/angkot.",
    safeBalanceLabel: "Min. Rp5.000 (KRL) · Rp15.000 (MRT/LRT)",
    note: "Tidak berlaku di bus Non-BRT (Tap On Bus) maupun Mikrotrans JakLingko, dan memakai tarif reguler.",
    support: {
      krl: "full",
      mrt: "full",
      lrt_jakarta: "full",
      lrt_jabodebek: "full",
      tj: "full",
      tj_non_brt: "unsupported",
      mikrotrans: "unsupported",
    },
  },
  {
    id: "qris_tap",
    name: "QRIS Tap (NFC HP)",
    shortName: "QRIS Tap NFC",
    issuers: "Livin' · BCA mobile · BRImo · GoPay · ShopeePay · dll.",
    icon: "nfc",
    badge: "Tanpa Kartu Fisik (NFC Android)",
    integrationBenefit: false,
    flatTjBenefit: false,
    description:
      "Tempelkan ponsel Android ber-NFC langsung ke gate stasiun rel maupun reader TransJakarta dengan potongan langsung dari rekening atau e-wallet.",
    safeBalanceLabel: "Sesuai saldo aplikasi (umumnya Rp15.000–Rp25.000)",
    note: "Reader NFC di sebagian armada Mikrotrans belum merata; siapkan KUE fisik sebagai cadangan.",
    support: {
      krl: "full",
      mrt: "full",
      lrt_jakarta: "full",
      lrt_jabodebek: "full",
      tj: "full",
      tj_non_brt: "full",
      mikrotrans: "partial",
    },
  },
  {
    id: "jaklingko_app",
    name: "Aplikasi JakLingko (QR)",
    shortName: "Aplikasi JakLingko (QR)",
    issuers: "Tiket QRIS di Aplikasi JakLingko",
    icon: "qr",
    badge: "QR Tarif Integrasi Maks Rp10.000",
    integrationBenefit: true,
    flatTjBenefit: false,
    description:
      "Beli tiket rute terhemat langsung di aplikasi menggunakan QRIS lalu pindai QR Code di gate TransJakarta BRT, MRT Jakarta, dan LRT Jakarta.",
    safeBalanceLabel: "Bayar pas sesuai tiket di aplikasi",
    note: "Belum berlaku di gate KRL/LRT Jabodebek; di Non-BRT & Mikrotrans hanya armada ber-scanner QR.",
    support: {
      krl: "unsupported",
      mrt: "full",
      lrt_jakarta: "full",
      lrt_jabodebek: "unsupported",
      tj: "full",
      tj_non_brt: "partial",
      mikrotrans: "partial",
    },
  },
];

export const TAP_GOLDEN_RULES: TapRule[] = [
  {
    title: "Wajib Tap-In & Tap-Out",
    detail:
      "Selalu tempel kartu yang sama saat masuk dan keluar gate agar tarif terpotong benar dan kartu tidak terkunci.",
  },
  {
    title: "1 Kartu untuk 1 Penumpang",
    detail:
      "Satu kartu atau akun QRIS Tap hanya bisa dipakai satu orang per perjalanan; keluarga/rombongan perlu kartu masing-masing.",
  },
  {
    title: "Aktivasi BCT untuk Integrasi",
    detail:
      "Untuk kartu bank Non-JakLingko, tempel sekali di mesin Balance Check Terminal (BCT) stasiun/halte agar Tarif Integrasi aktif.",
  },
  {
    title: "Daftar Kartu di Aplikasi JakLingko (Cashback)",
    detail:
      "Jika potongan awal kartu (mis. Transjabodetabek Rp10.000 atau MRT hingga Rp14.000) melebihi tarif integrasi akhir (Rp2.500 + Rp250/km, maks Rp10.000), selisihnya kembali sebagai cashback. Daftarkan KUE Anda di Aplikasi JakLingko agar cashback dapat di-cashout ke e-wallet.",
  },
];

function normalizeLegMode(rawMode?: string | null): TransitModeKey | null {
  if (!rawMode) return null;
  if (
    rawMode === "krl" ||
    rawMode === "tj" ||
    rawMode === "tj_non_brt" ||
    rawMode === "mikrotrans" ||
    rawMode === "mrt" ||
    rawMode === "lrt_jakarta" ||
    rawMode === "lrt_jabodebek"
  ) {
    return rawMode;
  }
  return null;
}

export function evaluateRouteCards(option: RouteOption): RouteCardRecommendation | null {
  if (option.direct_walk_only || option.direct_ojol_only) {
    return null;
  }

  const seenModes = new Set<TransitModeKey>();
  const modesUsed: TransitModeKey[] = [];
  for (const leg of option.transit_route.legs) {
    if (leg.kind !== "ride") continue;
    const key = normalizeLegMode(leg.mode);
    if (key && !seenModes.has(key)) {
      seenModes.add(key);
      modesUsed.push(key);
    }
  }

  if (modesUsed.length === 0) {
    return null;
  }

  const integrationNeedsSpecificCard = Boolean(
    option.fare.jaklingko_applied || option.fare.jaklingko_eligible
  );

  const recommendedCards: RouteCardRecommendation["recommendedCards"] = [];
  const partialCards: RouteCardRecommendation["partialCards"] = [];
  const unsupportedCards: RouteCardRecommendation["unsupportedCards"] = [];

  for (const card of TRANSIT_CARDS) {
    const unsupportedModes = modesUsed.filter((m) => card.support[m] === "unsupported");
    if (unsupportedModes.length > 0) {
      unsupportedCards.push({
        id: card.id,
        shortName: card.shortName,
        blockedModes: unsupportedModes.map((m) => MODE_META_BY_KEY[m].shortLabel),
      });
      continue;
    }

    const partialModes = modesUsed.filter((m) => card.support[m] === "partial");
    if (partialModes.length > 0) {
      partialCards.push({
        id: card.id,
        shortName: card.shortName,
        reason: `Terbatas di ${partialModes.map((m) => MODE_META_BY_KEY[m].shortLabel).join(", ")}`,
      });
      continue;
    }

    const highlightIntegration = integrationNeedsSpecificCard && card.integrationBenefit;
    const note =
      card.id === "bank_kue" && highlightIntegration
        ? "aktivasi BCT"
        : card.id === "jaklingko" && highlightIntegration
          ? "otomatis integrasi"
          : undefined;

    recommendedCards.push({
      id: card.id,
      shortName: card.shortName,
      note,
      highlightIntegration,
    });
  }

  if (integrationNeedsSpecificCard) {
    recommendedCards.sort((a, b) => Number(b.highlightIntegration) - Number(a.highlightIntegration));
  }

  const mikrotransOnlyFree =
    modesUsed.every((m) => m === "mikrotrans") && option.fare.regular_transit_total === 0;

  let minRequired = 5000;
  if (seenModes.has("mrt") || seenModes.has("lrt_jabodebek")) {
    minRequired = 15000;
  } else if (seenModes.has("tj") || seenModes.has("tj_non_brt") || seenModes.has("lrt_jakarta")) {
    minRequired = 10000;
  } else if (seenModes.has("mikrotrans")) {
    minRequired = 5000;
  }

  const safeBalanceIdr = mikrotransOnlyFree
    ? 0
    : Math.max(option.fare.regular_transit_total, minRequired);

  return {
    modesUsed,
    recommendedCards,
    partialCards,
    unsupportedCards,
    integrationNeedsSpecificCard,
    safeBalanceIdr,
    mikrotransOnlyFree,
  };
}
