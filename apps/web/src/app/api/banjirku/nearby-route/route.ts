import { NextRequest } from "next/server";
import {
  BANJIRKU_MAX_BODY_BYTES,
  BANJIRKU_TIMEOUT_MS,
  banjirkuJsonResponse,
  banjirkuNotConfiguredResponse,
  banjirkuUnavailableResponse,
  buildBanjirkuResponseHeaders,
  resolveBanjirkuApiBase,
} from "@/lib/banjirku";
import { readBodyWithLimit } from "@/lib/upstream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_CACHE_ENTRIES = 256;
const CACHE_TTL_MS = 60_000;
const MAX_CACHE_BODY_BYTES = 256 * 1024;

interface UpstreamSnapshot {
  status: number;
  contentType: string;
  body: ArrayBuffer;
  headers: [string, string][];
}

const NEARBY_CACHE = new Map<string, { snap: UpstreamSnapshot; expiresAt: number }>();
const NEARBY_INFLIGHT = new Map<string, Promise<UpstreamSnapshot | null>>();

function getCachedNearby(key: string): UpstreamSnapshot | null {
  const hit = NEARBY_CACHE.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    NEARBY_CACHE.delete(key);
    return null;
  }
  NEARBY_CACHE.delete(key);
  NEARBY_CACHE.set(key, hit);
  return hit.snap;
}

function setCachedNearby(key: string, snap: UpstreamSnapshot): void {
  if (NEARBY_CACHE.has(key)) {
    NEARBY_CACHE.delete(key);
  } else if (NEARBY_CACHE.size >= MAX_CACHE_ENTRIES) {
    const oldest = NEARBY_CACHE.keys().next().value;
    if (oldest !== undefined) NEARBY_CACHE.delete(oldest);
  }
  NEARBY_CACHE.set(key, { snap, expiresAt: Date.now() + CACHE_TTL_MS });
}

function buildNearbyCacheKey(baseUrl: string, body: ValidatedNearbyBody): string {
  const pts = Array.from(
    new Set(
      body.points.map(
        (p) => `${p.lat.toFixed(3)},${p.lon.toFixed(3)}:${(p.label ?? "").slice(0, 32)}`
      )
    )
  ).sort();
  return `${baseUrl}|${body.radiusKm ?? "d"}|${body.onlySiaga ?? "d"}|${pts.join(";")}`;
}

interface ValidatedNearbyBody {
  radiusKm?: number;
  onlySiaga?: boolean;
  points: Array<{ lat: number; lon: number; label?: string }>;
}

function validateNearbyBody(raw: unknown): ValidatedNearbyBody | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  if (!Array.isArray(obj.points) || obj.points.length < 1 || obj.points.length > 50) {
    return null;
  }

  const points: ValidatedNearbyBody["points"] = [];
  for (const item of obj.points) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const p = item as Record<string, unknown>;
    if (
      typeof p.lat !== "number" ||
      !Number.isFinite(p.lat) ||
      p.lat < -90 ||
      p.lat > 90 ||
      typeof p.lon !== "number" ||
      !Number.isFinite(p.lon) ||
      p.lon < -180 ||
      p.lon > 180
    ) {
      return null;
    }
    const clean: { lat: number; lon: number; label?: string } = {
      lat: p.lat,
      lon: p.lon,
    };
    if (typeof p.label === "string" && p.label.trim()) {
      clean.label = p.label.trim().slice(0, 120);
    }
    points.push(clean);
  }

  const out: ValidatedNearbyBody = { points };
  if (obj.radiusKm !== undefined) {
    if (
      typeof obj.radiusKm !== "number" ||
      !Number.isFinite(obj.radiusKm) ||
      obj.radiusKm < 0.1 ||
      obj.radiusKm > 15
    ) {
      return null;
    }
    out.radiusKm = obj.radiusKm;
  }
  if (obj.onlySiaga !== undefined) {
    if (typeof obj.onlySiaga !== "boolean") return null;
    out.onlySiaga = obj.onlySiaga;
  }
  return out;
}

export async function POST(req: NextRequest) {
  const baseUrl = resolveBanjirkuApiBase();
  if (!baseUrl) {
    return banjirkuNotConfiguredResponse();
  }

  const bodyRes = await readBodyWithLimit(
    req,
    BANJIRKU_MAX_BODY_BYTES,
    "Ukuran payload melebihi batas 32 KB."
  );
  if (!bodyRes.ok) {
    return banjirkuJsonResponse(bodyRes.status, { error: bodyRes.error });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bodyRes.data));
  } catch {
    return banjirkuJsonResponse(400, { error: "Format JSON tidak valid." });
  }

  const validated = validateNearbyBody(parsed);
  if (!validated) {
    return banjirkuJsonResponse(400, {
      error: "Parameter points (1-50 titik valid), radiusKm (0.1-15), atau onlySiaga tidak valid.",
    });
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL("/api/water-levels/nearby-route", `${baseUrl}/`);
  } catch {
    return banjirkuUnavailableResponse();
  }

  const cacheKey = buildNearbyCacheKey(baseUrl, validated);
  const cached = getCachedNearby(cacheKey);
  if (cached) {
    return new Response(cached.body, {
      status: 200,
      headers: {
        "content-type": cached.contentType,
        "cache-control": "no-store",
      },
    });
  }

  let pending = NEARBY_INFLIGHT.get(cacheKey);
  if (!pending) {
    pending = (async (): Promise<UpstreamSnapshot | null> => {
      try {
        const upstream = await fetch(targetUrl.toString(), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify(validated),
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
          setCachedNearby(cacheKey, snap);
        }
        return snap;
      } catch {
        return null;
      } finally {
        NEARBY_INFLIGHT.delete(cacheKey);
      }
    })();
    NEARBY_INFLIGHT.set(cacheKey, pending);
  }

  const snap = await pending;
  if (!snap) {
    return banjirkuUnavailableResponse();
  }

  return new Response(snap.body, {
    status: snap.status,
    headers: new Headers(snap.headers),
  });
}
