use crate::ai::ReportClassification;
use crate::graph::TransitIndex;
use ring::hmac;
use ring::rand::{SecureRandom, SystemRandom};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

pub const CONSENSUS_MIN_REPORTS: usize = 3;
pub const REPORT_TTL_SECS: u64 = 90 * 60;
const MAX_STORED_REPORTS: usize = 500;
const MAX_ADMIN_ALERTS: usize = 50;

#[derive(Debug, Clone)]
struct StoredReport {
    line_id: String,
    issue_type: String,
    direction_hint: Option<String>,
    summary_id: String,
    reporter_hash: [u8; 32],
    created_at_epoch: u64,
}

#[derive(Debug, Clone)]
struct VerifiedAdminAlert {
    line_id: String,
    issue_type: String,
    direction_hint: Option<String>,
    summary_id: String,
    created_at_epoch: u64,
    expires_at_epoch: u64,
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
    pub source: String,
    pub expires_at_epoch: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SubmitReportOutcome {
    pub accepted: bool,
    pub status: String,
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
    admin_alerts: Mutex<Vec<VerifiedAdminAlert>>,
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
            admin_alerts: Mutex::new(Vec::new()),
        }
    }

    pub fn publish_verified_admin_alert(
        &self,
        classification: ReportClassification,
        ttl_secs: u64,
    ) -> Vec<String> {
        if classification.line_ids.is_empty() {
            return Vec::new();
        }
        let now = now_epoch_secs();
        let expires_at_epoch = now.saturating_add(ttl_secs);
        let mut guard = self.admin_alerts.lock().unwrap_or_else(|e| e.into_inner());
        prune_expired_admin(&mut guard, now);

        let mut published = Vec::new();
        for lid in classification.line_ids {
            guard.retain(|a| !(a.line_id == lid && a.issue_type == classification.issue_type));
            guard.push(VerifiedAdminAlert {
                line_id: lid.clone(),
                issue_type: classification.issue_type.clone(),
                direction_hint: classification.direction_hint.clone(),
                summary_id: classification.summary_id.clone(),
                created_at_epoch: now,
                expires_at_epoch,
            });
            published.push(lid);
        }

        if guard.len() > MAX_ADMIN_ALERTS {
            let drop_n = guard.len() - MAX_ADMIN_ALERTS;
            guard.drain(0..drop_n);
        }
        published
    }

    pub fn clear_verified_alerts(&self, target_line_id: Option<&str>) -> usize {
        let now = now_epoch_secs();
        let mut guard = self.admin_alerts.lock().unwrap_or_else(|e| e.into_inner());
        prune_expired_admin(&mut guard, now);
        let before = guard.len();
        match target_line_id {
            None => guard.clear(),
            Some(lid) => guard.retain(|a| !a.line_id.eq_ignore_ascii_case(lid)),
        }
        before.saturating_sub(guard.len())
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
        let reporter_hash = compute_reporter_hash(reporter_hmac_key(), reporter_key);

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

            let cluster_reporters: HashSet<[u8; 32]> = guard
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
        let mut alerts = Vec::new();
        let mut admin_keys: HashSet<(String, String)> = HashSet::new();

        {
            let mut admin_guard = self.admin_alerts.lock().unwrap_or_else(|e| e.into_inner());
            prune_expired_admin(&mut admin_guard, now);
            for a in admin_guard.iter() {
                admin_keys.insert((a.line_id.clone(), a.issue_type.clone()));
                let (line_name, mode) = index
                    .get_line(&a.line_id)
                    .map(|l| (l.name.clone(), l.mode.clone()))
                    .unwrap_or_else(|| (a.line_id.clone(), "tj".to_string()));
                alerts.push(ActiveCommunityAlert {
                    line_id: a.line_id.clone(),
                    line_name,
                    mode,
                    issue_label: issue_type_label(&a.issue_type).to_string(),
                    issue_type: a.issue_type.clone(),
                    direction_hint: a.direction_hint.clone(),
                    summary_id: a.summary_id.clone(),
                    report_count: 1,
                    updated_at_epoch: a.created_at_epoch,
                    source: "verified_admin".to_string(),
                    expires_at_epoch: Some(a.expires_at_epoch),
                });
            }
        }

        let mut guard = self.reports.lock().unwrap_or_else(|e| e.into_inner());
        prune_expired(&mut guard, now);

        let mut clusters: HashMap<(String, String), Vec<&StoredReport>> = HashMap::new();
        for r in guard.iter() {
            clusters
                .entry((r.line_id.clone(), r.issue_type.clone()))
                .or_default()
                .push(r);
        }

        let mut pending_clusters = 0usize;

        for ((line_id, issue_type), items) in clusters {
            if admin_keys.contains(&(line_id.clone(), issue_type.clone())) {
                continue;
            }
            let unique_reporters: HashSet<[u8; 32]> = items.iter().map(|r| r.reporter_hash).collect();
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
                source: "community".to_string(),
                expires_at_epoch: Some(latest.created_at_epoch.saturating_add(REPORT_TTL_SECS)),
            });
        }

        alerts.sort_by(|a, b| {
            let a_admin = a.source == "verified_admin";
            let b_admin = b.source == "verified_admin";
            b_admin
                .cmp(&a_admin)
                .then_with(|| b.report_count.cmp(&a.report_count))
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

fn prune_expired_admin(alerts: &mut Vec<VerifiedAdminAlert>, now: u64) {
    alerts.retain(|a| now < a.expires_at_epoch);
}

fn now_epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn reporter_hmac_key() -> &'static hmac::Key {
    static KEY: OnceLock<hmac::Key> = OnceLock::new();
    KEY.get_or_init(|| {
        if let Ok(secret) = std::env::var("REPORT_HASH_SECRET") {
            let trimmed = secret.trim();
            if !trimmed.is_empty() {
                return hmac::Key::new(hmac::HMAC_SHA256, trimmed.as_bytes());
            }
        }
        let rng = SystemRandom::new();
        hmac::Key::generate(hmac::HMAC_SHA256, &rng).unwrap_or_else(|_| {
            let mut buf = [0u8; 32];
            let _ = rng.fill(&mut buf);
            hmac::Key::new(hmac::HMAC_SHA256, &buf)
        })
    })
}

fn compute_reporter_hash(key: &hmac::Key, input: &str) -> [u8; 32] {
    let tag = hmac::sign(key, input.as_bytes());
    let mut out = [0u8; 32];
    out.copy_from_slice(tag.as_ref());
    out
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

    #[test]
    fn reporter_hash_uses_keyed_hmac_and_differs_across_keys() {
        let key_a = hmac::Key::new(hmac::HMAC_SHA256, b"secret-key-alpha-0123456789");
        let key_b = hmac::Key::new(hmac::HMAC_SHA256, b"secret-key-beta-9876543210");

        let h1 = compute_reporter_hash(&key_a, "10.0.0.1");
        let h1_repeat = compute_reporter_hash(&key_a, "10.0.0.1");
        let h2 = compute_reporter_hash(&key_a, "10.0.0.2");
        let h1_other_key = compute_reporter_hash(&key_b, "10.0.0.1");

        assert_eq!(h1, h1_repeat);
        assert_ne!(h1, h2);
        assert_ne!(h1, h1_other_key);
    }

    #[test]
    fn verified_admin_alert_is_immediately_active_and_clearable() {
        let svc = ReportService::new();
        let published = svc.publish_verified_admin_alert(sample_class("TJ_1"), 7200);
        assert_eq!(published, vec!["TJ_1".to_string()]);

        let published_dup = svc.publish_verified_admin_alert(sample_class("TJ_1"), 3600);
        assert_eq!(published_dup, vec!["TJ_1".to_string()]);
        {
            let guard = svc.admin_alerts.lock().unwrap();
            assert_eq!(guard.len(), 1);
        }

        assert_eq!(svc.clear_verified_alerts(Some("MRT_NS")), 0);
        assert_eq!(svc.clear_verified_alerts(Some("tj_1")), 1);
        assert_eq!(svc.clear_verified_alerts(None), 0);
    }
}
