use crate::ai::{normalize_valid_line_id, read_env_or_dotenv, MAX_REPORT_TEXT_CHARS};
use crate::api::AppState;
use regex::Regex;
use serde::Deserialize;
use serde_json::json;
use std::collections::HashSet;
use std::sync::{Arc, LazyLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const DEFAULT_TTL_MINUTES: u64 = 120;
const MIN_TTL_MINUTES: u64 = 15;
const MAX_TTL_MINUTES: u64 = 720;
const MAX_MESSAGE_AGE_SECS: i64 = 300;
const POLL_TIMEOUT_SECS: u64 = 25;

static RE_TTL_DURATION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(\d+(?:[.,]\d+)?)\s*(jam|hr|hrs|h|menit|mnt|min|m)\b").unwrap()
});
static RE_CODE_TOKEN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\b([a-z0-9]{1,4}(?:[._][a-z0-9]{1,4})?)\b").unwrap());
static RE_URL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\bhttps?://\S+").unwrap());
static RE_WS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());

#[derive(Debug, Deserialize)]
struct TgUpdatesResponse {
    ok: bool,
    #[serde(default)]
    result: Vec<TgUpdate>,
}

#[derive(Debug, Deserialize)]
struct TgUpdate {
    update_id: i64,
    message: Option<TgMessage>,
}

#[derive(Debug, Deserialize)]
struct TgMessage {
    chat: TgChat,
    from: Option<TgUser>,
    #[serde(default)]
    date: i64,
    text: Option<String>,
}

#[derive(Debug, Deserialize)]
struct TgChat {
    id: i64,
}

#[derive(Debug, Deserialize)]
struct TgUser {
    id: i64,
}

pub fn parse_admin_ids(raw: Option<&str>) -> HashSet<i64> {
    let mut out = HashSet::new();
    let Some(s) = raw else {
        return out;
    };
    for part in s.split(',') {
        let trimmed = part.trim();
        if let Ok(id) = trimmed.parse::<i64>() {
            out.insert(id);
        }
    }
    out
}

pub fn parse_ttl_minutes(input: &str) -> (u64, String) {
    let mut minutes = DEFAULT_TTL_MINUTES;
    let mut found_span: Option<(usize, usize)> = None;

    if let Some(cap) = RE_TTL_DURATION.captures(input) {
        if let (Some(full), Some(num_m), Some(unit_m)) = (cap.get(0), cap.get(1), cap.get(2)) {
            let num_str = num_m.as_str().replace(',', ".");
            if let Ok(val) = num_str.parse::<f64>() {
                if val.is_finite() && val > 0.0 {
                    let unit = unit_m.as_str().to_ascii_lowercase();
                    let raw_min = if matches!(unit.as_str(), "jam" | "hr" | "hrs" | "h") {
                        (val * 60.0).round() as u64
                    } else {
                        val.round() as u64
                    };
                    minutes = raw_min.clamp(MIN_TTL_MINUTES, MAX_TTL_MINUTES);
                    found_span = Some((full.start(), full.end()));
                }
            }
        }
    }

    let cleaned = if let Some((start, end)) = found_span {
        let mut s = String::with_capacity(input.len());
        s.push_str(&input[..start]);
        s.push(' ');
        s.push_str(&input[end..]);
        collapse_punctuation_spaces(&s)
    } else {
        collapse_punctuation_spaces(input)
    };

    (minutes, cleaned)
}

fn collapse_punctuation_spaces(input: &str) -> String {
    let squashed = RE_WS.replace_all(input, " ");
    squashed
        .trim()
        .trim_matches(|c: char| matches!(c, ',' | ';' | '-' | '·'))
        .trim()
        .to_string()
}

fn sanitize_text(raw: &str) -> String {
    let no_ctrl: String = raw
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    RE_WS
        .replace_all(no_ctrl.trim(), " ")
        .chars()
        .take(MAX_REPORT_TEXT_CHARS)
        .collect()
}

