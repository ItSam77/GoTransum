import type { PlaceSuggestion } from "./types";

type StopIndexTuple = [string, string, string, string, number, number, number, string?];

interface StopIndexPayload {
  v: number;
  stops: StopIndexTuple[];
}

interface StoredStopIndex {
  v: number;
  savedAt: number;
  stops: StopIndexTuple[];
}

interface IndexedStop {
  id: string;
  name: string;
  normName: string;
  tokens: string[];
  mode: string;
  stopType: string;
  lat: number;
  lon: number;
  hubWeight: number;
  typeBoost: number;
  linesSummary: string;
}

const STORAGE_KEY = "gotransum_stops_index_v2";
const INDEX_VERSION = 2;
const TTL_MS = 24 * 60 * 60 * 1000;

let indexedStops: IndexedStop[] | null = null;
let inflightPromise: Promise<boolean> | null = null;

function foldLatin(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function formatModeLabel(mode: string): string {
  switch (mode) {
    case "krl":
      return "KRL";
    case "mrt":
      return "MRT";
    case "lrt_jakarta":
      return "LRT JKT";
    case "lrt_jabodebek":
      return "LRT Jabodebek";
    case "tj":
      return "TJ BRT";
    case "tj_non_brt":
      return "TJ Non-BRT";
    case "mikrotrans":
      return "JakLingko";
    default:
      return mode.toUpperCase();
  }
}

function stopTypeLabel(stopType: string): string {
  if (stopType === "rail") return "Stasiun Rel";
  if (stopType === "non_brt") return "Bus Stop Non-BRT";
  if (stopType === "mikrotrans") return "Pemberhentian JakLingko";
  return "Halte BRT";
}

function typeBoostFor(stopType: string): number {
  if (stopType === "rail") return 14;
  if (stopType === "non_brt") return 6;
  if (stopType === "mikrotrans") return 2;
  return 12;
}

function compileStops(rows: StopIndexTuple[]): IndexedStop[] {
  const out: IndexedStop[] = new Array(rows.length);
  for (let i = 0; i < rows.length; i += 1) {
    const [id, name, mode, stopType, lat, lon, hubWeight, linesSummary] = rows[i];
    const normName = foldLatin(name);
    out[i] = {
      id,
      name,
      normName,
      tokens: normName ? normName.split(" ") : [],
      mode,
      stopType: stopType || "brt",
      lat,
      lon,
      hubWeight: hubWeight || 0,
      typeBoost: typeBoostFor(stopType || "brt"),
      linesSummary: typeof linesSummary === "string" ? linesSummary : "",
    };
  }
  return out;
}

function readFromStorage(): StopIndexTuple[] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredStopIndex;
    if (
      !parsed ||
      parsed.v !== INDEX_VERSION ||
      !Array.isArray(parsed.stops) ||
      parsed.stops.length === 0 ||
      typeof parsed.savedAt !== "number"
    ) {
      return null;
    }
    if (Date.now() - parsed.savedAt > TTL_MS) return null;
    return parsed.stops;
  } catch {
    return null;
  }
}

