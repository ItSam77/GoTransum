use crate::ai::ReportClassification;
use crate::graph::TransitIndex;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

pub const CONSENSUS_MIN_REPORTS: usize = 3;
pub const REPORT_TTL_SECS: u64 = 90 * 60;
const MAX_STORED_REPORTS: usize = 500;

#[derive(Debug, Clone)]
struct StoredReport {
    line_id: String,
    issue_type: String,
    direction_hint: Option<String>,
    summary_id: String,
    reporter_hash: u64,
    created_at_epoch: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ActiveCommunityAlert {
    pub line_id: String,
    pub line_name: String,
    pub mode: String,
    pub issue_type: String,
    pub issue_label: String,
    pub direction_hint: Option<String>,
    pub summary_id: String,
    pub report_count: usize,
    pub updated_at_epoch: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct SubmitReportOutcome {
    pub accepted: bool,
    pub status: String, // "active" | "pending_consensus" | "needs_corridor" | "rejected_spam"
    pub message: String,
    pub classification: ReportClassification,
    pub consensus_count: usize,
    pub consensus_required: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct ActiveReportsResponse {
    pub alerts: Vec<ActiveCommunityAlert>,
    pub pending_clusters: usize,
    pub consensus_required: usize,
    pub window_minutes: u64,
}

pub struct ReportService {
    reports: Mutex<Vec<StoredReport>>,
}

impl Default for ReportService {
    fn default() -> Self {
        Self::new()
    }
}

impl ReportService {
    pub fn new() -> Self {
        Self {
            reports: Mutex::new(Vec::new()),
        }
    }

    pub fn record_classified_report(
        &self,
        classification: ReportClassification,
        reporter_key: &str,
    ) -> SubmitReportOutcome {
        if classification.is_spam {
            return SubmitReportOutcome {
                accepted: false,
                status: "rejected_spam".to_string(),
                message: "Laporan ditolak karena tidak relevan dengan kondisi transportasi umum Jabodetabek.".to_string(),
                classification,
                consensus_count: 0,
                consensus_required: CONSENSUS_MIN_REPORTS,
            };
        }

        if classification.line_ids.is_empty() {
            return SubmitReportOutcome {
                accepted: false,
                status: "needs_corridor".to_string(),
                message: "Sebutkan koridor atau moda yang terdampak (mis. TJ 1, KRL Bogor, MRT, atau pilih dari daftar koridor).".to_string(),
                classification,
                consensus_count: 0,
                consensus_required: CONSENSUS_MIN_REPORTS,
            };
        }

        let now = now_epoch_secs();
        let reporter_hash = fnv1a_hash(reporter_key);

        let mut guard = self.reports.lock().unwrap_or_else(|e| e.into_inner());
        prune_expired(&mut guard, now);

        let mut max_cluster_count = 0usize;
        for lid in &classification.line_ids {
            let already_reported = guard.iter().any(|r| {
                r.line_id == *lid
                    && r.issue_type == classification.issue_type
                    && r.reporter_hash == reporter_hash
            });
            if !already_reported {
                guard.push(StoredReport {
                    line_id: lid.clone(),
                    issue_type: classification.issue_type.clone(),
                    direction_hint: classification.direction_hint.clone(),
                    summary_id: classification.summary_id.clone(),
                    reporter_hash,
                    created_at_epoch: now,
                });
            }

            let cluster_reporters: HashSet<u64> = guard
                .iter()
                .filter(|r| r.line_id == *lid && r.issue_type == classification.issue_type)
                .map(|r| r.reporter_hash)
                .collect();
            max_cluster_count = max_cluster_count.max(cluster_reporters.len());
        }

        if guard.len() > MAX_STORED_REPORTS {
            let drop_n = guard.len() - MAX_STORED_REPORTS;
            guard.drain(0..drop_n);
        }

        let is_active = max_cluster_count >= CONSENSUS_MIN_REPORTS;
        let status = if is_active {
            "active".to_string()
        } else {
            "pending_consensus".to_string()
        };
        let message = if is_active {
            format!(
                "Terima kasih! Laporan sudah terverifikasi konsensus ({max_cluster_count}/{CONSENSUS_MIN_REPORTS} pelapor) dan ditampilkan sebagai info gangguan aktif."
            )
        } else {
            format!(
                "Laporan diterima ({max_cluster_count}/{CONSENSUS_MIN_REPORTS} pelapor). Info akan otomatis aktif jika terkonfirmasi minimal {CONSENSUS_MIN_REPORTS} penumpang berbeda dalam 90 menit."
            )
        };

        SubmitReportOutcome {
            accepted: true,
            status,
            message,
            classification,
            consensus_count: max_cluster_count,
            consensus_required: CONSENSUS_MIN_REPORTS,
        }
    }

    pub fn list_active_alerts(&self, index: &TransitIndex) -> ActiveReportsResponse {
        let now = now_epoch_secs();
        let mut guard = self.reports.lock().unwrap_or_else(|e| e.into_inner());
        prune_expired(&mut guard, now);

        let mut clusters: HashMap<(String, String), Vec<&StoredReport>> = HashMap::new();
        for r in guard.iter() {
            clusters
                .entry((r.line_id.clone(), r.issue_type.clone()))
                .or_default()
                .push(r);
        }

        let mut alerts = Vec::new();
        let mut pending_clusters = 0usize;

        for ((line_id, issue_type), items) in clusters {
            let unique_reporters: HashSet<u64> = items.iter().map(|r| r.reporter_hash).collect();
            let count = unique_reporters.len();
            if count < CONSENSUS_MIN_REPORTS {
                pending_clusters += 1;
                continue;
            }
            let latest = items
                .iter()
                .max_by_key(|r| r.created_at_epoch)
                .copied()
                .unwrap();
            let (line_name, mode) = index
                .get_line(&line_id)
                .map(|l| (l.name.clone(), l.mode.clone()))
                .unwrap_or_else(|| (line_id.clone(), "tj".to_string()));
            alerts.push(ActiveCommunityAlert {
                line_id,
                line_name,
                mode,
                issue_label: issue_type_label(&issue_type).to_string(),
                issue_type,
                direction_hint: latest.direction_hint.clone(),
                summary_id: latest.summary_id.clone(),
                report_count: count,
                updated_at_epoch: latest.created_at_epoch,
            });
        }

        alerts.sort_by(|a, b| {
            b.report_count
                .cmp(&a.report_count)
                .then_with(|| b.updated_at_epoch.cmp(&a.updated_at_epoch))
        });

        ActiveReportsResponse {
            alerts,
            pending_clusters,
            consensus_required: CONSENSUS_MIN_REPORTS,
            window_minutes: REPORT_TTL_SECS / 60,
        }
    }
}

fn issue_type_label(issue_type: &str) -> &'static str {
    match issue_type {
        "macet" => "Tersendat / Macet",
        "gangguan_sinyal" => "Gangguan Sinyal / Operasional",
        "pengalihan" => "Pengalihan Rute",
        "padat" => "Antrean / Penumpang Padat",
        "tutup_sementara" => "Halte / Layanan Tutup Sementara",
        _ => "Info Lapangan",
    }
}

fn prune_expired(reports: &mut Vec<StoredReport>, now: u64) {
    reports.retain(|r| now.saturating_sub(r.created_at_epoch) <= REPORT_TTL_SECS);
}

fn now_epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn fnv1a_hash(input: &str) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in b"gotransit-report-salt-v1".iter().chain(input.as_bytes()) {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_class(line_id: &str) -> ReportClassification {
        ReportClassification {
            is_spam: false,
            line_ids: vec![line_id.to_string()],
            direction_hint: Some("Arah Kota".to_string()),
            issue_type: "macet".to_string(),
            summary_id: "Koridor 1 tersendat di sekitar Harmoni".to_string(),
            confidence: "rule".to_string(),
        }
    }

    #[test]
    fn consensus_requires_three_unique_reporters() {
        let svc = ReportService::new();
        let r1 = svc.record_classified_report(sample_class("TJ_1"), "10.0.0.1");
        assert!(r1.accepted);
        assert_eq!(r1.status, "pending_consensus");
        assert_eq!(r1.consensus_count, 1);

        let r1_dup = svc.record_classified_report(sample_class("TJ_1"), "10.0.0.1");
        assert_eq!(r1_dup.consensus_count, 1);

        let r2 = svc.record_classified_report(sample_class("TJ_1"), "10.0.0.2");
        assert_eq!(r2.status, "pending_consensus");
        assert_eq!(r2.consensus_count, 2);

        let r3 = svc.record_classified_report(sample_class("TJ_1"), "10.0.0.3");
        assert_eq!(r3.status, "active");
        assert_eq!(r3.consensus_count, 3);
    }
}