pub fn extract_standalone_line_ids(text: &str, valid_line_ids: &HashSet<String>) -> Vec<String> {
    let mut found = Vec::new();
    for cap in RE_CODE_TOKEN.captures_iter(text) {
        let Some(tok_m) = cap.get(1) else {
            continue;
        };
        let raw_tok = tok_m.as_str();
        let lower = raw_tok.to_ascii_lowercase();

        // Ignore pure numbers (e.g. "2", "30") and duration suffixes (e.g. "2h", "30m")
        if raw_tok.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        if is_duration_token(&lower) {
            continue;
        }
        if let Some(lid) = normalize_valid_line_id(raw_tok, valid_line_ids) {
            found.push(lid);
        }
    }
    found.sort();
    found.dedup();
    found
}

fn is_duration_token(lower: &str) -> bool {
    if let Some(num) = lower.strip_suffix('h').or_else(|| lower.strip_suffix('m')) {
        return !num.is_empty() && num.chars().all(|c| c.is_ascii_digit());
    }
    false
}

fn resolve_clear_target(arg: &str, valid_line_ids: &HashSet<String>) -> Option<String> {
    let trimmed = arg.trim();
    let lower = trimmed.to_ascii_lowercase();
    if lower == "mrt" && valid_line_ids.contains("MRT_NS") {
        return Some("MRT_NS".to_string());
    }
    if (lower == "krl bogor" || lower == "lin bogor") && valid_line_ids.contains("KRL_B") {
        return Some("KRL_B".to_string());
    }
    if (lower == "krl cikarang" || lower == "lin cikarang" || lower == "lin bekasi")
        && valid_line_ids.contains("KRL_C")
    {
        return Some("KRL_C".to_string());
    }
    if (lower == "krl rangkas" || lower == "lin rangkas" || lower == "serpong")
        && valid_line_ids.contains("KRL_R")
    {
        return Some("KRL_R".to_string());
    }
    if (lower == "krl tangerang" || lower == "lin tangerang") && valid_line_ids.contains("KRL_T") {
        return Some("KRL_T".to_string());
    }
    if lower == "lrt cibubur" && valid_line_ids.contains("LRTJB_CB") {
        return Some("LRTJB_CB".to_string());
    }
    if lower == "lrt bekasi" && valid_line_ids.contains("LRTJB_BK") {
        return Some("LRTJB_BK".to_string());
    }
    if lower == "lrt jakarta" && valid_line_ids.contains("LRTJ_S") {
        return Some("LRTJ_S".to_string());
    }
    let normalized = lower
        .strip_prefix("tj ")
        .or_else(|| lower.strip_prefix("koridor "))
        .or_else(|| lower.strip_prefix("kor "))
        .unwrap_or(&lower)
        .replace(' ', "");
    let normalized = if normalized.starts_with("jak") && !normalized.starts_with("jak.") {
        format!("jak.{}", &normalized[3..])
    } else {
        normalized
    };
    normalize_valid_line_id(&normalized, valid_line_ids)
}

fn parse_command_and_arg(text: &str) -> (Option<String>, String) {
    let trimmed = text.trim();
    if !trimmed.starts_with('/') {
        return (None, trimmed.to_string());
    }
    let (head, rest) = match trimmed.split_once(char::is_whitespace) {
        Some((h, r)) => (h, r.trim()),
        None => (trimmed, ""),
    };
    let cmd = head
        .split('@')
        .next()
        .unwrap_or(head)
        .to_ascii_lowercase();
    (Some(cmd), rest.to_string())
}

fn help_message() -> String {
    [
        "Bot Admin GoTransum (semi-otomatis, patuh ToS)",
        "",
        "Perintah:",
        "• Kirim teks langsung atau /lapor <teks> — terbitkan info gangguan terverifikasi",
        "  Contoh: TJ 1 dialihkan via Tomang karena genangan Harmoni, 2 jam",
        "  Durasi opsional: 30m, 90 menit, 2h, 2 jam (default 120 mnt, maks 720 mnt)",
        "• /aktif — lihat semua gangguan aktif saat ini",
        "• /hapus <kode|all> — hapus alert admin (contoh: /hapus TJ_1 atau /hapus all)",
        "• /myid — lihat User ID & Chat ID untuk konfigurasi admin",
        "• /help — tampilkan bantuan ini",
    ]
    .join("\n")
}

