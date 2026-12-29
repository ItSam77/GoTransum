export const BANJIRKU_TIMEOUT_MS = 2_500;
export const BANJIRKU_MAX_BODY_BYTES = 32 * 1024;
export const SAFE_BANJIRKU_HEADERS = [
  "content-type",
  "cache-control",
  "etag",
  "vary",
] as const;

export function resolveBanjirkuApiBase(): string | null {
  const isVercel = Boolean(process.env.VERCEL);
  const isProd = process.env.NODE_ENV === "production";
  const raw = (process.env.BANJIRKU_API_URL || "").trim();

  if (!raw) {
    if (isVercel || isProd) return null;
    return "http://localhost:3005";
  }

  const withScheme = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  return withScheme.replace(/\/+$/, "").replace(/\/api$/i, "");
}

export function banjirkuJsonResponse(
  status: number,
  payload: Record<string, unknown>
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export function banjirkuNotConfiguredResponse(): Response {
  return banjirkuJsonResponse(503, {
    error: "BanjirKu belum dikonfigurasi di environment ini",
  });
}

export function banjirkuUnavailableResponse(): Response {
  return banjirkuJsonResponse(502, {
    error: "BanjirKu tidak tersedia sementara",
  });
}

export function buildBanjirkuResponseHeaders(upstream: Response): Headers {
  // Never copy content-encoding / content-length / transfer-encoding because
  // Node.js fetch (undici) transparently decompresses upstream responses.
  const headers = new Headers();
  for (const name of SAFE_BANJIRKU_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set("cache-control", "no-store");
  return headers;
}
