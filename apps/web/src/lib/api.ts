import type {
  ActiveReportsResponse,
  AiPlanResponse,
  BanjirkuNearbyPoint,
  BanjirkuNearbyRouteResponse,
  BanjirkuWaterLevelsGeoJson,
  ExplainRoutePayload,
  ExplainRouteResponse,
  GeocodeResponse,
  GeoPoint,
  LineDetailResponse,
  MetaResponse,
  RecommendResponse,
  RouteResponse,
  StopDetailResponse,
  StreetBatchResponse,
  StreetJobInput,
  SubmitReportResponse,
} from "./types";

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, init);
  if (!resp.ok) {
    let msg = `HTTP ${resp.status}`;
    try {
      const errData = (await resp.json()) as { error?: string };
      if (errData?.error) msg = errData.error;
    } catch {
    }
    throw new Error(msg);
  }
  return (await resp.json()) as T;
}

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener("abort", onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      }
    );
  });
}

function writeLruEntry<T>(
  map: Map<string, { data: T; expiresAt: number }>,
  key: string,
  data: T,
  maxEntries: number,
  ttlMs: number
): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, { data, expiresAt: Date.now() + ttlMs });
}

function readLruEntry<T>(
  map: Map<string, { data: T; expiresAt: number }>,
  key: string
): T | null {
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    map.delete(key);
    return null;
  }
  map.delete(key);
  map.set(key, hit);
  return hit.data;
}

let META_CACHE: { data: MetaResponse; expiresAt: number } | null = null;
let META_INFLIGHT: Promise<MetaResponse> | null = null;
const META_TTL_MS = 10 * 60 * 1000;

export async function fetchMeta(signal?: AbortSignal): Promise<MetaResponse> {
  if (META_CACHE && Date.now() <= META_CACHE.expiresAt) {
    return META_CACHE.data;
  }
  if (!META_INFLIGHT) {
    META_INFLIGHT = jsonFetch<MetaResponse>("/api/meta")
      .then((data) => {
        META_CACHE = { data, expiresAt: Date.now() + META_TTL_MS };
        return data;
      })
      .finally(() => {
        META_INFLIGHT = null;
      });
  }
  return raceWithSignal(META_INFLIGHT, signal);
}

export async function fetchGeocode(
  q: string,
  mode: "local" | "full" | "stops" = "full",
  signal?: AbortSignal
): Promise<GeocodeResponse> {
  const params = new URLSearchParams({ q, mode });
  return jsonFetch<GeocodeResponse>(`/api/geocode?${params.toString()}`, { signal });
}

type ReverseResponse = { label: string; lat: number; lon: number; latency_ms: number };
const REVERSE_CACHE = new Map<string, { data: ReverseResponse; expiresAt: number }>();
const REVERSE_INFLIGHT = new Map<string, Promise<ReverseResponse>>();
const REVERSE_CACHE_MAX = 80;
const REVERSE_TTL_MS = 30 * 60 * 1000;

export async function fetchReverse(
  lat: number,
  lon: number,
  signal?: AbortSignal
): Promise<ReverseResponse> {
  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const cached = readLruEntry(REVERSE_CACHE, key);
  if (cached) return cached;
  let inflight = REVERSE_INFLIGHT.get(key);
  if (!inflight) {
    const params = new URLSearchParams({
      lat: String(lat),
      lon: String(lon),
    });
    inflight = jsonFetch<ReverseResponse>(`/api/reverse?${params.toString()}`)
      .then((data) => {
        writeLruEntry(REVERSE_CACHE, key, data, REVERSE_CACHE_MAX, REVERSE_TTL_MS);
        return data;
      })
      .finally(() => {
        REVERSE_INFLIGHT.delete(key);
      });
    REVERSE_INFLIGHT.set(key, inflight);
  }
  return raceWithSignal(inflight, signal);
}