fn now_epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub async fn handle_telegram_message(
    state: &Arc<AppState>,
    admin_ids: &HashSet<i64>,
    sender_user_id: i64,
    chat_id: i64,
    raw_text: &str,
) -> Option<String> {
    let clean = sanitize_text(raw_text);
    if clean.is_empty() {
        return None;
    }

    let (cmd_opt, arg) = parse_command_and_arg(&clean);
    if let Some(cmd) = cmd_opt.as_deref() {
        match cmd {
            "/start" | "/help" => return Some(help_message()),
            "/myid" => {
                return Some(format!(
                    "User ID: {sender_user_id}\nChat ID: {chat_id}\n\nTambahkan angka ini ke TELEGRAM_ADMIN_CHAT_IDS di environment VPS (pisahkan koma jika lebih dari satu)."
                ));
            }
            _ => {}
        }
    }

    // Fail-closed authorization: empty admin_ids rejects everyone.
    let is_admin = admin_ids.contains(&sender_user_id) || admin_ids.contains(&chat_id);
    if !is_admin {
        return Some(
            "Akses ditolak. Bot ini khusus admin GoTransum. Gunakan /myid untuk melihat ID Anda."
                .to_string(),
        );
    }

    if let Some(cmd) = cmd_opt.as_deref() {
        match cmd {
            "/aktif" | "/list" => {
                let res = state.reports.list_active_alerts(&state.index);
                if res.alerts.is_empty() {
                    return Some("Tidak ada info gangguan aktif saat ini.".to_string());
                }
                let now = now_epoch_secs();
                let mut lines = vec![format!("Gangguan aktif ({}):", res.alerts.len())];
                for al in res.alerts.iter().take(20) {
                    let src = if al.source == "verified_admin" {
                        "[Admin]"
                    } else {
                        "[Warga]"
                    };
                    let rem_min = al
                        .expires_at_epoch
                        .map(|exp| exp.saturating_sub(now) / 60)
                        .unwrap_or(0);
                    lines.push(format!(
                        "{src} {} ({}) — {}: {} (sisa ~{} mnt)",
                        al.line_id, al.line_name, al.issue_label, al.summary_id, rem_min
                    ));
                }
                return Some(lines.join("\n"));
            }
            "/hapus" | "/clear" => {
                if arg.trim().is_empty() {
                    return Some(
                        "Gunakan: /hapus <kode_koridor|all>\nContoh: /hapus TJ_1 atau /hapus all"
                            .to_string(),
                    );
                }
                let arg_low = arg.trim().to_ascii_lowercase();
                if arg_low == "all" || arg_low == "semua" {
                    let removed = state.reports.clear_verified_alerts(None);
                    return Some(format!(
                        "Berhasil menghapus {removed} info gangguan admin yang aktif."
                    ));
                }
                let valid_line_ids: HashSet<String> =
                    state.index.lines.iter().map(|l| l.id.clone()).collect();
                let Some(lid) = resolve_clear_target(&arg, &valid_line_ids) else {
                    return Some(format!(
                        "Kode koridor '{}' tidak ditemukan. Cek kode lewat /aktif atau contoh: /hapus TJ_1, /hapus S21, /hapus MRT.",
                        arg.trim()
                    ));
                };
                let removed = state.reports.clear_verified_alerts(Some(&lid));
                if removed == 0 {
                    return Some(format!(
                        "Tidak ada info gangguan admin aktif untuk koridor {lid}."
                    ));
                }
                return Some(format!(
                    "Berhasil menghapus {removed} info gangguan admin untuk {lid}."
                ));
            }
            "/lapor" | "/alert" => {
                if arg.trim().len() < 4 {
                    return Some(
                        "Tuliskan info gangguan setelah /lapor.\nContoh: /lapor TJ 1 dialihkan via Tomang karena genangan, 2 jam"
                            .to_string(),
                    );
                }
            }
            other => {
                return Some(format!(
                    "Perintah '{other}' tidak dikenali. Ketik /help untuk daftar perintah."
                ));
            }
        }
    }

    let report_raw = if cmd_opt.is_some() {
        arg.as_str()
    } else {
        clean.as_str()
    };
    let (ttl_minutes, text_without_ttl) = parse_ttl_minutes(report_raw);
    let report_text = if text_without_ttl.chars().count() >= 4 {
        text_without_ttl
    } else {
        report_raw.to_string()
    };

    let valid_line_ids: HashSet<String> =
        state.index.lines.iter().map(|l| l.id.clone()).collect();
    let (mut classification, _used_ai) = state
        .ai
        .classify_disruption_report(&report_text, None, &valid_line_ids)
        .await;

    if classification.line_ids.is_empty() {
        let extra = extract_standalone_line_ids(&report_text, &valid_line_ids);
        classification.line_ids = extra;
    }

    if classification.line_ids.is_empty() {
        return Some(
            "Koridor tidak terdeteksi. Sebutkan kode/nama koridor yang valid, contoh:\n• TJ 1 dialihkan via Tomang, 2 jam\n• S21 padat di Lebak Bulus, 60m\n• KRL Bogor gangguan sinyal di Manggarai\n• MRT antrean padat di Blok M\n• JAK 32 terhambat banjir"
                .to_string(),
        );
    }

    classification.is_spam = false;
    let stripped_summary = RE_URL.replace_all(&classification.summary_id, "").to_string();
    let clean_summary = collapse_punctuation_spaces(&stripped_summary);
    let final_summary = if clean_summary.is_empty() {
        collapse_punctuation_spaces(&RE_URL.replace_all(&report_text, ""))
    } else {
        clean_summary
    };
    classification.summary_id = final_summary.chars().take(140).collect();

    let issue_type = classification.issue_type.clone();
    let summary_id = classification.summary_id.clone();
    let published = state
        .reports
        .publish_verified_admin_alert(classification, ttl_minutes * 60);

    let names: Vec<String> = published
        .iter()
        .map(|lid| {
            state
                .index
                .get_line(lid)
                .map(|l| format!("{lid} ({})", l.name))
                .unwrap_or_else(|| lid.clone())
        })
        .collect();
    let clear_hints = published
        .iter()
        .map(|lid| format!("/hapus {lid}"))
        .collect::<Vec<_>>()
        .join(", ");

    Some(format!(
        "Alert terverifikasi aktif!\nKoridor: {}\nJenis: {}\nRingkasan: {}\nMasa aktif: {} menit\n\nHapus lebih cepat: {}",
        names.join(", "),
        issue_type,
        summary_id,
        ttl_minutes,
        clear_hints
    ))
}

