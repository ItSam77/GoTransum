import { NextRequest } from "next/server";
import { proxyToRoutingBackend } from "@/lib/upstream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const resp = await proxyToRoutingBackend(req, "/healthz");
  await resp.body?.cancel().catch(() => {});

  if (resp.ok) {
    return new Response(JSON.stringify({ status: "ok" }), {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }

  return new Response(JSON.stringify({ status: "unavailable" }), {
    status: 503,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
