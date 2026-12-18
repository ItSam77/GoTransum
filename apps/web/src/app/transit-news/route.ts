import { NextResponse } from "next/server";
import { CURATED_TRANSIT_NEWS, type TransitNewsItem } from "@/data/news";

const RSS_URL =
  "https://news.google.com/rss/search?q=TransJakarta+OR+KRL+Commuter+OR+MRT+Jakarta+OR+LRT+Jabodebek&hl=id&gl=ID&ceid=ID:id";

const CACHE_TTL_MS = 15 * 60 * 1000;
let cachedLiveItems: TransitNewsItem[] | null = null;
let cachedAt = 0;

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sanitizeHttpsUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === "https:") {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  return null;
}

function extractTag(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? decodeHtmlEntities(m[1]) : "";
}

function formatIndonesianDate(rawDate: string): string {
  if (!rawDate) return "Terkini";
  const parsed = new Date(rawDate);
  if (Number.isNaN(parsed.getTime())) return "Terkini";
  return parsed.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function parseRssItems(xml: string, limit: number): TransitNewsItem[] {
  const items: TransitNewsItem[] = [];
  const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/gi) ?? [];
  for (let i = 0; i < itemMatches.length && items.length < limit; i += 1) {
    const raw = itemMatches[i];
    const fullTitle = extractTag(raw, "title");
    const safeLink = sanitizeHttpsUrl(extractTag(raw, "link"));
    const pubDate = extractTag(raw, "pubDate");
    const sourceTag = extractTag(raw, "source");
    const desc = extractTag(raw, "description");
    if (!fullTitle || !safeLink) continue;

    // Google News titles often append " - Media Name" at the end
    let title = fullTitle;
    let source = sourceTag || "Berita Transportasi";
    const splitIdx = fullTitle.lastIndexOf(" - ");
    if (splitIdx > 12) {
      title = fullTitle.slice(0, splitIdx).trim();
      if (!sourceTag) {
        source = fullTitle.slice(splitIdx + 3).trim();
      }
    }

    const summary =
      desc && desc.length > 25 && desc !== fullTitle
        ? desc.slice(0, 180) + (desc.length > 180 ? "..." : "")
        : `Liputan perkembangan layanan transportasi umum Jabodetabek dari ${source}.`;

    items.push({
      id: `live-${i}-${Buffer.from(safeLink).toString("base64").slice(0, 10)}`,
      category: "Berita Terkini",
      title,
      summary,
      date: formatIndonesianDate(pubDate),
      source,
      readTime: "Sumber luar",
      url: safeLink,
    });
  }
  return items;
}

async function fetchLiveTransitNews(): Promise<TransitNewsItem[]> {
  const now = Date.now();
  if (cachedLiveItems && now - cachedAt < CACHE_TTL_MS) {
    return cachedLiveItems;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const resp = await fetch(RSS_URL, {
      signal: controller.signal,
      headers: { "User-Agent": "GoTransitNews/1.0" },
      next: { revalidate: 900 },
    });
    if (!resp.ok) {
      return cachedLiveItems ?? [];
    }
    const xml = await resp.text();
    const parsed = parseRssItems(xml, 6);
    if (parsed.length > 0) {
      cachedLiveItems = parsed;
      cachedAt = now;
    }
    return parsed;
  } catch {
    return cachedLiveItems ?? [];
  } finally {
    clearTimeout(timer);
  }
}

export async function GET() {
  const liveItems = await fetchLiveTransitNews();
  return NextResponse.json({
    items: [...CURATED_TRANSIT_NEWS, ...liveItems],
    liveCount: liveItems.length,
    curatedCount: CURATED_TRANSIT_NEWS.length,
  });
}