async fn send_telegram_reply(client: &reqwest::Client, token: &str, chat_id: i64, text: &str) {
    let url = format!("https://api.telegram.org/bot{token}/sendMessage");
    let body = json!({
        "chat_id": chat_id,
        "text": text,
        "disable_web_page_preview": true
    });
    match client.post(&url).json(&body).send().await {
        Ok(resp) if !resp.status().is_success() => {
            tracing::warn!("Telegram sendMessage gagal: HTTP {}", resp.status());
        }
        Err(_) => {
            // Never log reqwest error directly since Display/Debug can contain the token URL.
            tracing::warn!("Telegram sendMessage gagal: kesalahan jaringan/timeout");
        }
        _ => {}
    }
}

pub fn spawn_telegram_bot(state: Arc<AppState>) {
    let Some(token) = read_env_or_dotenv("TELEGRAM_BOT_TOKEN") else {
        tracing::info!("Telegram bot nonaktif (TELEGRAM_BOT_TOKEN kosong).");
        return;
    };

    let admin_ids = parse_admin_ids(read_env_or_dotenv("TELEGRAM_ADMIN_CHAT_IDS").as_deref());
    if admin_ids.is_empty() {
        tracing::warn!(
            "Telegram bot aktif dalam mode terkunci (TELEGRAM_ADMIN_CHAT_IDS kosong; kirim /myid ke bot untuk mendapatkan ID Anda)."
        );
    } else {
        tracing::info!(
            "Telegram bot long-polling aktif ({} admin ID terdaftar).",
            admin_ids.len()
        );
    }

    tokio::spawn(async move {
        let client = reqwest::Client::builder()
            .user_agent("GoTransum-TelegramBot/1.0")
            .timeout(Duration::from_secs(35))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        let updates_url = format!("https://api.telegram.org/bot{token}/getUpdates");
        let backoff_secs = [2u64, 5, 15, 30];
        let mut backoff_idx = 0usize;
        let mut offset: i64 = 0;

        loop {
            let payload = json!({
                "offset": offset,
                "timeout": POLL_TIMEOUT_SECS,
                "allowed_updates": ["message"]
            });

            let resp = match client.post(&updates_url).json(&payload).send().await {
                Ok(r) => r,
                Err(_) => {
                    let wait = backoff_secs[backoff_idx];
                    backoff_idx = (backoff_idx + 1).min(backoff_secs.len() - 1);
                    tracing::warn!("Telegram getUpdates error jaringan; retry dalam {wait}s.");
                    tokio::time::sleep(Duration::from_secs(wait)).await;
                    continue;
                }
            };

            let status = resp.status();
            if status == reqwest::StatusCode::CONFLICT {
                tracing::warn!(
                    "Telegram getUpdates HTTP 409 Conflict (ada instance bot lain memakai token sama); tunggu 15s."
                );
                tokio::time::sleep(Duration::from_secs(15)).await;
                continue;
            }
            if !status.is_success() {
                let wait = backoff_secs[backoff_idx];
                backoff_idx = (backoff_idx + 1).min(backoff_secs.len() - 1);
                tracing::warn!("Telegram getUpdates HTTP {status}; retry dalam {wait}s.");
                tokio::time::sleep(Duration::from_secs(wait)).await;
                continue;
            }

            let parsed: TgUpdatesResponse = match resp.json::<TgUpdatesResponse>().await {
                Ok(p) if p.ok => p,
                _ => {
                    let wait = backoff_secs[backoff_idx];
                    backoff_idx = (backoff_idx + 1).min(backoff_secs.len() - 1);
                    tracing::warn!("Telegram getUpdates respons tidak valid; retry dalam {wait}s.");
                    tokio::time::sleep(Duration::from_secs(wait)).await;
                    continue;
                }
            };

            backoff_idx = 0;
            let now_i64 = now_epoch_secs() as i64;

            for upd in parsed.result {
                offset = offset.max(upd.update_id + 1);
                let Some(msg) = upd.message else {
                    continue;
                };
                if msg.date > 0 && now_i64.saturating_sub(msg.date) > MAX_MESSAGE_AGE_SECS {
                    continue;
                }
                let Some(text) = msg.text.as_deref() else {
                    continue;
                };
                let sender_id = msg.from.as_ref().map(|u| u.id).unwrap_or(msg.chat.id);
                if let Some(reply) =
                    handle_telegram_message(&state, &admin_ids, sender_id, msg.chat.id, text).await
                {
                    send_telegram_reply(&client, &token, msg.chat.id, &reply).await;
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::AiService;
    use crate::geocode::GeocodeService;
    use crate::graph::TransitIndex;
    use crate::reports::ReportService;
    use crate::street::StreetCacheService;
    use std::path::PathBuf;

    fn load_test_state() -> Arc<AppState> {
        let data_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../data/build");
        let index = TransitIndex::load_from_dir(&data_dir).expect("load data/build");
        Arc::new(AppState {
            index,
            street: StreetCacheService::new(),
            geocode: GeocodeService::new(),
            ai: AiService::new_offline(),
            reports: ReportService::new(),
        })
    }

    #[test]
    fn parse_admin_ids_handles_comma_and_whitespace() {
        let ids = parse_admin_ids(Some(" 123456 , invalid, -987654, 42 "));
        assert!(ids.contains(&123456));
        assert!(ids.contains(&-987654));
        assert!(ids.contains(&42));
        assert_eq!(ids.len(), 3);
        assert!(parse_admin_ids(None).is_empty());
    }

    #[test]
    fn parse_ttl_minutes_extracts_durations_and_clamps() {
        let (m1, t1) = parse_ttl_minutes("TJ 1 dialihkan via Tomang, 2 jam");
        assert_eq!(m1, 120);
        assert_eq!(t1, "TJ 1 dialihkan via Tomang");

        let (m2, t2) = parse_ttl_minutes("MRT padat 90 mnt");
        assert_eq!(m2, 90);
        assert_eq!(t2, "MRT padat");

        let (m3, _) = parse_ttl_minutes("S21 gangguan 5m");
        assert_eq!(m3, 15);

        let (m4, _) = parse_ttl_minutes("TJ 9 pengalihan 48 jam");
        assert_eq!(m4, 720);

        let (m5, t5) = parse_ttl_minutes("KRL Bogor tersendat");
        assert_eq!(m5, DEFAULT_TTL_MINUTES);
        assert_eq!(t5, "KRL Bogor tersendat");
    }

    #[test]
    fn extract_standalone_line_ids_detects_bare_corridor_codes() {
        let mut valid = HashSet::new();
        for id in ["TJ_S21", "TJ_9E", "TJ_1Q", "TJ_JAK.32", "TJ_1"] {
            valid.insert(id.to_string());
        }
        assert_eq!(
            extract_standalone_line_ids("S21 padat di Lebak Bulus 2h", &valid),
            vec!["TJ_S21".to_string()]
        );
        assert_eq!(
            extract_standalone_line_ids("9E dan 1Q dialihkan 30m", &valid),
            vec!["TJ_1Q".to_string(), "TJ_9E".to_string()]
        );
        assert!(extract_standalone_line_ids("Antrean panjang di halte 2h", &valid).is_empty());
    }

    #[tokio::test]
    async fn unauthorized_user_cannot_publish_or_clear_alerts() {
        let state = load_test_state();
        let admins = parse_admin_ids(Some("1001"));

        let myid_reply = handle_telegram_message(&state, &admins, 9999, 9999, "/myid")
            .await
            .expect("myid reply");
        assert!(myid_reply.contains("9999"));

        let deny = handle_telegram_message(
            &state,
            &admins,
            9999,
            9999,
            "TJ 1 dialihkan via Tomang 2 jam",
        )
        .await
        .expect("deny reply");
        assert!(deny.contains("Akses ditolak"));
        assert!(state.reports.list_active_alerts(&state.index).alerts.is_empty());

        let empty_admins = HashSet::new();
        let deny_empty = handle_telegram_message(&state, &empty_admins, 1001, 1001, "/aktif")
            .await
            .expect("fail-closed deny");
        assert!(deny_empty.contains("Akses ditolak"));
    }

    #[tokio::test]
    async fn admin_can_publish_list_and_clear_verified_alert() {
        let state = load_test_state();
        let admins = parse_admin_ids(Some("1001"));

        let pub_reply = handle_telegram_message(
            &state,
            &admins,
            1001,
            1001,
            "TJ 1 dialihkan via Tomang karena genangan Harmoni, 2 jam",
        )
        .await
        .expect("publish reply");
        assert!(pub_reply.contains("TJ_1"));
        assert!(pub_reply.contains("120 menit"));

        let active = state.reports.list_active_alerts(&state.index);
        assert_eq!(active.alerts.len(), 1);
        assert_eq!(active.alerts[0].source, "verified_admin");
        assert_eq!(active.alerts[0].line_id, "TJ_1");
        assert!(active.alerts[0].expires_at_epoch.is_some());

        let list_reply = handle_telegram_message(&state, &admins, 1001, 1001, "/aktif")
            .await
            .expect("list reply");
        assert!(list_reply.contains("[Admin]"));
        assert!(list_reply.contains("TJ_1"));

        let clear_reply = handle_telegram_message(&state, &admins, 1001, 1001, "/hapus TJ_1")
            .await
            .expect("clear reply");
        assert!(clear_reply.contains("Berhasil menghapus 1"));
        assert!(state.reports.list_active_alerts(&state.index).alerts.is_empty());
    }
}
