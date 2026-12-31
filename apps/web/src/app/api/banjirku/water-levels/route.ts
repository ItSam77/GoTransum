import { NextRequest } from "next/server";
import {
  BANJIRKU_TIMEOUT_MS,
  banjirkuNotConfiguredResponse,
  banjirkuUnavailableResponse,
  buildBanjirkuResponseHeaders,
  resolveBanjirkuApiBase,
} from "@/lib/banjirku";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_QUERY_KEYS = [
  "format",
  "bbox",
  "status",
  "lat",
  "lon",
  "radiusKm",
  "stationId",
  "limit",
] as const;

const MAX_CACHE_ENTRIES = 64;
const CACHE_TTL_MS = 45_000;
const MAX_CACHE_BODY_BYTES = 512 * 1024;

interface UpstreamSnapshot {
  status: number;
  contentType: string;
  body: ArrayBuffer;
  headers: [string, string][];
}

const WATER_LEVEL_CACHE = new Map<string, { snap: UpstreamSnapshot; expiresAt: number }>();
const WATER_LEVEL_INFLIGHT = new Map<string, Promise<UpstreamSnapshot | null>>();

function getCachedSnapshot(key: string): UpstreamSnapshot | null {
  const hit = WATER_LEVEL_CACHE.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    WATER_LEVEL_CACHE.delete(key);
    return null;
  }
  WATER_LEVEL_CACHE.delete(key);
  WATER_LEVEL_CACHE.set(key, hit);
  return hit.snap;
}

function setCachedSnapshot(key: string, snap: UpstreamSnapshot): void {
  if (WATER_LEVEL_CACHE.has(key)) {
    WATER_LEVEL_CACHE.delete(key);
  } else if (WATER_LEVEL_CACHE.size >= MAX_CACHE_ENTRIES) {
    const oldest = WATER_LEVEL_CACHE.keys().next().value;
    if (oldest !== undefined) WATER_LEVEL_CACHE.delete(oldest);
  }
  WATER_LEVEL_CACHE.set(key, { snap, expiresAt: Date.now() + CACHE_TTL_MS });
}

export async function GET(req: NextRequest) {
  const baseUrl = resolveBanjirkuApiBase();
  if (!baseUrl) {
    return banjirkuNotConfiguredResponse();
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL("/api/water-levels", `${baseUrl}/`);
  } catch {
    return banjirkuUnavailableResponse();
  }

  for (const key of ALLOWED_QUERY_KEYS) {
    const value = req.nextUrl.searchParams.get(key);
    if (value !== null && value !== "") {
      targetUrl.searchParams.set(key, value);
    }
  }
  targetUrl.searchParams.sort();
  const cacheKey = `${baseUrl}?${targetUrl.searchParams.toString()}`;

  const cached = getCachedSnapshot(cacheKey);
  if (cached) {
    return new Response(cached.body, {
      status: 200,
      headers: {
        "content-type": cached.contentType,
        "cache-control": "public, max-age=30, stale-while-revalidate=60",
      },
    });
  }

  let pending = WATER_LEVEL_INFLIGHT.get(cacheKey);
  if (!pending) {
    pending = (async (): Promise<UpstreamSnapshot | null> => {
      try {
        const upstream = await fetch(targetUrl.toString(), {
          method: "GET",
          headers: { accept: "application/geo+json, application/json" },
          redirect: "manual",
          cache: "no-store",
          signal: AbortSignal.timeout(BANJIRKU_TIMEOUT_MS),
        });
        if (upstream.status >= 500) {
          return null;
        }
        const body = await upstream.arrayBuffer();
        const headers = buildBanjirkuResponseHeaders(upstream);
        const contentType = headers.get("content-type") || "application/json; charset=utf-8";
        const snap: UpstreamSnapshot = {
          status: upstream.status,
          contentType,
          body,
          headers: Array.from(headers.entries()),
        };
        if (upstream.status === 200 && body.byteLength <= MAX_CACHE_BODY_BYTES) {
          setCachedSnapshot(cacheKey, snap);
        }
        return snap;
      } catch {
        return null;
      } finally {
        WATER_LEVEL_INFLIGHT.delete(cacheKey);
      }
    })();
    WATER_LEVEL_INFLIGHT.set(cacheKey, pending);
  }

  const snap = await pending;
  if (!snap) {
    return banjirkuUnavailableResponse();
  }

  if (snap.status === 200 && snap.body.byteLength <= MAX_CACHE_BODY_BYTES) {
    return new Response(snap.body, {
      status: 200,
      headers: {
        "content-type": snap.contentType,
        "cache-control": "public, max-age=30, stale-while-revalidate=60",
      },
    });
  }

  return new Response(snap.body, {
    status: snap.status,
    headers: new Headers(snap.headers),
  });
}