export async function fetchRoutes(
  payload: {
    origin: GeoPoint;
    dest: GeoPoint;
    depart_time: string;
    day_type: string;
    period: string;
    use_integration: boolean;
    prefer_ojol_short_walk: boolean;
    exclude_mikrotrans?: boolean;
    max_routes?: number;
  },
  signal?: AbortSignal
): Promise<RouteResponse> {
  return jsonFetch<RouteResponse>("/api/route", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

export async function fetchStreetBatch(
  jobs: StreetJobInput[],
  signal?: AbortSignal
): Promise<StreetBatchResponse> {
  return jsonFetch<StreetBatchResponse>("/api/street/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jobs }),
    signal,
  });
}

export async function fetchRecommendations(
  payload: {
    origin: GeoPoint;
    category: string;
    tier: string;
    search: string;
    hide_closed: boolean;
    depart_time: string;
    day_type: string;
    period: string;
    use_integration: boolean;
    include_itinerary: boolean;
    itinerary_count?: number;
    limit?: number;
  },
  signal?: AbortSignal
): Promise<RecommendResponse> {
  return jsonFetch<RecommendResponse>("/api/recommendations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

const NETWORK_LAYER_CACHE = new Map<string, GeoJSON.FeatureCollection>();
const NETWORK_LAYER_INFLIGHT = new Map<string, Promise<GeoJSON.FeatureCollection>>();

export async function fetchNetworkLayer(
  layer: "rail" | "brt" | "non_brt" | "mikrotrans" | "stops" | "pois",
  signal?: AbortSignal
): Promise<GeoJSON.FeatureCollection> {
  const cached = NETWORK_LAYER_CACHE.get(layer);
  if (cached) return cached;
  let inflight = NETWORK_LAYER_INFLIGHT.get(layer);
  if (!inflight) {
    inflight = jsonFetch<GeoJSON.FeatureCollection>(`/api/network?layer=${layer}`)
      .then((data) => {
        NETWORK_LAYER_CACHE.set(layer, data);
        return data;
      })
      .finally(() => {
        NETWORK_LAYER_INFLIGHT.delete(layer);
      });
    NETWORK_LAYER_INFLIGHT.set(layer, inflight);
  }
  return raceWithSignal(inflight, signal);
}

const STOP_DETAIL_CACHE = new Map<string, StopDetailResponse>();
const STOP_DETAIL_INFLIGHT = new Map<string, Promise<StopDetailResponse>>();
const MAX_STOP_DETAIL_CACHE = 120;

export async function fetchStopDetail(
  stopId: string,
  signal?: AbortSignal
): Promise<StopDetailResponse> {
  const cached = STOP_DETAIL_CACHE.get(stopId);
  if (cached) {
    STOP_DETAIL_CACHE.delete(stopId);
    STOP_DETAIL_CACHE.set(stopId, cached);
    return cached;
  }
  let inflight = STOP_DETAIL_INFLIGHT.get(stopId);
  if (!inflight) {
    inflight = jsonFetch<StopDetailResponse>(
      `/api/stop?id=${encodeURIComponent(stopId)}`
    )
      .then((data) => {
        if (STOP_DETAIL_CACHE.size >= MAX_STOP_DETAIL_CACHE) {
          const oldest = STOP_DETAIL_CACHE.keys().next().value;
          if (oldest !== undefined) STOP_DETAIL_CACHE.delete(oldest);
        }
        STOP_DETAIL_CACHE.set(stopId, data);
        return data;
      })
      .finally(() => {
        STOP_DETAIL_INFLIGHT.delete(stopId);
      });
    STOP_DETAIL_INFLIGHT.set(stopId, inflight);
  }
  return raceWithSignal(inflight, signal);
}

const LINE_DETAIL_CACHE = new Map<string, LineDetailResponse>();
const LINE_DETAIL_INFLIGHT = new Map<string, Promise<LineDetailResponse>>();
const MAX_LINE_DETAIL_CACHE = 80;

export async function fetchLineDetail(
  lineId: string,
  signal?: AbortSignal
): Promise<LineDetailResponse> {
  const cached = LINE_DETAIL_CACHE.get(lineId);
  if (cached) {
    LINE_DETAIL_CACHE.delete(lineId);
    LINE_DETAIL_CACHE.set(lineId, cached);
    return cached;
  }
  let inflight = LINE_DETAIL_INFLIGHT.get(lineId);
  if (!inflight) {
    inflight = jsonFetch<LineDetailResponse>(
      `/api/line?id=${encodeURIComponent(lineId)}`
    )
      .then((data) => {
        if (LINE_DETAIL_CACHE.size >= MAX_LINE_DETAIL_CACHE) {
          const oldest = LINE_DETAIL_CACHE.keys().next().value;
          if (oldest !== undefined) LINE_DETAIL_CACHE.delete(oldest);
        }
        LINE_DETAIL_CACHE.set(lineId, data);
        return data;
      })
      .finally(() => {
        LINE_DETAIL_INFLIGHT.delete(lineId);
      });
    LINE_DETAIL_INFLIGHT.set(lineId, inflight);
  }
  return raceWithSignal(inflight, signal);
}

export async function fetchAiPlan(
  payload: {
    prompt: string;
    depart_time: string;
    day_type: string;
    origin_hint?: GeoPoint | null;
  },
  signal?: AbortSignal
): Promise<AiPlanResponse> {
  return jsonFetch<AiPlanResponse>("/api/ai/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

export async function fetchAiExplainRoute(
  payload: ExplainRoutePayload,
  signal?: AbortSignal
): Promise<ExplainRouteResponse> {
  return jsonFetch<ExplainRouteResponse>("/api/ai/explain-route", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

let ALERTS_CACHE: { data: ActiveReportsResponse; expiresAt: number } | null = null;
let ALERTS_INFLIGHT: Promise<ActiveReportsResponse> | null = null;
const ALERTS_TTL_MS = 30 * 1000;

export async function fetchActiveCommunityAlerts(
  signal?: AbortSignal,
  force = false
): Promise<ActiveReportsResponse> {
  if (!force && ALERTS_CACHE && Date.now() <= ALERTS_CACHE.expiresAt) {
    return ALERTS_CACHE.data;
  }
  if (!ALERTS_INFLIGHT) {
    ALERTS_INFLIGHT = jsonFetch<ActiveReportsResponse>("/api/reports/active")
      .then((data) => {
        ALERTS_CACHE = { data, expiresAt: Date.now() + ALERTS_TTL_MS };
        return data;
      })
      .finally(() => {
        ALERTS_INFLIGHT = null;
      });
  }
  return raceWithSignal(ALERTS_INFLIGHT, signal);
}

export async function submitCommunityReport(
  payload: {
    text: string;
    line_id_hint?: string | null;
  },
  signal?: AbortSignal
): Promise<SubmitReportResponse> {
  const res = await jsonFetch<SubmitReportResponse>("/api/reports", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  ALERTS_CACHE = null;
  return res;
}

let WATER_LEVELS_CACHE: { data: BanjirkuWaterLevelsGeoJson; expiresAt: number } | null = null;
let WATER_LEVELS_INFLIGHT: Promise<BanjirkuWaterLevelsGeoJson> | null = null;
const WATER_LEVELS_TTL_MS = 2 * 60 * 1000;

export async function fetchBanjirkuWaterLevels(
  signal?: AbortSignal
): Promise<BanjirkuWaterLevelsGeoJson> {
  if (WATER_LEVELS_CACHE && Date.now() <= WATER_LEVELS_CACHE.expiresAt) {
    return WATER_LEVELS_CACHE.data;
  }
  if (!WATER_LEVELS_INFLIGHT) {
    WATER_LEVELS_INFLIGHT = jsonFetch<BanjirkuWaterLevelsGeoJson>(
      "/api/banjirku/water-levels?format=geojson",
      { cache: "no-store" }
    )
      .then((data) => {
        WATER_LEVELS_CACHE = { data, expiresAt: Date.now() + WATER_LEVELS_TTL_MS };
        return data;
      })
      .finally(() => {
        WATER_LEVELS_INFLIGHT = null;
      });
  }
  return raceWithSignal(WATER_LEVELS_INFLIGHT, signal);
}

const BANJIRKU_NEARBY_CACHE = new Map<
  string,
  { data: BanjirkuNearbyRouteResponse; expiresAt: number }
>();
const BANJIRKU_NEARBY_INFLIGHT = new Map<string, Promise<BanjirkuNearbyRouteResponse>>();
const BANJIRKU_NEARBY_MAX = 30;
const BANJIRKU_NEARBY_TTL_MS = 3 * 60 * 1000;

export async function fetchBanjirkuNearbyRoute(
  payload: {
    radiusKm?: number;
    onlySiaga?: boolean;
    points: BanjirkuNearbyPoint[];
  },
  signal?: AbortSignal
): Promise<BanjirkuNearbyRouteResponse> {
  const key = `${payload.radiusKm ?? 2.5}|${payload.onlySiaga ? 1 : 0}|${payload.points
    .map((p) => `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`)
    .join(";")}`;
  const cached = readLruEntry(BANJIRKU_NEARBY_CACHE, key);
  if (cached) return cached;
  let inflight = BANJIRKU_NEARBY_INFLIGHT.get(key);
  if (!inflight) {
    inflight = jsonFetch<BanjirkuNearbyRouteResponse>("/api/banjirku/nearby-route", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store",
    })
      .then((data) => {
        writeLruEntry(
          BANJIRKU_NEARBY_CACHE,
          key,
          data,
          BANJIRKU_NEARBY_MAX,
          BANJIRKU_NEARBY_TTL_MS
        );
        return data;
      })
      .finally(() => {
        BANJIRKU_NEARBY_INFLIGHT.delete(key);
      });
    BANJIRKU_NEARBY_INFLIGHT.set(key, inflight);
  }
  return raceWithSignal(inflight, signal);
}

