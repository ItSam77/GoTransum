import { NextRequest } from "next/server";

const PROXY_HOP_HEADER = "x-gotransum-proxy-hop";
const SAFE_RESPONSE_HEADERS = [
  "content-type",
  "cache-control",
  "etag",
  "vary",
  "retry-after",
] as const;
const UPSTREAM_TIMEOUT_MS = 12_000;
export const MAX_UPSTREAM_BODY_BYTES = 64 * 1024;

export type BoundedBodyResult =
  | { ok: true; data: ArrayBuffer }
  | { ok: false; status: 400 | 413; error: string };

export async function readBodyWithLimit(
  req: NextRequest,
  maxBytes: number,
  tooLargeMessage: string
): Promise<BoundedBodyResult> {
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const len = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(len) && len > maxBytes) {
      return { ok: false, status: 413, error: tooLargeMessage };
    }
  }

  try {
    if (req.body) {
      const reader = req.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false, status: 413, error: tooLargeMessage };
        }
        chunks.push(value);
      }

      const out = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return { ok: true, data: out.buffer };
    }

    const ab = await req.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      return { ok: false, status: 413, error: tooLargeMessage };
    }
    return { ok: true, data: ab };
  } catch {
    return { ok: false, status: 400, error: "Payload tidak dapat dibaca." };
  }
}

export function resolveRoutingApiBase(): { baseUrl: string | null; isVercel: boolean } {
  const isVercel = Boolean(process.env.VERCEL);
  const raw = (process.env.ROUTING_API_URL || "").trim();

  if (!raw) {
    if (isVercel) {
      return { baseUrl: null, isVercel: true };
    }
    return { baseUrl: "http://127.0.0.1:8080", isVercel: false };
  }

  const withScheme = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  const cleaned = withScheme.replace(/\/+$/, "").replace(/\/api$/i, "");
  return { baseUrl: cleaned, isVercel };
}

function jsonError(status: number, payload: Record<string, string>): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export async function proxyToRoutingBackend(
  req: NextRequest,
  upstreamPath: string
): Promise<Response> {
  const { baseUrl } = resolveRoutingApiBase();
  if (!baseUrl) {
    return jsonError(503, {
      error: "ROUTING_API_URL belum diatur di Environment Variables Vercel.",
    });
  }

  const hopRaw = req.headers.get(PROXY_HOP_HEADER);
  const hop = hopRaw ? Number.parseInt(hopRaw, 10) : 0;
  if (Number.isFinite(hop) && hop >= 3) {
    return jsonError(508, {
      error: "Proxy loop terdeteksi menuju ROUTING_API_URL.",
    });
  }

  if (upstreamPath.includes("..") || upstreamPath.includes("\\")) {
    return jsonError(400, {
      error: "Path permintaan tidak valid.",
    });
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL(`${upstreamPath}${req.nextUrl.search}`, `${baseUrl}/`);
  } catch {
    return jsonError(500, {
      error: "Format ROUTING_API_URL tidak valid. Gunakan format seperti http://<IP_VPS>:3000.",
    });
  }

  if (targetUrl.pathname !== "/healthz" && !targetUrl.pathname.startsWith("/api/")) {
    return jsonError(400, {
      error: "Path permintaan tidak valid.",
    });
  }

  if (targetUrl.origin === req.nextUrl.origin) {
    return jsonError(502, {
      error: "ROUTING_API_URL mengarah ke domain yang sama (loop). Arahkan ke URL/IP VPS.",
    });
  }

  const upstreamHeaders = new Headers();
  upstreamHeaders.set("accept", req.headers.get("accept") || "application/json");

  const contentType = req.headers.get("content-type");
  if (contentType) upstreamHeaders.set("content-type", contentType);

  upstreamHeaders.set("user-agent", req.headers.get("user-agent") || "GoTransum-Web/2.0");

  // Forward client IP only when running behind a trusted platform/reverse proxy.
  // Never blindly forward spoofable raw x-real-ip headers from the public client.
  const proxySecret = (process.env.PROXY_SHARED_SECRET || "").trim();
  const isVercel = Boolean(process.env.VERCEL);
  const trustProxy = (process.env.TRUST_PROXY || "").trim().toLowerCase() === "true";

  if (isVercel) {
    const vercelIp = (req.headers.get("x-vercel-forwarded-for") || "")
      .split(",")
      .map((s) => s.trim())
      .find(Boolean);
    const fallbackXff = (req.headers.get("x-forwarded-for") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .pop();
    const clientIp = vercelIp || fallbackXff;
    if (clientIp) {
      upstreamHeaders.set("x-real-ip", clientIp);
      if (proxySecret) {
        upstreamHeaders.set("x-proxy-secret", proxySecret);
      }
    }
  } else if (trustProxy) {
    const xRealIp = (req.headers.get("x-real-ip") || "").trim();
    const xff = (req.headers.get("x-forwarded-for") || "").trim();
    if (xRealIp) upstreamHeaders.set("x-real-ip", xRealIp);
    if (xff) upstreamHeaders.set("x-forwarded-for", xff);
    if (proxySecret && (xRealIp || xff)) {
      upstreamHeaders.set("x-proxy-secret", proxySecret);
    }
  }

  upstreamHeaders.set(PROXY_HOP_HEADER, String((Number.isFinite(hop) ? hop : 0) + 1));

  const method = req.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  let body: ArrayBuffer | undefined;
  if (hasBody) {
    const bodyRes = await readBodyWithLimit(
      req,
      MAX_UPSTREAM_BODY_BYTES,
      "Ukuran payload melebihi batas 64 KB."
    );
    if (!bodyRes.ok) {
      return jsonError(bodyRes.status, { error: bodyRes.error });
    }
    body = bodyRes.data;
  }

  let upstream: Response;
  try {
    upstream = await fetch(targetUrl.toString(), {
      method,
      headers: upstreamHeaders,
      body,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Network error";
    return jsonError(502, {
      error: "Tidak dapat terhubung ke backend VPS. Pastikan VPS aktif dan port terbuka.",
      detail,
    });
  }

  const upstreamContentType = upstream.headers.get("content-type") || "";
  if (upstream.status === 404 && !upstreamContentType.toLowerCase().includes("json")) {
    return jsonError(404, {
      error: "Endpoint tidak tersedia.",
    });
  }

  // Do not copy content-encoding / content-length / transfer-encoding because
  // Node.js fetch (undici) automatically decompresses gzip upstream responses.
  const responseHeaders = new Headers();
  for (const name of SAFE_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
}
