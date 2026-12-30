"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, MessageSquareWarning, Send } from "lucide-react";
import { fetchActiveCommunityAlerts, submitCommunityReport } from "@/lib/api";
import type { ActiveCommunityAlert, SubmitReportResponse } from "@/lib/types";

const CORRIDOR_OPTIONS = [
  { id: "", label: "Deteksi otomatis dari teks" },
  { id: "TJ_1", label: "TransJakarta Koridor 1 (Blok M – Kota)" },
  { id: "TJ_6", label: "TransJakarta Koridor 6 (Ragunan – Galunggung)" },
  { id: "TJ_9", label: "TransJakarta Koridor 9 (Pinang Ranti – Pluit)" },
  { id: "TJ_S21", label: "TransJakarta S21 (Ciputat – CSW)" },
  { id: "TJ_S22", label: "TransJakarta S22 (Ciputat – Kp. Rambutan)" },
  { id: "KRL_B", label: "KRL Lin Bogor" },
  { id: "KRL_C", label: "KRL Lin Cikarang / Bekasi" },
  { id: "KRL_R", label: "KRL Lin Rangkasbitung / Serpong" },
  { id: "KRL_T", label: "KRL Lin Tangerang" },
  { id: "MRT_NS", label: "MRT Jakarta (Lebak Bulus – Bundaran HI)" },
  { id: "LRTJB_CB", label: "LRT Jabodebek Lin Cibubur" },
  { id: "LRTJB_BK", label: "LRT Jabodebek Lin Bekasi" },
  { id: "LRTJ_S", label: "LRT Jakarta (Pegangsaan Dua – Velodrome)" },
];

export function CommunityReportCard() {
  const [alerts, setAlerts] = useState<ActiveCommunityAlert[]>([]);
  const [pendingClusters, setPendingClusters] = useState(0);
  const [consensusRequired, setConsensusRequired] = useState(3);
  const [lineHint, setLineHint] = useState("");
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<SubmitReportResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAlerts = () => {
    fetchActiveCommunityAlerts()
      .then((res) => {
        setAlerts(res.alerts);
        setPendingClusters(res.pending_clusters);
        setConsensusRequired(res.consensus_required);
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadAlerts();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = text.trim();
    if (clean.length < 6) {
      setError("Tuliskan laporan singkat minimal 6 karakter.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await submitCommunityReport({
        text: clean,
        line_id_hint: lineHint || null,
      });
      setFeedback(res);
      if (res.accepted) {
        setText("");
        loadAlerts();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengirim laporan.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="max-w-6xl mx-auto px-4 sm:px-6 pb-8 sm:pb-12">
      <div className="rounded-2xl bg-white border border-hud-border shadow-sm p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-3">
          <div className="space-y-1">
            <h2 className="font-display text-lg sm:text-xl font-bold text-hud-navy flex items-center gap-2">
              <MessageSquareWarning className="w-5 h-5 text-amber-600 shrink-0" aria-hidden="true" />
              <span>Laporan Lapangan Penumpang</span>
            </h2>
            <p className="text-xs sm:text-sm text-hud-muted leading-relaxed">
              Alternatif aman tanpa scraping media sosial — gabungan info{" "}
              <strong>terverifikasi admin</strong> dan laporan warga yang tampil aktif setelah
              dikonfirmasi minimal <strong>{consensusRequired} pelapor berbeda</strong> dalam 90
              menit.
            </p>
          </div>

          {alerts.length > 0 ? (
            <ul className="space-y-2">
              {alerts.map((al) => {
                const isAdmin = al.source === "verified_admin";
                return (
                  <li
                    key={`${al.source || "community"}-${al.line_id}-${al.issue_type}`}
                    className={`rounded-xl border px-3 py-2.5 text-xs space-y-1 ${
                      isAdmin
                        ? "bg-rose-50 border-rose-200"
                        : "bg-amber-50 border-amber-200"
                    }`}
                  >
                    <div
                      className={`flex items-center justify-between gap-2 font-bold ${
                        isAdmin ? "text-rose-950" : "text-amber-950"
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <AlertTriangle
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isAdmin ? "text-rose-700" : "text-amber-700"
                          }`}
                          aria-hidden="true"
                        />
                        {al.line_name}
                      </span>
                      <span className="tabular-nums shrink-0">
                        {isAdmin ? "Terverifikasi Admin" : `${al.report_count} laporan`}
                      </span>
                    </div>
                    <p className={isAdmin ? "text-rose-900" : "text-amber-900"}>
                      <strong>{al.issue_label}:</strong> {al.summary_id}
                    </p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="rounded-xl bg-hud-inset border border-hud-border px-3.5 py-3 text-xs text-hud-muted flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Belum ada gangguan aktif terverifikasi konsensus saat ini.
                {pendingClusters > 0
                  ? ` (${pendingClusters} laporan menunggu konfirmasi penumpang lain.)`
                  : ""}
              </span>
            </div>
          )}
        </div>

        <form onSubmit={handleSubmit} className="lg:col-span-7 space-y-3">
          <div className="space-y-1">
            <label htmlFor="report-corridor" className="block text-xs font-bold text-hud-navy">
              Koridor / Moda (opsional)
            </label>
            <select
              id="report-corridor"
              value={lineHint}
              onChange={(e) => setLineHint(e.target.value)}
              className="w-full rounded-xl border border-hud-border bg-white px-3 py-2 text-sm text-hud-ink focus:outline-none focus:border-hud-cyan focus:ring-2 focus:ring-hud-cyan/20"
            >
              {CORRIDOR_OPTIONS.map((opt) => (
                <option key={opt.id || "auto"} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="report-text" className="block text-xs font-bold text-hud-navy">
              Kondisi di lokasi
            </label>
            <textarea
              id="report-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={300}
              rows={3}
              placeholder="Contoh: Koridor 1 arah Kota tersendat di sekitar Harmoni karena antrean bus."
              className="w-full rounded-xl border border-hud-border bg-white px-3 py-2 text-sm text-hud-ink placeholder:text-slate-400 focus:outline-none focus:border-hud-cyan focus:ring-2 focus:ring-hud-cyan/20 resize-none"
            />
            <div className="flex items-center justify-between text-xs text-hud-muted">
              <span>Jangan sertakan data pribadi.</span>
              <span className="tabular-nums">{text.length}/300</span>
            </div>
          </div>

          {error && (
            <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800">
              {error}
            </div>
          )}

          {feedback && (
            <div
              role="status"
              className={`rounded-xl px-3 py-2.5 text-xs border ${
                feedback.accepted
                  ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                  : "bg-amber-50 border-amber-200 text-amber-950"
              }`}
            >
              <strong className="block mb-0.5">
                {feedback.status === "active"
                  ? "Info gangguan aktif"
                  : feedback.status === "pending_consensus"
                  ? `Menunggu konsensus (${feedback.consensus_count}/${feedback.consensus_required})`
                  : "Perlu dilengkapi"}
              </strong>
              <span>{feedback.message}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-hud-navy hover:bg-slate-800 disabled:opacity-60 text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{submitting ? "Memeriksa..." : "Kirim Laporan Lapangan"}</span>
          </button>
        </form>
      </div>
    </section>
  );
}
