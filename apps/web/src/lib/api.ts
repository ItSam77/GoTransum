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
  MetaResponse,
  RecommendResponse,
  RouteResponse,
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
      // ignore non-json error body
    }
    throw new Error(msg);
  }
  return (await resp.json()) as T;
}

export async function fetchMeta(signal?: AbortSignal): Promise<MetaResponse> {
  return jsonFetch<MetaResponse>("/api/meta", { signal });
}

export async function fetchGeocode(
  q: string,
  mode: "local" | "full" | "stops" = "full",
  signal?: AbortSignal
): Promise<GeocodeResponse> {
  const params = new URLSearchParams({ q, mode });
  return jsonFetch<GeocodeResponse>(`/api/geocode?${params.toString()}`, { signal });
}

export async function fetchReverse(
  lat: number,
  lon: number,
  signal?: AbortSignal
): Promise<{ label: string; lat: number; lon: number; latency_ms: number }> {
  const params = new URLSearchParams({
    lat: String(lat),
    lon: String(lon),
  });
  return jsonFetch(`/api/reverse?${params.toString()}`, { signal });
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

export async function fetchNetworkLayer(
  layer: "rail" | "brt" | "non_brt" | "mikrotrans" | "stops" | "pois",
  signal?: AbortSignal
): Promise<GeoJSON.FeatureCollection> {
  return jsonFetch<GeoJSON.FeatureCollection>(`/api/network?layer=${layer}`, { signal });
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

export async function fetchActiveCommunityAlerts(
  signal?: AbortSignal
): Promise<ActiveReportsResponse> {
  return jsonFetch<ActiveReportsResponse>("/api/reports/active", { signal });
}

export async function submitCommunityReport(
  payload: {
    text: string;
    line_id_hint?: string | null;
  },
  signal?: AbortSignal
): Promise<SubmitReportResponse> {
  return jsonFetch<SubmitReportResponse>("/api/reports", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

export async function fetchBanjirkuWaterLevels(
  signal?: AbortSignal
): Promise<BanjirkuWaterLevelsGeoJson> {
  return jsonFetch<BanjirkuWaterLevelsGeoJson>(
    "/api/banjirku/water-levels?format=geojson",
    { signal, cache: "no-store" }
  );
}

export async function fetchBanjirkuNearbyRoute(
  payload: {
    radiusKm?: number;
    onlySiaga?: boolean;
    points: BanjirkuNearbyPoint[];
  },
  signal?: AbortSignal
): Promise<BanjirkuNearbyRouteResponse> {
  return jsonFetch<BanjirkuNearbyRouteResponse>("/api/banjirku/nearby-route", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
    cache: "no-store",
  });
}

