import { NextRequest } from "next/server";
import { proxyToRoutingBackend } from "@/lib/upstream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return proxyToRoutingBackend(req, "/healthz");
}
