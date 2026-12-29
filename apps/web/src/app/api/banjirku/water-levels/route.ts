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

  let upstream: Response;
  try {
    upstream = await fetch(targetUrl.toString(), {
      method: "GET",
      headers: { accept: "application/geo+json, application/json" },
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
