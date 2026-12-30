import type { GeoPoint, RouteResponse, StreetSegmentResult } from "./types";

export interface SavedOfflineRoute {
  id: string;
  savedAt: string;
  origin: GeoPoint;
  dest: GeoPoint;
  departTime: string;
  dayType: string;
  routeResp: RouteResponse;
  selectedIdx: number;
  streetSegments: Record<string, StreetSegmentResult | null>;
}

const SAVED_KEY = "gotransum_saved_routes_v1";
const LAST_KEY = "gotransum_last_route_v1";
const MAX_SAVED_ROUTES = 10;

export function buildSavedRouteId(
  origin: GeoPoint,
  dest: GeoPoint,
  signature: string
): string {
  return [
    origin.lat.toFixed(4),
    origin.lon.toFixed(4),
    dest.lat.toFixed(4),
    dest.lon.toFixed(4),
    signature,
  ].join("|");
}

function safeReadJson<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function safeWriteJson(key: string, value: unknown): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadSavedOfflineRoutes(): SavedOfflineRoute[] {
  const data = safeReadJson<unknown>(SAVED_KEY);
  if (!Array.isArray(data)) return [];
  return data.filter(
    (item): item is SavedOfflineRoute =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as SavedOfflineRoute).id === "string" &&
      Boolean((item as SavedOfflineRoute).origin) &&
      Boolean((item as SavedOfflineRoute).dest) &&
      Boolean((item as SavedOfflineRoute).routeResp?.routes?.length)
  );
}

export function saveOfflineRoute(entry: SavedOfflineRoute): SavedOfflineRoute[] {
  const existing = loadSavedOfflineRoutes().filter((r) => r.id !== entry.id);
  const next = [entry, ...existing].slice(0, MAX_SAVED_ROUTES);
  safeWriteJson(SAVED_KEY, next);
  return next;
}

export function deleteOfflineRoute(id: string): SavedOfflineRoute[] {
  const next = loadSavedOfflineRoutes().filter((r) => r.id !== id);
  safeWriteJson(SAVED_KEY, next);
  return next;
}

export function saveLastRouteCache(entry: SavedOfflineRoute): void {
  safeWriteJson(LAST_KEY, entry);
}

export function loadLastRouteCache(): SavedOfflineRoute | null {
  const item = safeReadJson<SavedOfflineRoute>(LAST_KEY);
  if (!item || !item.origin || !item.dest || !item.routeResp?.routes?.length) {
    return null;
  }
  return item;
}
