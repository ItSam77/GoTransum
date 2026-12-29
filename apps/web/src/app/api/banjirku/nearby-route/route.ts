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

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const len = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(len) && len > BANJIRKU_MAX_BODY_BYTES) {
      return banjirkuJsonResponse(413, {
        error: "Ukuran payload melebihi batas 32 KB.",
      });
    }
  }

  let bodyBytes: ArrayBuffer;
  try {
    bodyBytes = await req.arrayBuffer();
  } catch {
    return banjirkuJsonResponse(400, { error: "Payload tidak dapat dibaca." });
  }
  if (bodyBytes.byteLength > BANJIRKU_MAX_BODY_BYTES) {
    return banjirkuJsonResponse(413, {
      error: "Ukuran payload melebihi batas 32 KB.",
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bodyBytes));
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

  let upstream: Response;
  try {
    upstream = await fetch(targetUrl.toString(), {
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
  } catch {
    return banjirkuUnavailableResponse();
  }

  if (upstream.status >= 500) {
    return banjirkuUnavailableResponse();
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: buildBanjirkuResponseHeaders(upstream),
  });
}