function writeToStorage(stops: StopIndexTuple[]): void {
  if (typeof window === "undefined") return;
  try {
    const payload: StoredStopIndex = {
      v: INDEX_VERSION,
      savedAt: Date.now(),
      stops,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
  }
}

export function isStopsIndexReady(): boolean {
  return indexedStops !== null && indexedStops.length > 0;
}

export function preloadStopsIndex(): Promise<boolean> {
  if (isStopsIndexReady()) {
    return Promise.resolve(true);
  }
  const stored = readFromStorage();
  if (stored) {
    indexedStops = compileStops(stored);
    return Promise.resolve(true);
  }
  if (inflightPromise) return inflightPromise;

  inflightPromise = fetch("/api/stops-index")
    .then(async (resp) => {
      if (!resp.ok) return false;
      const data = (await resp.json()) as StopIndexPayload;
      if (!data || data.v !== INDEX_VERSION || !Array.isArray(data.stops) || data.stops.length === 0) {
        return false;
      }
      indexedStops = compileStops(data.stops);
      writeToStorage(data.stops);
      return true;
    })
    .catch(() => false)
    .finally(() => {
      inflightPromise = null;
    });

  return inflightPromise;
}

type StopModeFilter =
  | "any"
  | "rail"
  | "krl"
  | "mrt"
  | "lrt_any"
  | "lrt_jakarta"
  | "lrt_jabodebek"
  | "tj_any"
  | "tj_brt"
  | "tj_non_brt"
  | "mikrotrans";

const TJ_PLACE_NEXT_WORDS = new Set([
  "barat",
  "priok",
  "duren",
  "gedong",
  "karang",
  "rejo",
]);

function upgradeFilter(cur: StopModeFilter, next: StopModeFilter): StopModeFilter {
  if (cur === "any") return next;
  if ((cur === "rail" || cur === "tj_any") && next !== "any") return next;
  if (cur === "lrt_any" && (next === "lrt_jakarta" || next === "lrt_jabodebek")) return next;
  return cur;
}

function parseStopQuery(raw: string): {
  isIntent: boolean;
  filter: StopModeFilter;
  remainder: string;
} {
  const cleaned = foldLatin(raw);
  if (!cleaned) return { isIntent: false, filter: "any", remainder: "" };
  const tokens = cleaned.split(" ");
  let isIntent = false;
  let filter: StopModeFilter = "any";
  const keep: string[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const t0 = tokens[i];
    const t1 = tokens[i + 1];
    if (t0 === "bus" && t1 === "stop") {
      isIntent = true;
      filter = upgradeFilter(filter, "tj_non_brt");
      i += 1;
      continue;
    }
    if (t0 === "non" && t1 === "brt") {
      isIntent = true;
      filter = upgradeFilter(filter, "tj_non_brt");
      i += 1;
      continue;
    }
    if (t0 === "lrt" && (t1 === "jabodebek" || t1 === "jb")) {
      isIntent = true;
      filter = upgradeFilter(filter, "lrt_jabodebek");
      i += 1;
      continue;
    }
    if (t0 === "lrt" && (t1 === "jakarta" || t1 === "jkt")) {
      isIntent = true;
      filter = upgradeFilter(filter, "lrt_jakarta");
      i += 1;
      continue;
    }
    if (t0 === "tj" && t1 === "brt") {
      isIntent = true;
      filter = upgradeFilter(filter, "tj_brt");
      i += 1;
      continue;
    }
    if (t0 === "halte" || t0 === "hlt") {
      isIntent = true;
      filter = upgradeFilter(filter, "tj_any");
      continue;
    }
    if (t0 === "transjakarta" || t0 === "busway") {
      isIntent = true;
      filter = upgradeFilter(filter, "tj_any");
      continue;
    }
    if (t0 === "tj" && i === 0 && !TJ_PLACE_NEXT_WORDS.has(t1 ?? "")) {
      isIntent = true;
      filter = upgradeFilter(filter, "tj_any");
      continue;
    }
    if (t0 === "stasiun" || t0 === "sta" || (t0 === "st" && i === 0)) {
      isIntent = true;
      filter = upgradeFilter(filter, "rail");
      continue;
    }
    if (t0 === "krl") {
      isIntent = true;
      filter = upgradeFilter(filter, "krl");
      continue;
    }
    if (t0 === "mrt") {
      isIntent = true;
      filter = upgradeFilter(filter, "mrt");
      continue;
    }
    if (t0 === "lrt") {
      isIntent = true;
      filter = upgradeFilter(filter, "lrt_any");
      continue;
    }
    if (t0 === "jaklingko" || t0 === "mikrotrans") {
      isIntent = true;
      filter = upgradeFilter(filter, "mikrotrans");
      continue;
    }
    keep.push(t0);
  }

  return { isIntent, filter, remainder: keep.join(" ") };
}

function matchesFilter(s: IndexedStop, filter: StopModeFilter): boolean {
  switch (filter) {
    case "any":
      return true;
    case "rail":
      return (
        s.mode === "krl" ||
        s.mode === "mrt" ||
        s.mode === "lrt_jakarta" ||
        s.mode === "lrt_jabodebek"
      );
    case "krl":
      return s.mode === "krl";
    case "mrt":
      return s.mode === "mrt";
    case "lrt_any":
      return s.mode === "lrt_jakarta" || s.mode === "lrt_jabodebek";
    case "lrt_jakarta":
      return s.mode === "lrt_jakarta";
    case "lrt_jabodebek":
      return s.mode === "lrt_jabodebek";
    case "tj_any":
      return s.mode === "tj" || s.mode === "tj_non_brt";
    case "tj_brt":
      return s.mode === "tj" && s.stopType !== "non_brt";
    case "tj_non_brt":
      return s.mode === "tj_non_brt" || s.stopType === "non_brt";
    case "mikrotrans":
      return s.mode === "mikrotrans";
  }
}

function scoreName(s: IndexedStop, q: string, qTokens: string[]): number {
  if (!q) return 40;
  if (s.normName === q) return 120;
  if (s.normName.startsWith(q)) return 100;
  if (s.tokens.some((tok) => tok.startsWith(q))) return 85;
  if (s.normName.includes(q)) return 75;
  if (qTokens.length > 1) {
    if (qTokens.every((qt) => s.tokens.some((tok) => tok.startsWith(qt)))) {
      return 65;
    }
    if (qTokens.every((qt) => s.normName.includes(qt))) {
      return 50;
    }
  }
  return 0;
}

export function searchLocalStopsIndex(rawQuery: string, limit = 8): PlaceSuggestion[] {
  if (!indexedStops || indexedStops.length === 0) return [];
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const { isIntent, filter, remainder } = parseStopQuery(trimmed);
  const q = isIntent ? remainder : foldLatin(trimmed);
  if (!isIntent && q.length < 2) return [];
  const qTokens = q ? q.split(" ") : [];

  const scored: { stop: IndexedStop; score: number }[] = [];
  for (let i = 0; i < indexedStops.length; i += 1) {
    const s = indexedStops[i];
    if (!matchesFilter(s, filter)) continue;
    const nameScore = scoreName(s, q, qTokens);
    if (nameScore <= 0) continue;
    scored.push({ stop: s, score: nameScore + s.typeBoost + s.hubWeight });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.stop.name.length - b.stop.name.length;
  });

  const seen = new Set<string>();
  const out: PlaceSuggestion[] = [];
  for (let i = 0; i < scored.length && out.length < limit; i += 1) {
    const s = scored[i].stop;
    const dedupeKey = `${s.normName}|${s.mode}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const baseSub = `${formatModeLabel(s.mode)} · ${stopTypeLabel(s.stopType)}`;
    out.push({
      label: s.name,
      sublabel: s.linesSummary ? `${baseSub} · Melayani: ${s.linesSummary}` : baseSub,
      lat: s.lat,
      lon: s.lon,
      source: "stop",
      stop_id: s.id,
    });
  }
  return out;
}
