import { NextRequest } from "next/server";
import { proxyToRoutingBackend } from "@/lib/upstream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const ALLOWED_GET_PATHS = new Set([
  "meta",
  "network",
  "stops-index",
  "stop",
  "line",
  "geocode",
  "reverse",
  "reports/active",
]);

const ALLOWED_POST_PATHS = new Set([
  "route",
  "recommendations",
  "street/batch",
  "reports",
  "ai/plan",
  "ai/explain-route",
]);

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

function notFoundResponse(): Response {
  return new Response(JSON.stringify({ error: "Endpoint tidak ditemukan." }), {
    status: 404,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function isSafeSegments(segments: string[]): boolean {
  if (!Array.isArray(segments) || segments.length === 0) return false;
  for (const seg of segments) {
    if (
      !seg ||
      seg.includes("..") ||
      seg.includes("/") ||
      seg.includes("\\") ||
      CONTROL_CHAR_RE.test(seg)
    ) {
      return false;
    }
  }
  return true;
}

type RouteContext = {
  params: Promise<{ path: string[] }>;
};

async function handle(req: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  if (!isSafeSegments(path)) {
    return notFoundResponse();
  }

  const normalized = path.join("/");
  const method = req.method.toUpperCase();
  const allowed =
    method === "GET"
      ? ALLOWED_GET_PATHS.has(normalized)
      : method === "POST"
      ? ALLOWED_POST_PATHS.has(normalized)
      : false;

  if (!allowed) {
    return notFoundResponse();
  }

  return proxyToRoutingBackend(req, `/api/${normalized}`);
}

export const GET = handle;
export const POST = handle;
