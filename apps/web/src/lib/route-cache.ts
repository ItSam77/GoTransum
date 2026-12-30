import type { GeoPoint, RouteResponse, StreetJobInput, StreetSegmentResult } from "./types";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const ROUTE_CACHE_MAX = 24;
const ROUTE_CACHE_TTL_MS = 10 * 60 * 1000;
const STREET_CACHE_MAX = 40;
const STREET_CACHE_TTL_MS = 30 * 60 * 1000;

const ROUTE_CACHE = new Map<string, CacheEntry<RouteResponse>>();
const STREET_CACHE = new Map<string, CacheEntry<Record<string, StreetSegmentResult | null>>>();

function readLru<T>(cache: Map<string, CacheEntry<T>>, key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  cache.delete(key);
  cache.set(key, hit);
  return hit.value;
}

function writeLru<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  maxEntries: number,
  ttlMs: number
): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= maxEntries) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map((part) => Number.parseInt(part, 10));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 600;
  return h * 60 + m;
}

function pointKey(pt: GeoPoint): string {
  const sid = pt.stop_id?.trim();
  if (sid) return `s:${sid}`;
  return `${pt.lat.toFixed(4)},${pt.lon.toFixed(4)}`;
}

export function buildRouteClientCacheKey(params: {
  origin: GeoPoint;
  dest: GeoPoint;
  departTime: string;
  dayType: string;
  excludeMikrotrans: boolean;
  maxRoutes?: number;
}): string {
  const bucket = Math.floor(parseMinutes(params.departTime) / 5);
  return [
    pointKey(params.origin),
    pointKey(params.dest),
    params.dayType,
    String(bucket),
    params.excludeMikrotrans ? "1" : "0",
    String(params.maxRoutes ?? 3),
  ].join("|");
}

export function readRouteClientCache(key: string): RouteResponse | null {
  return readLru(ROUTE_CACHE, key);
}

export function writeRouteClientCache(key: string, resp: RouteResponse): void {
  writeLru(ROUTE_CACHE, key, resp, ROUTE_CACHE_MAX, ROUTE_CACHE_TTL_MS);
}

export function buildStreetBatchCacheKey(jobs: StreetJobInput[]): string {
  return jobs
    .map(
      (j) =>
        `${j.slot}:${j.profile}:${j.transfer_key ?? ""}:${j.from.lat.toFixed(5)},${j.from.lon.toFixed(5)}>${j.to.lat.toFixed(5)},${j.to.lon.toFixed(5)}`
    )
    .join(";");
}

export function readStreetBatchCache(
  key: string
): Record<string, StreetSegmentResult | null> | null {
  return readLru(STREET_CACHE, key);
}

export function writeStreetBatchCache(
  key: string,
  segments: Record<string, StreetSegmentResult | null>
): void {
  writeLru(STREET_CACHE, key, segments, STREET_CACHE_MAX, STREET_CACHE_TTL_MS);
}
