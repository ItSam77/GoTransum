"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, BookOpen, ExternalLink, Newspaper, X } from "lucide-react";
import {
  CURATED_TRANSIT_NEWS,
  type NewsCategory,
  type TransitNewsItem,
} from "@/data/news";

function isSafeHttpsUrl(url?: string): url is string {
  return Boolean(url && url.startsWith("https://"));
}

export function NewsSection() {
  const [newsItems, setNewsItems] = useState<TransitNewsItem[]>(CURATED_TRANSIT_NEWS);
  const [liveCount, setLiveCount] = useState(0);
  const [newsLoading, setNewsLoading] = useState(true);
  const [newsCategory, setNewsCategory] = useState<"Semua" | NewsCategory>("Semua");
  const [readingArticle, setReadingArticle] = useState<TransitNewsItem | null>(null);

  useEffect(() => {
    fetch("/transit-news")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { items?: TransitNewsItem[]; liveCount?: number } | null) => {
        if (data?.items && data.items.length > 0) {
          setNewsItems(data.items);
          setLiveCount(data.liveCount ?? 0);
        }
      })
      .catch(() => {})
      .finally(() => setNewsLoading(false));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setReadingArticle(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const filteredNews = useMemo(() => {
    if (newsCategory === "Semua") return newsItems;
    return newsItems.filter((item) => item.category === newsCategory);
  }, [newsItems, newsCategory]);

  const featuredNews = useMemo(() => {
    return filteredNews.find((item) => item.featured) ?? filteredNews[0] ?? null;
  }, [filteredNews]);

  const remainingNews = useMemo(() => {
    if (!featuredNews) return [];
    return filteredNews.filter((item) => item.id !== featuredNews.id);
  }, [filteredNews, featuredNews]);

  return (
    <>
      <section className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-hud-navy flex items-center gap-2">
              <Newspaper className="w-6 h-6 text-hud-cyan shrink-0" aria-hidden="true" />
              <span>Berita &amp; Info Layanan Transit</span>
            </h1>
            <p className="text-xs sm:text-sm text-hud-muted">
              Pembaruan operasional koridor, panduan tarif integrasi, dan kabar transportasi umum
              Jabodetabek.
              {!newsLoading && liveCount > 0 && (
                <span className="ml-1 font-semibold text-hud-cyan-deep tabular-nums">
                  ({liveCount} berita terkini termuat)
                </span>
              )}
            </p>
          </div>

          <div
            className="flex items-center gap-1.5 flex-wrap shrink-0"
            role="group"
            aria-label="Filter kategori berita"
          >
            {(["Semua", "Info Layanan", "Panduan", "Berita Terkini"] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setNewsCategory(cat)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
                  newsCategory === cat
                    ? "bg-hud-navy text-white border-hud-navy"
                    : "bg-white text-hud-muted border-hud-border hover:text-hud-ink hover:border-slate-400"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {filteredNews.length === 0 ? (
          <div className="rounded-2xl bg-white border border-hud-border p-6 text-sm text-hud-muted">
            Belum ada item berita untuk kategori ini.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Featured Lead Article */}
            {featuredNews && (
              <article className="lg:col-span-5 rounded-2xl bg-white border border-hud-border shadow-sm p-4 sm:p-6 flex flex-col justify-between gap-5">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="px-2.5 py-0.5 rounded-full bg-hud-cyan-tint text-hud-cyan-deep font-bold">
                      {featuredNews.category}
                    </span>
                    <span className="text-hud-muted font-medium tabular-nums">
                      {featuredNews.date} · {featuredNews.readTime}
                    </span>
                  </div>

                  <h2 className="font-display text-xl font-bold text-hud-navy leading-snug">
                    {featuredNews.title}
                  </h2>

                  <p className="text-sm text-hud-muted leading-relaxed">{featuredNews.summary}</p>
                </div>

                <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-hud-muted">
                    {featuredNews.source}
                  </span>

                  {isSafeHttpsUrl(featuredNews.url) ? (
                    <a
                      href={featuredNews.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-hud-cyan-deep hover:underline"
                    >
                      <span>Baca di sumber</span>
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setReadingArticle(featuredNews)}
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-hud-cyan-deep hover:underline cursor-pointer"
                    >
                      <span>Baca selengkapnya</span>
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </article>
            )}

            {/* News Feed List */}
            <div className="lg:col-span-7 rounded-2xl bg-white border border-hud-border shadow-sm divide-y divide-slate-200 overflow-hidden">
              {remainingNews.map((item) => (
                <article
                  key={item.id}
                  className="p-4 sm:p-5 hover:bg-hud-inset/50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap text-xs">
                      <span
                        className={`px-2 py-0.5 rounded-full font-bold ${
                          item.category === "Panduan"
                            ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                            : item.category === "Berita Terkini"
                              ? "bg-amber-50 text-amber-900 border border-amber-200"
                              : "bg-hud-inset text-hud-ink border border-hud-border"
                        }`}
                      >
                        {item.category}
                      </span>
                      <span className="text-hud-muted font-medium tabular-nums">
                        {item.date} · {item.source}
                      </span>
                    </div>

                    <h2 className="font-display text-base font-bold text-hud-navy leading-snug">
                      {item.title}
                    </h2>

                    <p className="text-xs sm:text-sm text-hud-muted leading-relaxed line-clamp-2">
                      {item.summary}
                    </p>
                  </div>

                  <div className="shrink-0">
                    {isSafeHttpsUrl(item.url) ? (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep transition-colors"
                      >
                        <Newspaper className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Buka</span>
                        <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setReadingArticle(item)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep transition-colors cursor-pointer"
                      >
                        <BookOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Baca</span>
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Article Reader Modal */}
      {readingArticle && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="article-modal-title"
          onClick={() => setReadingArticle(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/35 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-gotransit-fade-up w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl p-4 sm:p-6 space-y-4 max-h-[85dvh] overflow-y-auto slim-scroll"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="px-2.5 py-0.5 rounded-full bg-hud-cyan-tint text-hud-cyan-deep text-xs font-bold">
                {readingArticle.category}
              </span>
              <button
                type="button"
                onClick={() => setReadingArticle(null)}
                aria-label="Tutup artikel"
                className="p-1.5 rounded-lg text-hud-muted hover:text-hud-ink hover:bg-hud-inset cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-1.5">
              <h3
                id="article-modal-title"
                className="font-display text-xl font-bold text-hud-navy leading-snug"
              >
                {readingArticle.title}
              </h3>
              <p className="text-xs font-medium text-hud-muted tabular-nums">
                {readingArticle.date} · {readingArticle.source} · {readingArticle.readTime}
              </p>
            </div>

            <div className="space-y-3 text-sm text-hud-ink leading-relaxed">
              {(readingArticle.body ?? [readingArticle.summary]).map((para, idx) => (
                <p key={idx}>{para}</p>
              ))}
            </div>

            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setReadingArticle(null)}
                className="px-3.5 py-2 rounded-xl bg-hud-inset border border-hud-border text-xs font-bold text-hud-ink hover:border-slate-400 cursor-pointer"
              >
                Tutup
              </button>
              <Link
                href="/peta?fromLanding=1"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-hud-cyan hover:bg-hud-cyan-deep text-white text-xs font-bold transition-colors"
              >
                <span>Coba di Peta GoTransit</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
