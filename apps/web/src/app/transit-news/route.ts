import { NextResponse } from "next/server";
import { CURATED_TRANSIT_NEWS } from "@/data/news";

export async function GET() {
  return NextResponse.json({
    items: CURATED_TRANSIT_NEWS,
    curatedCount: CURATED_TRANSIT_NEWS.length,
  });
}
