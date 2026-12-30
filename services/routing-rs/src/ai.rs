use moka::future::Cache;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::LazyLock;
use std::time::Duration;

pub const MAX_AI_PROMPT_CHARS: usize = 240;
pub const MAX_REPORT_TEXT_CHARS: usize = 300;

pub(crate) fn read_env_or_dotenv(key: &str) -> Option<String> {
    if let Ok(val) = std::env::var(key) {
        let trimmed = val.trim().to_string();
        if !trimmed.is_empty() {
            return Some(trimmed);
        }
    }
    let mut candidates: Vec<PathBuf> = [".env", "../.env", "../../.env", "../../../.env"]
        .into_iter()
        .map(PathBuf::from)
        .collect();
    if let Ok(exe_path) = std::env::current_exe() {
        let mut dir = exe_path.parent().map(|p| p.to_path_buf());
        for _ in 0..5 {
            if let Some(d) = dir {
                candidates.push(d.join(".env"));
                dir = d.parent().map(|p| p.to_path_buf());
            } else {
                break;
            }
        }
    }
    for path in candidates {
        if !path.is_file() {
            continue;
        }
        let Ok(content) = std::fs::read_to_string(&path) else {
            continue;
        };
        for raw_line in content.lines() {
            let line = raw_line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            if let Some((k, v)) = line.split_once('=') {
                if k.trim() == key {
                    let val = v.trim().trim_matches('"').trim_matches('\'').trim();
                    if !val.is_empty() {
                        return Some(val.to_string());
                    }
                }
            }
        }
        break;
    }
    None
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ParsedTripIntent {
    pub intent_type: String, // "route" | "explore" | "qa"
    #[serde(default)]
    pub origin_query: Option<String>,
    #[serde(default)]
    pub dest_query: Option<String>,
    #[serde(default)]
    pub search_query: Option<String>,
    #[serde(default)]
    pub category: Option<String>, // "all"|"kafe"|"museum"|"taman"|"wisata"|"kuliner"|"mal_belanja"|"budaya"
    #[serde(default)]
    pub budget_idr: Option<u32>,
    #[serde(default)]
    pub depart_time: Option<String>, // "HH:MM"
    #[serde(default)]
    pub day_type: Option<String>, // "weekday"|"saturday"|"sunday"
    #[serde(default)]
    pub prefer_modes: Vec<String>, // "krl","mrt","lrt_jakarta","lrt_jabodebek","tj","mikrotrans"
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SuggestedLink {
    pub label: String,
    pub href: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExplainRouteItem {
    pub signature: String,
    pub total_low: f64,
    pub total_high: f64,
    pub fare_low: u32,
    pub fare_high: u32,
    pub transfers: u32,
    #[serde(default)]
    pub modes: Vec<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExplainRouteRequest {
    pub origin_label: String,
    pub dest_label: String,
    #[serde(default = "default_period")]
    pub period: String,
    #[serde(default = "default_time")]
    pub depart_time: String,
    pub routes: Vec<ExplainRouteItem>,
}

fn default_period() -> String {
    "offpeak".to_string()
}

fn default_time() -> String {
    "10:00".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReportClassification {
    pub is_spam: bool,
    pub line_ids: Vec<String>,
    pub direction_hint: Option<String>,
    pub issue_type: String,
    pub summary_id: String,
    pub confidence: String,
}

#[derive(Clone)]
pub struct AiService {
    client: reqwest::Client,
    api_key: Option<String>,
    model: String,
    plan_cache: Cache<String, (ParsedTripIntent, bool)>,
    rewrite_cache: Cache<String, (Vec<String>, bool)>,
    summary_cache: Cache<String, (String, bool)>,
    qa_cache: Cache<String, (String, Vec<SuggestedLink>, bool)>,
}

impl Default for AiService {
    fn default() -> Self {
        Self::new()
    }
}

impl AiService {
    pub fn new() -> Self {
        let api_key = read_env_or_dotenv("GEMINI_API_KEY");
        let model =
            read_env_or_dotenv("GEMINI_MODEL").unwrap_or_else(|| "gemini-2.5-flash".to_string());
        Self::with_config(api_key, model)
    }

    pub fn new_offline() -> Self {
        Self::with_config(None, "gemini-2.5-flash".to_string())
    }

    fn with_config(api_key: Option<String>, model: String) -> Self {
        let client = reqwest::Client::builder()
            .user_agent("GoTransum-AI/1.0")
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            client,
            api_key,
            model,
            plan_cache: Cache::builder()
                .max_capacity(2_000)
                .time_to_live(Duration::from_secs(30 * 60))
                .build(),
            rewrite_cache: Cache::builder()
                .max_capacity(4_000)
                .time_to_live(Duration::from_secs(6 * 3600))
                .build(),
            summary_cache: Cache::builder()
                .max_capacity(3_000)
                .time_to_live(Duration::from_secs(3600))
                .build(),
            qa_cache: Cache::builder()
                .max_capacity(2_000)
                .time_to_live(Duration::from_secs(3600))
                .build(),
        }
    }

    pub fn is_configured(&self) -> bool {
        self.api_key.is_some()
    }

    async fn call_gemini_json(
        &self,
        system_instruction: &str,
        user_prompt: &str,
        timeout_ms: u64,
        max_output_tokens: u32,
    ) -> Option<String> {
        let api_key = self.api_key.as_deref()?;
        let url = format!(
            "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent",
            self.model
        );
        let body = serde_json::json!({
            "systemInstruction": {
                "parts": [{ "text": system_instruction }]
            },
            "contents": [{
                "role": "user",
                "parts": [{ "text": user_prompt }]
            }],
            "generationConfig": {
                "temperature": 0.1,
                "maxOutputTokens": max_output_tokens,
                "responseMimeType": "application/json",
                "thinkingConfig": { "thinkingBudget": 0 }
            }
        });

        let resp = self
            .client
            .post(url)
            .header("x-goog-api-key", api_key)
            .json(&body)
            .timeout(Duration::from_millis(timeout_ms))
            .send()
            .await
            .ok()?;

        if !resp.status().is_success() {
            tracing::warn!("Gemini API HTTP {}", resp.status());
            return None;
        }
        let parsed: GeminiResponse = resp.json().await.ok()?;
        let text = parsed
            .candidates
            .into_iter()
            .next()?
            .content?
            .parts
            .into_iter()
            .filter_map(|p| p.text)
            .collect::<Vec<_>>()
            .join("");
        let trimmed = strip_json_fences(&text);
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        }
    }

    pub async fn parse_trip_intent(
        &self,
        prompt: &str,
        default_time: &str,
        default_day: &str,
    ) -> (ParsedTripIntent, bool) {
        let clean = prompt.trim();
        let cache_key = format!("{}|{}|{}", clean.to_lowercase(), default_time, default_day);
        if let Some(hit) = self.plan_cache.get(&cache_key).await {
            return hit;
        }

        let fallback = parse_trip_intent_fallback(clean, default_time, default_day);
        let mut out = fallback.clone();
        let mut used_ai = false;

        if self.is_configured() {
            let sys = r#"Ekstrak maksud pertanyaan pengguna aplikasi GoTransum (transportasi umum Jabodetabek) ke JSON valid saja.
Skema JSON:
{
  "intent_type": "route" | "explore" | "qa",
  "origin_query": string atau null (nama asal singkat, mis. "Pamulang", "Stasiun Bekasi"),
  "dest_query": string atau null (nama tujuan spesifik jika intent_type="route", mis. "Grand Indonesia", "SCBD"),
  "search_query": string atau null (nama brand/tempat yang dicari terdekat dari origin_query, mis. "Starbucks", "Kopi Kenangan", "Alfamart"),
  "category": salah satu dari ["all","kafe","museum","taman","wisata","kuliner","mal_belanja","budaya"] atau null (jika intent_type="explore"),
  "budget_idr": integer rupiah atau null (mis. 20000),
  "depart_time": "HH:MM" 24-jam atau null,
  "day_type": "weekday" | "saturday" | "sunday" atau null,
  "prefer_modes": array subset dari ["krl","mrt","lrt_jakarta","lrt_jabodebek","tj","mikrotrans"]
}
Aturan:
- Jika bertanya soal kartu pembayaran, tarif, integrasi, cara pakai aplikasi, fitur peta/kalkulator, jadwal AMARI, jangkauan wilayah, atau laporan gangguan -> intent_type="qa".
- Jika mencari tempat/brand tertentu terdekat dari lokasi/stasiun (mis. "starbucks terdekat mrt setiabudi astra" atau "starbucks near setiabudi astra") -> intent_type="explore", origin_query="MRT Setiabudi Astra", search_query="Starbucks", category="kafe".
- Jika menyebut tujuan spesifik dari suatu lokasi -> intent_type="route".
- Jika mencari rekomendasi aktivitas/kategori tempat (mis. "cari kafe dekat MRT", "rekomendasi museum") -> intent_type="explore".
- Jangan pernah mengarang koordinat atau tarif. Kembalikan JSON saja."#;

            let user_msg = format!(
                "Waktu default: {default_time}, hari default: {default_day}.\nKalimat pengguna: {clean}"
            );
            if let Some(raw_json) = self.call_gemini_json(sys, &user_msg, 4500, 420).await {
                if let Ok(raw_intent) = serde_json::from_str::<ParsedTripIntent>(&raw_json) {
                    out = sanitize_trip_intent(raw_intent, &fallback, default_time, default_day);
                    used_ai = true;
                }
            }
        }

        let res = (out, used_ai);
        self.plan_cache.insert(cache_key, res.clone()).await;
        res
    }

    pub async fn rewrite_geocode_query(&self, raw_query: &str) -> (Vec<String>, bool) {
        let clean = raw_query.trim();
        let cache_key = clean.to_lowercase();
        if let Some(hit) = self.rewrite_cache.get(&cache_key).await {
            return hit;
        }

        let mut candidates = rewrite_geocode_fallback(clean);
        let mut used_ai = false;

        if self.is_configured() {
            let sys = r#"Kamu adalah normalizer pencarian lokasi Jabodetabek.
Perbaiki typo, singkatan slang, atau deskripsi tempat menjadi maksimal 2 nama tempat/stasiun/halte resmi di Jabodetabek.
Kembalikan JSON valid: {"queries": ["Nama Tempat 1", "Nama Tempat 2"]}
Contoh:
- "stasiun mgri" -> {"queries": ["Stasiun Manggarai"]}
- "gandaria sity" -> {"queries": ["Gandaria City"]}
- "kampus negeri di depok" -> {"queries": ["Universitas Indonesia"]}
- "rs dekat gi" -> {"queries": ["Rumah Sakit Cipto Mangunkusumo", "RS Bunda Menteng"]}
Jangan menyertakan lokasi di luar Jabodetabek/KRL."#;

            if let Some(raw_json) = self.call_gemini_json(sys, clean, 2500, 140).await {
                if let Ok(parsed) = serde_json::from_str::<RewriteQueriesResp>(&raw_json) {
                    let ai_clean: Vec<String> = parsed
                        .queries
                        .into_iter()
                        .map(|q| q.trim().chars().take(80).collect::<String>())
                        .filter(|q| q.len() >= 2 && !q.eq_ignore_ascii_case(clean))
                        .take(2)
                        .collect();
                    if !ai_clean.is_empty() {
                        for q in ai_clean {
                            if !candidates.iter().any(|c| c.eq_ignore_ascii_case(&q)) {
                                candidates.insert(0, q);
                            }
                        }
                        candidates.truncate(2);
                        used_ai = true;
                    }
                }
            }
        }

        let res = (candidates, used_ai);
        self.rewrite_cache.insert(cache_key, res.clone()).await;
        res
    }

    pub async fn explain_routes(&self, req: &ExplainRouteRequest) -> (String, bool) {
        let fallback = build_route_explanation_fallback(req);
        if req.routes.is_empty() {
            return (fallback, false);
        }

        let sig_key = req
            .routes
            .iter()
            .take(4)
            .map(|r| {
                format!(
                    "{}:{}-{}:{}-{}x{}",
                    r.signature,
                    r.fare_low,
                    r.fare_high,
                    r.total_low.round() as i64,
                    r.total_high.round() as i64,
                    r.transfers
                )
            })
            .collect::<Vec<_>>()
            .join("|");
        let cache_key = format!(
            "{}|{}|{}|{}",
            req.origin_label.trim().to_lowercase(),
            req.dest_label.trim().to_lowercase(),
            req.period,
            sig_key
        );
        if let Some(hit) = self.summary_cache.get(&cache_key).await {
            return hit;
        }

        let mut summary = fallback;
        let mut used_ai = false;

        if self.is_configured() {
            let sys = r#"Kamu adalah asisten komuter Jabodetabek untuk GoTransum.
Ringkas perbandingan opsi rute yang diberikan dalam 2 kalimat singkat, jelas, dan natural dalam Bahasa Indonesia (maksimal 240 karakter).
Aturan ketat:
- Hanya gunakan angka durasi, tarif, dan jumlah pindah dari data input; jangan mengarang angka baru.
- Soroti trade-off utama (hemat biaya vs hemat waktu, jumlah pindah, atau keunggulan kereta/MRT saat jam sibuk).
- Kembalikan JSON valid: {"summary": "..."}"#;

            let payload_str = serde_json::to_string(req).unwrap_or_default();
            if let Some(raw_json) = self.call_gemini_json(sys, &payload_str, 3500, 180).await {
                if let Ok(parsed) = serde_json::from_str::<SummaryResp>(&raw_json) {
                    let clean_sum = parsed.summary.trim().to_string();
                    if clean_sum.chars().count() >= 20 && clean_sum.chars().count() <= 320 {
                        summary = clean_sum;
                        used_ai = true;
                    }
                }
            }
        }

        let res = (summary, used_ai);
        self.summary_cache.insert(cache_key, res.clone()).await;
        res
    }

    pub async fn answer_app_question(
        &self,
        prompt: &str,
    ) -> (String, Vec<SuggestedLink>, bool) {
        let clean = prompt.trim();
        let cache_key = clean.to_lowercase();
        if let Some(hit) = self.qa_cache.get(&cache_key).await {
            return hit;
        }

        let (fallback_answer, fallback_links) = answer_app_question_fallback(clean);
        let mut answer = fallback_answer;
        let mut links = fallback_links;
        let mut used_ai = false;

        if self.is_configured() {
            let sys = r#"Kamu adalah asisten serba bisa untuk aplikasi GoTransum (panduan transportasi umum Jabodetabek).
Fakta produk GoTransum yang akurat:
- Moda yang didukung: KRL Commuter Line (Rangkasbitung, Tangerang, Bogor/Nambo, Cikarang, Tanjung Priok), MRT Jakarta, LRT Jakarta, LRT Jabodebek, TransJakarta BRT & Non-BRT (termasuk AMARI 24 jam di koridor utama BRT), Transjabodetabek, dan JakLingko Mikrotrans (termasuk AMARI 24 jam JAK.36, JAK.47, JAK.52, & JAK.75).
- Tarif terbaru Pergub DKI Jakarta No. 31 Tahun 2026 (efektif 2 Januari 2027): TransJakarta BRT/Non-BRT maks Rp5.000/3 jam (bebas pindah antar BRT, Non-BRT, & Mikrotrans), Mikrotrans tunggal Rp2.000/3 jam, Transjabodetabek Rp10.000/3 jam (naik & turun di Halte BRT tetap Rp5.000; termasuk integrasi TJ/MRT/LRT Jakarta), Transbandara SH2 Rp15.000, Tarif Berlangganan opsional Rp200.000/bln (Intramoda) & Rp400.000/bln (Antarmoda), KRL Rp3.000 untuk 25 km pertama + Rp1.000/10 km berikutnya, MRT Jakarta Rp3.000-Rp14.000, LRT Jakarta Rp5.000 flat, LRT Jabodebek Rp5.000 + Rp700/km (cap Rp10.000 off-peak / Rp20.000 peak).
- Tarif Integrasi antarmoda: gabungan TransJakarta/Mikrotrans/Transjabodetabek + MRT + LRT Jakarta dalam 180 menit mengikuti rumus Rp2.500 + Rp250/km (maks Rp10.000); bila potongan awal kartu (mis. Transjabodetabek Rp10.000 atau MRT hingga Rp14.000) melebihi tarif integrasi akhir, selisihnya kembali sebagai cashback (wajib daftar kartu di Aplikasi JakLingko untuk cashout ke e-wallet). KRL dan LRT Jabodebek tidak masuk tarif integrasi ini.
- Kartu pembayaran: Kartu JakLingko, e-Money, Flazz, TapCash, BRIZZI, JakCard, QRIS Tap NFC; KMT KAI Commuter tidak berlaku di TransJakarta BRT; beberapa QR terbatas di Non-BRT.
- Fitur GoTransum: /peta?fromLanding=1 (peta interaktif rute sekali jalan, Pin A/B, akses jalan kaki/ojol), /kalkulator (simulasi tarif halte ke halte), /kartu (panduan kartu pembayaran), /tarif (ringkasan tarif & aturan moda), /berita (info layanan & laporan gangguan warga konsensus >=3 pelapor).
Jawab ringkas, ramah, dan jelas dalam 2-3 kalimat Bahasa Indonesia (maks 340 karakter).
Kembalikan JSON valid:
{"answer": "...", "links": ["/kartu", "/tarif"]}
Hanya pilih nilai links dari: ["/peta?fromLanding=1", "/kalkulator", "/kartu", "/tarif", "/berita"]."#;

            if let Some(raw_json) = self.call_gemini_json(sys, clean, 4000, 320).await {
                if let Ok(parsed) = serde_json::from_str::<QaResp>(&raw_json) {
                    let clean_ans = parsed.answer.trim().to_string();
                    if clean_ans.chars().count() >= 15 && clean_ans.chars().count() <= 420 {
                        answer = clean_ans;
                        let mapped = map_whitelisted_links(&parsed.links);
                        if !mapped.is_empty() {
                            links = mapped;
                        }
                        used_ai = true;
                    }
                }
            }
        }

        let res = (answer, links, used_ai);
        self.qa_cache.insert(cache_key, res.clone()).await;
        res
    }

    pub async fn classify_disruption_report(
        &self,
        text: &str,
        line_hint: Option<&str>,
        valid_line_ids: &HashSet<String>,
    ) -> (ReportClassification, bool) {
        let fallback = classify_report_fallback(text, line_hint, valid_line_ids);
        if !self.is_configured() {
            return (fallback, false);
        }

        let sys = r#"Kamu adalah moderator laporan gangguan transportasi umum Jabodetabek (KRL, MRT, LRT, TransJakarta, JakLingko).
Analisis laporan singkat dari penumpang dan kembalikan JSON valid:
{
  "is_spam": boolean (true jika iklan, kata kasar tanpa info transit, tes acak, atau tidak relevan dengan transportasi umum Jabodetabek),
  "line_ids": array ID jalur seperti ["TJ_1", "KRL_B", "MRT_NS", "LRTJB_CB", "TJ_S21"] (hanya jika jelas disebut; kosong jika tidak yakin),
  "direction_hint": string singkat arah/lokasi atau null,
  "issue_type": salah satu dari ["macet","gangguan_sinyal","pengalihan","padat","tutup_sementara","lainnya"],
  "summary_id": ringkasan netral 1 kalimat Bahasa Indonesia (maks 120 karakter)
}"#;

        let hint_part = line_hint
            .map(|h| format!("Petunjuk koridor dari form: {h}\n"))
            .unwrap_or_default();
        let user_msg = format!("{hint_part}Laporan penumpang: {}", text.trim());

        if let Some(raw_json) = self.call_gemini_json(sys, &user_msg, 3500, 220).await {
            if let Ok(raw) = serde_json::from_str::<RawReportClass>(&raw_json) {
                let mut verified_lines: Vec<String> = raw
                    .line_ids
                    .into_iter()
                    .filter_map(|id| normalize_valid_line_id(&id, valid_line_ids))
                    .collect();
                if verified_lines.is_empty() {
                    if let Some(h) =
                        line_hint.and_then(|h| normalize_valid_line_id(h, valid_line_ids))
                    {
                        verified_lines.push(h);
                    }
                }
                for fl in &fallback.line_ids {
                    if verified_lines.is_empty() && valid_line_ids.contains(fl) {
                        verified_lines.push(fl.clone());
                    }
                }
                verified_lines.sort();
                verified_lines.dedup();

                let issue_type = match raw.issue_type.trim().to_lowercase().as_str() {
                    "macet" => "macet",
                    "gangguan_sinyal" => "gangguan_sinyal",
                    "pengalihan" => "pengalihan",
                    "padat" => "padat",
                    "tutup_sementara" => "tutup_sementara",
                    _ => "lainnya",
                }
                .to_string();

                let summary_id = if raw.summary_id.trim().is_empty() {
                    fallback.summary_id
                } else {
                    raw.summary_id.trim().chars().take(140).collect()
                };

                return (
                    ReportClassification {
                        is_spam: raw.is_spam || fallback.is_spam,
                        line_ids: verified_lines,
                        direction_hint: raw
                            .direction_hint
                            .map(|s| s.trim().chars().take(60).collect::<String>())
                            .filter(|s| !s.is_empty()),
                        issue_type,
                        summary_id,
                        confidence: "ai".to_string(),
                    },
                    true,
                );
            }
        }

        (fallback, false)
    }
}

fn strip_json_fences(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("```") {
        let after_lang = rest
            .strip_prefix("json")
            .or_else(|| rest.strip_prefix("JSON"))
            .unwrap_or(rest);
        let without_end = after_lang.trim().strip_suffix("```").unwrap_or(after_lang);
        return without_end.trim().to_string();
    }
    trimmed.to_string()
}

fn sanitize_hhmm(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim();
    let (h_str, m_str) = s.split_once(':')?;
    let h: u32 = h_str.trim().parse().ok()?;
    let m: u32 = m_str.trim().parse().ok()?;
    if h <= 23 && m <= 59 {
        Some(format!("{h:02}:{m:02}"))
    } else {
        None
    }
}

fn sanitize_category(raw: Option<&str>) -> Option<String> {
    let low = raw?.trim().to_lowercase();
    let valid = match low.as_str() {
        "all" | "kafe" | "museum" | "taman" | "wisata" | "kuliner" | "mal_belanja" | "budaya" => {
            low
        }
        "cafe" | "kopi" | "ngopi" | "coffee" => "kafe".to_string(),
        "mall" | "mal" | "belanja" | "buku" => "mal_belanja".to_string(),
        "makan" | "resto" | "restoran" => "kuliner".to_string(),
        "park" => "taman".to_string(),
        _ => return None,
    };
    Some(valid)
}

fn sanitize_modes(modes: Vec<String>) -> Vec<String> {
    let mut out = Vec::new();
    for m in modes {
        let low = m.trim().to_lowercase();
        let norm = match low.as_str() {
            "krl" | "commuter" => "krl",
            "mrt" => "mrt",
            "lrt_jakarta" | "lrtj" => "lrt_jakarta",
            "lrt_jabodebek" | "lrtjb" => "lrt_jabodebek",
            "tj" | "transjakarta" | "busway" => "tj",
            "mikrotrans" | "jaklingko" => "mikrotrans",
            _ => continue,
        };
        if !out.iter().any(|x| x == norm) {
            out.push(norm.to_string());
        }
    }
    out
}

fn sanitize_trip_intent(
    raw: ParsedTripIntent,
    fallback: &ParsedTripIntent,
    default_time: &str,
    default_day: &str,
) -> ParsedTripIntent {
    let origin_query = raw
        .origin_query
        .map(|s| s.trim().chars().take(80).collect::<String>())
        .filter(|s| s.len() >= 2)
        .or_else(|| fallback.origin_query.clone());
    let dest_query = raw
        .dest_query
        .map(|s| s.trim().chars().take(80).collect::<String>())
        .filter(|s| s.len() >= 2)
        .or_else(|| fallback.dest_query.clone());
    let search_query = raw
        .search_query
        .map(|s| s.trim().chars().take(80).collect::<String>())
        .filter(|s| s.len() >= 2)
        .or_else(|| fallback.search_query.clone());
    let category = sanitize_category(raw.category.as_deref()).or_else(|| fallback.category.clone());

    let intent_type = if raw.intent_type == "qa" {
        "qa".to_string()
    } else if raw.intent_type == "explore"
        || (dest_query.is_none() && (category.is_some() || search_query.is_some()))
    {
        "explore".to_string()
    } else {
        "route".to_string()
    };

    let budget_idr = raw
        .budget_idr
        .filter(|&b| (1_000..=500_000).contains(&b))
        .or(fallback.budget_idr);

    let depart_time = sanitize_hhmm(raw.depart_time.as_deref())
        .or_else(|| fallback.depart_time.clone())
        .or_else(|| Some(default_time.to_string()));

    let day_type = match raw.day_type.as_deref().map(|s| s.trim().to_lowercase()) {
        Some(ref s) if matches!(s.as_str(), "weekday" | "saturday" | "sunday") => Some(s.clone()),
        _ => fallback
            .day_type
            .clone()
            .or_else(|| Some(default_day.to_string())),
    };

    let mut prefer_modes = sanitize_modes(raw.prefer_modes);
    if prefer_modes.is_empty() {
        prefer_modes = fallback.prefer_modes.clone();
    }

    ParsedTripIntent {
        intent_type,
        origin_query,
        dest_query,
        search_query,
        category,
        budget_idr,
        depart_time,
        day_type,
        prefer_modes,
    }
}

static RE_NEARBY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)^(?:cari|carikan|rekomendasi|info|ada)?\s*([^,.;?!]+?)\s+(?:terdekat(?:\s+(?:dari|di|ke))?|dekat(?:\s+(?:dari|di|ke))?|near(?:\s+(?:to|from))?|di\s+sekitar|disekitar|sekitar)\s+([^,.;?!]+)$",
    )
    .unwrap()
});

static RE_FROM_TO: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\bdari\s+([^,.;?!]+?)\s+(?:ke|menuju|mau ke)\s+([^,.;?!]+)").unwrap()
});
static RE_FROM_ONLY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\bdari\s+([^,.;?!]+?)(?:\s+(?:mau|pengen|ingin|cari|jam|pukul|budget|ongkos|sekitar|naik|pakai)|\s*$)").unwrap()
});
static RE_TO_ONLY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\b(?:mau\s+ke|ke|menuju)\s+([^,.;?!]+)").unwrap());
static RE_BUDGET_K: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)(?:budget|maks(?:imal)?|max|ongkos|biaya|rp\.?\s*)[^\d]{0,8}(\d{1,3})\s*(?:rb|ribu|k)\b",
    )
    .unwrap()
});
static RE_BUDGET_FULL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:budget|maks(?:imal)?|max|rp\.?)\s*(\d{1,3}(?:[.,]\d{3})+)").unwrap()
});
static RE_TIME_HHMM: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:jam|pukul)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(pagi|siang|sore|malam)?").unwrap()
});
static RE_TRAIL_CLAUSE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\s+(?:jam|pukul|sekitar|budget|maks|max|ongkos|pulang|sabtu|minggu|weekend|besok|pagi|siang|sore|malam|naik|pakai|dengan|yang|dekat)\b.*$").unwrap()
});

fn parse_indo_hour(h_raw: u32, m_raw: u32, period: Option<&str>) -> Option<String> {
    if h_raw > 23 || m_raw > 59 {
        return None;
    }
    let h = match period.map(|p| p.to_lowercase()).as_deref() {
        Some("sore") | Some("malam") if (1..=11).contains(&h_raw) => (h_raw + 12).min(23),
        Some("siang") if (1..=4).contains(&h_raw) => h_raw + 12,
        _ => h_raw,
    };
    Some(format!("{h:02}:{m_raw:02}"))
}

fn clean_place_fragment(raw: &str) -> Option<String> {
    let stripped = RE_TRAIL_CLAUSE.replace(raw.trim(), "");
    let clean = stripped
        .trim_matches(|c: char| matches!(c, ',' | '.' | ';' | '!' | '?' | ' '))
        .to_string();
    if clean.len() >= 2 {
        Some(clean.chars().take(80).collect())
    } else {
        None
    }
}

pub fn parse_trip_intent_fallback(
    prompt: &str,
    default_time: &str,
    default_day: &str,
) -> ParsedTripIntent {
    let lower = prompt.to_lowercase();

    let category = if lower.contains("kafe")
        || lower.contains("cafe")
        || lower.contains("ngopi")
        || lower.contains("kopi")
        || lower.contains("nongkrong")
    {
        Some("kafe".to_string())
    } else if lower.contains("museum") || lower.contains("galeri") {
        Some("museum".to_string())
    } else if lower.contains("taman") || lower.contains("park") {
        Some("taman".to_string())
    } else if lower.contains("kuliner") || lower.contains("makan") || lower.contains("resto") {
        Some("kuliner".to_string())
    } else if lower.contains("wisata") || lower.contains("jalan-jalan") || lower.contains("monumen")
    {
        Some("wisata".to_string())
    } else if lower.contains("mal ")
        || lower.contains("mall")
        || lower.contains("belanja")
        || lower.contains("buku")
    {
        Some("mal_belanja".to_string())
    } else if lower.contains("perpustakaan") || lower.contains("teater") || lower.contains("budaya")
    {
        Some("budaya".to_string())
    } else {
        None
    };

    let mut origin_query = None;
    let mut dest_query = None;
    let mut search_query = None;
    if let Some(caps) = RE_FROM_TO.captures(prompt) {
        origin_query = clean_place_fragment(caps.get(1).map_or("", |m| m.as_str()));
        dest_query = clean_place_fragment(caps.get(2).map_or("", |m| m.as_str()));
    } else {
        if let Some(caps) = RE_FROM_ONLY.captures(prompt) {
            origin_query = clean_place_fragment(caps.get(1).map_or("", |m| m.as_str()));
        }
        if category.is_none() {
            if let Some(caps) = RE_TO_ONLY.captures(prompt) {
                dest_query = clean_place_fragment(caps.get(1).map_or("", |m| m.as_str()));
            }
        }
    }

    if origin_query.is_none() && dest_query.is_none() {
        if let Some(caps) = RE_NEARBY.captures(prompt.trim()) {
            let subj_raw = caps.get(1).map_or("", |m| m.as_str()).trim();
            let anchor_raw = caps.get(2).map_or("", |m| m.as_str()).trim();
            let subj_clean = clean_place_fragment(subj_raw);
            let anchor_clean = clean_place_fragment(anchor_raw);
            if let Some(anchor) = anchor_clean {
                let al = anchor.to_lowercase();
                let is_bare_mode = matches!(
                    al.as_str(),
                    "mrt" | "krl" | "lrt" | "tj" | "transjakarta" | "busway" | "stasiun" | "halte"
                );
                if !is_bare_mode {
                    origin_query = Some(anchor);
                }
            }
            if let Some(subj) = subj_clean {
                let sl = subj.to_lowercase();
                let is_generic = matches!(
                    sl.as_str(),
                    "kafe"
                        | "cafe"
                        | "kafe estetik"
                        | "museum"
                        | "taman"
                        | "kuliner"
                        | "wisata"
                        | "mal"
                        | "mall"
                        | "tempat"
                        | "tempat makan"
                        | "tempat nongkrong"
                        | "kopi"
                        | "ngopi"
                );
                if !is_generic && subj.len() >= 2 {
                    search_query = Some(subj);
                }
            }
        }
    }

    let is_generic_dest = dest_query.as_deref().is_some_and(|dq| {
        let dl = dq.to_lowercase();
        matches!(
            dl.as_str(),
            "kafe"
                | "cafe"
                | "kafe estetik"
                | "museum"
                | "taman"
                | "kuliner"
                | "wisata"
                | "mal"
                | "mall"
        ) || dl.starts_with("kafe ")
            || dl.starts_with("cafe ")
            || dl.starts_with("tempat ")
    });
    if is_generic_dest {
        dest_query = None;
    }

    let intent_type = if dest_query.is_none() && (category.is_some() || search_query.is_some()) {
        "explore".to_string()
    } else if origin_query.is_none() && dest_query.is_none() && is_app_qa_prompt(&lower) {
        "qa".to_string()
    } else {
        "route".to_string()
    };

    let budget_idr = RE_BUDGET_K
        .captures(prompt)
        .and_then(|c| c.get(1)?.as_str().parse::<u32>().ok())
        .map(|k| k * 1_000)
        .or_else(|| {
            RE_BUDGET_FULL
                .captures(prompt)
                .and_then(|c| c.get(1)?.as_str().replace(['.', ','], "").parse::<u32>().ok())
        })
        .filter(|&b| (1_000..=500_000).contains(&b));

    let depart_time = RE_TIME_HHMM
        .captures(prompt)
        .and_then(|c| {
            let h: u32 = c.get(1)?.as_str().parse().ok()?;
            let m: u32 = c.get(2).and_then(|x| x.as_str().parse().ok()).unwrap_or(0);
            let p = c.get(3).map(|x| x.as_str());
            parse_indo_hour(h, m, p)
        })
        .or_else(|| {
            if lower.contains("pagi") {
                Some("07:30".to_string())
            } else if lower.contains("siang") {
                Some("12:30".to_string())
            } else if lower.contains("sore") {
                Some("16:30".to_string())
            } else if lower.contains("malam") {
                Some("20:00".to_string())
            } else {
                Some(default_time.to_string())
            }
        });

    let day_type = if lower.contains("minggu") {
        Some("sunday".to_string())
    } else if lower.contains("sabtu") || lower.contains("weekend") {
        Some("saturday".to_string())
    } else {
        Some(default_day.to_string())
    };

    let mut prefer_modes = Vec::new();
    if lower.contains("mrt") {
        prefer_modes.push("mrt".to_string());
    }
    if lower.contains("krl") || lower.contains("commuter") {
        prefer_modes.push("krl".to_string());
    }
    if lower.contains("lrt") {
        prefer_modes.push("lrt_jabodebek".to_string());
        prefer_modes.push("lrt_jakarta".to_string());
    }
    if lower.contains("transjakarta") || lower.contains("busway") || lower.contains(" tj") {
        prefer_modes.push("tj".to_string());
    }
    if lower.contains("jaklingko") || lower.contains("mikrotrans") {
        prefer_modes.push("mikrotrans".to_string());
    }

    ParsedTripIntent {
        intent_type,
        origin_query,
        dest_query,
        search_query,
        category,
        budget_idr,
        depart_time,
        day_type,
        prefer_modes,
    }
}

pub fn rewrite_geocode_fallback(raw_query: &str) -> Vec<String> {
    let low = raw_query.trim().to_lowercase();
    let mut out = Vec::new();

    let dictionary: &[(&str, &str)] = &[
        ("mgri", "Stasiun Manggarai"),
        ("mangrai", "Stasiun Manggarai"),
        ("sency", "Senayan City"),
        ("gancit", "Gandaria City"),
        ("gandaria sity", "Gandaria City"),
        ("kampus negeri di depok", "Universitas Indonesia"),
        ("kampus depok", "Universitas Indonesia"),
        ("rs dekat gi", "RS Bunda Menteng"),
        ("bandara jakarta", "Bandara Soekarno-Hatta"),
        ("bandara cengkareng", "Bandara Soekarno-Hatta"),
        ("sudirman dukuh atas", "Dukuh Atas"),
        ("st thb", "Stasiun Tanah Abang"),
        ("st bgr", "Stasiun Bogor"),
        ("st bks", "Stasiun Bekasi"),
        ("st tng", "Stasiun Tangerang"),
        ("st dpk", "Stasiun Depok"),
        ("st jng", "Stasiun Jatinegara"),
        ("st psn", "Stasiun Pasar Senen"),
        ("st jakk", "Stasiun Jakarta Kota"),
        ("lebakbulus", "Lebak Bulus"),
        ("blokm", "Blok M"),
        ("bundaranhi", "Bundaran HI"),
    ];

    for (k, v) in dictionary {
        if low.contains(k) && !out.iter().any(|x: &String| x.eq_ignore_ascii_case(v)) {
            out.push((*v).to_string());
        }
    }

    let phonetic = low
        .replace("sity", "city")
        .replace("stasion", "stasiun")
        .replace("stasun", "stasiun")
        .replace("haltee", "halte")
        .replace("jaksel", "Jakarta Selatan")
        .replace("jakpus", "Jakarta Pusat")
        .replace("jakbar", "Jakarta Barat")
        .replace("jaktim", "Jakarta Timur")
        .replace("jakut", "Jakarta Utara")
        .replace("tangsel", "Tangerang Selatan");
    if phonetic != low && !out.iter().any(|x| x.eq_ignore_ascii_case(&phonetic)) {
        out.push(phonetic);
    }

    out.truncate(2);
    out
}

pub fn build_route_explanation_fallback(req: &ExplainRouteRequest) -> String {
    if req.routes.is_empty() {
        return "Belum ada rute untuk diringkas.".to_string();
    }
    let first = &req.routes[0];
    let first_mid = ((first.total_low + first.total_high) / 2.0).round() as i64;
    let is_peak = req.period == "peak";

    if req.routes.len() == 1 {
        return format!(
            "Rute ini menempuh sekitar {first_mid} mnt dengan tarif mulai Rp{} ({}).",
            fmt_idr(first.fare_low),
            if first.transfers == 0 {
                "langsung tanpa pindah".to_string()
            } else {
                format!("{}x pindah", first.transfers)
            }
        );
    }

    let second = &req.routes[1];
    let second_mid = ((second.total_low + second.total_high) / 2.0).round() as i64;
    let time_saved = first_mid - second_mid;
    let fare_diff = second.fare_low.saturating_sub(first.fare_low);
    let second_has_rail = second
        .modes
        .iter()
        .any(|m| matches!(m.as_str(), "mrt" | "krl" | "lrt_jakarta" | "lrt_jabodebek"));

    if time_saved >= 4 && fare_diff > 0 {
        let peak_note = if is_peak && second_has_rail {
            " dan lebih tahan macet di jam sibuk"
        } else {
            ""
        };
        format!(
            "Opsi 1 paling hemat (Rp{}, ~{first_mid} mnt). Jika ingin lebih cepat ~{time_saved} mnt{peak_note}, pilih Opsi 2 dengan tambahan sekitar Rp{}.",
            fmt_idr(first.fare_low),
            fmt_idr(fare_diff)
        )
    } else if time_saved <= 0 {
        format!(
            "Opsi 1 sudah paling seimbang—termurah (Rp{}) sekaligus tercepat (~{first_mid} mnt, {} pindah). Opsi lainnya bisa dipakai sebagai cadangan jika koridor utama padat.",
            fmt_idr(first.fare_low),
            if first.transfers == 0 {
                "tanpa".to_string()
            } else {
                format!("{}x", first.transfers)
            }
        )
    } else {
        format!(
            "Opsi 1 dan Opsi 2 punya selisih waktu tipis (~{first_mid} vs ~{second_mid} mnt); pilih Opsi 1 (Rp{}) untuk ongkos paling hemat.",
            fmt_idr(first.fare_low)
        )
    }
}

fn fmt_idr(n: u32) -> String {
    let s = n.to_string();
    let bytes = s.as_bytes();
    let mut out = String::with_capacity(s.len() + 3);
    for (i, &b) in bytes.iter().enumerate() {
        if i > 0 && (bytes.len() - i) % 3 == 0 {
            out.push('.');
        }
        out.push(b as char);
    }
    out
}

static RE_TJ_CODE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:tj|koridor|kor|transjakarta|busway)\s*([0-9]{1,2}[a-z]?|[a-z][0-9]{1,2}[a-z]?|jak\.?\s*[0-9]{1,3}[a-z]?)\b").unwrap()
});
static RE_JAK_CODE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\bjak\.?\s*([0-9]{1,3}[a-z]?)\b").unwrap());

pub(crate) fn normalize_valid_line_id(raw: &str, valid: &HashSet<String>) -> Option<String> {
    let up = raw.trim().to_uppercase().replace(' ', "");
    if valid.contains(&up) {
        return Some(up);
    }
    let prefixed = format!("TJ_{up}");
    if valid.contains(&prefixed) {
        return Some(prefixed);
    }
    None
}

pub fn classify_report_fallback(
    text: &str,
    line_hint: Option<&str>,
    valid_line_ids: &HashSet<String>,
) -> ReportClassification {
    let clean = text.trim();
    let lower = clean.to_lowercase();

    let spam_words = [
        "slot gacor",
        "judi",
        "pinjol",
        "jual beli",
        "promo murah",
        "http://",
        "https://",
        "wa.me/",
        "t.me/",
    ];
    let has_spam_word = spam_words.iter().any(|w| lower.contains(w));
    let alpha_count = clean.chars().filter(|c| c.is_alphabetic()).count();
    let is_spam = has_spam_word || alpha_count < 6;

    let mut line_ids = Vec::new();
    if let Some(hint) = line_hint {
        if let Some(valid) = normalize_valid_line_id(hint, valid_line_ids) {
            line_ids.push(valid);
        }
    }
    for cap in RE_TJ_CODE.captures_iter(clean) {
        if let Some(code) = cap.get(1) {
            let norm = code.as_str().to_uppercase().replace(' ', "");
            let norm = if norm.starts_with("JAK") && !norm.starts_with("JAK.") {
                format!("JAK.{}", &norm[3..])
            } else {
                norm
            };
            if let Some(valid) = normalize_valid_line_id(&norm, valid_line_ids) {
                line_ids.push(valid);
            }
        }
    }
    for cap in RE_JAK_CODE.captures_iter(clean) {
        if let Some(num) = cap.get(1) {
            let code = format!("TJ_JAK.{}", num.as_str().to_uppercase());
            if valid_line_ids.contains(&code) {
                line_ids.push(code);
            }
        }
    }
    if lower.contains("mrt") && valid_line_ids.contains("MRT_NS") {
        line_ids.push("MRT_NS".to_string());
    }
    if (lower.contains("krl bogor") || lower.contains("lin bogor"))
        && valid_line_ids.contains("KRL_B")
    {
        line_ids.push("KRL_B".to_string());
    }
    if (lower.contains("krl cikarang")
        || lower.contains("lin cikarang")
        || lower.contains("lin bekasi"))
        && valid_line_ids.contains("KRL_C")
    {
        line_ids.push("KRL_C".to_string());
    }
    if (lower.contains("krl rangkas")
        || lower.contains("lin rangkas")
        || lower.contains("serpong"))
        && valid_line_ids.contains("KRL_R")
    {
        line_ids.push("KRL_R".to_string());
    }
    if (lower.contains("krl tangerang") || lower.contains("lin tangerang"))
        && valid_line_ids.contains("KRL_T")
    {
        line_ids.push("KRL_T".to_string());
    }
    if lower.contains("lrt cibubur") && valid_line_ids.contains("LRTJB_CB") {
        line_ids.push("LRTJB_CB".to_string());
    }
    if lower.contains("lrt bekasi") && valid_line_ids.contains("LRTJB_BK") {
        line_ids.push("LRTJB_BK".to_string());
    }
    if lower.contains("lrt jakarta") && valid_line_ids.contains("LRTJ_S") {
        line_ids.push("LRTJ_S".to_string());
    }
    line_ids.sort();
    line_ids.dedup();

    let issue_type = if lower.contains("sinyal")
        || lower.contains("wesel")
        || lower.contains("listrik")
        || lower.contains("lampu")
    {
        "gangguan_sinyal"
    } else if lower.contains("alih")
        || lower.contains("demo")
        || lower.contains("banjir")
        || lower.contains("putar balik")
    {
        "pengalihan"
    } else if lower.contains("tutup")
        || lower.contains("tidak berhenti")
        || lower.contains("tidak melayani")
    {
        "tutup_sementara"
    } else if lower.contains("padat")
        || lower.contains("penuh")
        || lower.contains("antre")
        || lower.contains("antri")
    {
        "padat"
    } else if lower.contains("macet")
        || lower.contains("tersendat")
        || lower.contains("lama")
        || lower.contains("delay")
    {
        "macet"
    } else {
        "lainnya"
    }
    .to_string();

    let summary_id: String = clean.chars().take(120).collect();

    ReportClassification {
        is_spam,
        line_ids,
        direction_hint: None,
        issue_type,
        summary_id,
        confidence: "rule".to_string(),
    }
}

#[derive(Deserialize)]
struct GeminiResponse {
    #[serde(default)]
    candidates: Vec<GeminiCandidate>,
}

#[derive(Deserialize)]
struct GeminiCandidate {
    content: Option<GeminiContent>,
}

#[derive(Deserialize)]
struct GeminiContent {
    #[serde(default)]
    parts: Vec<GeminiPart>,
}

#[derive(Deserialize)]
struct GeminiPart {
    text: Option<String>,
}

#[derive(Deserialize)]
struct RewriteQueriesResp {
    #[serde(default)]
    queries: Vec<String>,
}

#[derive(Deserialize)]
struct SummaryResp {
    #[serde(default)]
    summary: String,
}

#[derive(Deserialize)]
struct QaResp {
    #[serde(default)]
    answer: String,
    #[serde(default)]
    links: Vec<String>,
}

fn is_app_qa_prompt(lower: &str) -> bool {
    const QA_TERMS: &[&str] = &[
        "kartu",
        "e-money",
        "emoney",
        "flazz",
        "tapcash",
        "brizzi",
        "jakcard",
        "kmt",
        "qris",
        "tarif",
        "ongkos",
        "harga",
        "biaya",
        "integrasi",
        "cara",
        "fitur",
        "peta",
        "kalkulator",
        "pin",
        "lapor",
        "gangguan",
        "berita",
        "jangkauan",
        "batas",
        "amari",
        "beda",
        "apa itu",
        "gimana",
        "bagaimana",
        "bisa pakai",
        "saldo",
    ];
    QA_TERMS.iter().any(|t| lower.contains(t))
}

fn link_for_href(href: &str) -> Option<SuggestedLink> {
    let label = match href {
        "/peta?fromLanding=1" | "/peta" => return Some(SuggestedLink {
            label: "Buka Peta".to_string(),
            href: "/peta?fromLanding=1".to_string(),
        }),
        "/kalkulator" => "Kalkulator Tarif",
        "/kartu" => "Panduan Kartu",
        "/tarif" => "Tarif & Moda",
        "/berita" => "Berita & Laporan",
        _ => return None,
    };
    Some(SuggestedLink {
        label: label.to_string(),
        href: href.to_string(),
    })
}

fn map_whitelisted_links(raw_links: &[String]) -> Vec<SuggestedLink> {
    let mut out = Vec::new();
    for raw in raw_links {
        if let Some(link) = link_for_href(raw.trim()) {
            if !out.iter().any(|existing: &SuggestedLink| existing.href == link.href) {
                out.push(link);
            }
        }
        if out.len() >= 3 {
            break;
        }
    }
    out
}

pub fn answer_app_question_fallback(prompt: &str) -> (String, Vec<SuggestedLink>) {
    let lower = prompt.trim().to_lowercase();

    if [
        "kartu", "e-money", "emoney", "flazz", "tapcash", "brizzi", "jakcard", "kmt", "qris",
        "saldo",
    ]
    .iter()
    .any(|k| lower.contains(k))
    {
        return (
            "Untuk KRL, MRT, LRT, TransJakarta, dan JakLingko kamu bisa pakai e-Money, Flazz, TapCash, BRIZZI, JakCard, atau Kartu JakLingko. Catatan: KMT hanya berlaku di KRL/Non-BRT dan QRIS Tap mendukung beberapa gerbang utama—cek daftar lengkapnya di Panduan Kartu.".to_string(),
            vec![
                link_for_href("/kartu").unwrap(),
                link_for_href("/kalkulator").unwrap(),
            ],
        );
    }

    if ["integrasi", "tarif", "ongkos", "harga", "biaya", "10.000", "10000", "10rb", "10 ribu"]
        .iter()
        .any(|k| lower.contains(k))
    {
        return (
            "Sesuai Pergub DKI Jakarta No. 31 Tahun 2026 (efektif 2 Januari 2027), tarif TransJakarta BRT/Non-BRT maks Rp5.000/3 jam (bebas pindah termasuk Mikrotrans), Mikrotrans tunggal Rp2.000/3 jam, Transjabodetabek Rp10.000/3 jam (naik & turun di Halte BRT tetap Rp5.000; Transbandara SH2 Rp15.000), integrasi antarmoda TJ/Transjabodetabek/MRT/LRT Jakarta Rp2.500 + Rp250/km (maks Rp10.000/3 jam; kelebihan potongan awal jadi cashback yang dapat di-cashout ke e-wallet lewat Aplikasi JakLingko), dan Tarif Berlangganan opsional Rp200.000/bln (Intramoda) atau Rp400.000/bln (Antarmoda). KRL dan LRT Jabodebek dihitung terpisah.".to_string(),
            vec![
                link_for_href("/tarif").unwrap(),
                link_for_href("/kalkulator").unwrap(),
            ],
        );
    }

    if ["lapor", "gangguan", "macet", "berita", "info layanan", "infotije"]
        .iter()
        .any(|k| lower.contains(k))
    {
        return (
            "Info layanan dan formulir laporan lapangan penumpang tersedia di halaman Berita & Laporan. Laporan akan tampil sebagai peringatan aktif di saran rute setelah dikonfirmasi minimal 3 pelapor berbeda dalam 90 menit.".to_string(),
            vec![
                link_for_href("/berita").unwrap(),
                link_for_href("/peta?fromLanding=1").unwrap(),
            ],
        );
    }

    if ["jangkauan", "batas", "karawang", "rangkas", "cikarang", "bogor", "tangerang"]
        .iter()
        .any(|k| lower.contains(k))
    {
        return (
            "GoTransum mencakup seluruh Jabodetabek hingga ujung jalur KRL: Rangkasbitung, Tangerang, Bogor/Nambo, Cikarang, dan Tanjung Priok, lengkap dengan TransJakarta, MRT, LRT, dan JakLingko Mikrotrans.".to_string(),
            vec![
                link_for_href("/peta?fromLanding=1").unwrap(),
                link_for_href("/tarif").unwrap(),
            ],
        );
    }

    if ["cara", "fitur", "peta", "kalkulator", "pin", "pakai", "gunakan", "amari"]
        .iter()
        .any(|k| lower.contains(k))
    {
        return (
            "Di GoTransum kamu bisa mencari rute sekali jalan di Peta Interaktif (ketik alamat atau geser pin di peta), simulasi ongkos antar-halte di Kalkulator Tarif, cek kecocokan e-money di Panduan Kartu, dan pantau info layanan di Berita & Laporan.".to_string(),
            vec![
                link_for_href("/peta?fromLanding=1").unwrap(),
                link_for_href("/kalkulator").unwrap(),
            ],
        );
    }

    (
        "Aku bisa bantu carikan rute A ke B, rekomendasi tempat nongkrong/wisata beserta rutenya, serta info kartu pembayaran, tarif integrasi, atau fitur GoTransum. Contoh: \"Dari Blok M cari kafe dekat MRT\" atau \"Kartu apa yang bisa dipakai di MRT?\"".to_string(),
        vec![
            link_for_href("/peta?fromLanding=1").unwrap(),
            link_for_href("/kartu").unwrap(),
            link_for_href("/tarif").unwrap(),
        ],
    )
}

#[derive(Deserialize)]
struct RawReportClass {
    #[serde(default)]
    is_spam: bool,
    #[serde(default)]
    line_ids: Vec<String>,
    #[serde(default)]
    direction_hint: Option<String>,
    #[serde(default)]
    issue_type: String,
    #[serde(default)]
    summary_id: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fallback_trip_parser_extracts_route_and_explore_intents() {
        let p1 = parse_trip_intent_fallback(
            "Dari Pamulang mau ke kafe estetik dekat MRT sekitar jam 3 sore, budget 20 ribu",
            "10:00",
            "weekday",
        );
        assert_eq!(p1.intent_type, "explore");
        assert_eq!(p1.origin_query.as_deref(), Some("Pamulang"));
        assert_eq!(p1.category.as_deref(), Some("kafe"));
        assert_eq!(p1.budget_idr, Some(20_000));
        assert_eq!(p1.depart_time.as_deref(), Some("15:00"));
        assert!(p1.prefer_modes.contains(&"mrt".to_string()));

        let p2 = parse_trip_intent_fallback(
            "Dari Bekasi ke Grand Indonesia jam 7:30 pagi",
            "10:00",
            "weekday",
        );
        assert_eq!(p2.intent_type, "route");
        assert_eq!(p2.origin_query.as_deref(), Some("Bekasi"));
        assert_eq!(p2.dest_query.as_deref(), Some("Grand Indonesia"));
        assert_eq!(p2.depart_time.as_deref(), Some("07:30"));

        let p3 = parse_trip_intent_fallback(
            "Kartu apa yang bisa dipakai di KRL, MRT, dan TJ?",
            "10:00",
            "weekday",
        );
        assert_eq!(p3.intent_type, "qa");

        let p4 = parse_trip_intent_fallback(
            "starbucks terdekat mrt setiabudi astra",
            "13:45",
            "weekday",
        );
        assert_eq!(p4.intent_type, "explore");
        assert_eq!(p4.origin_query.as_deref(), Some("mrt setiabudi astra"));
        assert_eq!(p4.search_query.as_deref(), Some("starbucks"));

        let p5 = parse_trip_intent_fallback(
            "starbucks near setiabudi astra",
            "13:45",
            "weekday",
        );
        assert_eq!(p5.intent_type, "explore");
        assert_eq!(p5.origin_query.as_deref(), Some("setiabudi astra"));
        assert_eq!(p5.search_query.as_deref(), Some("starbucks"));
    }

    #[test]
    fn fallback_app_qa_returns_relevant_links() {
        let (card_ans, card_links) =
            answer_app_question_fallback("Kartu apa yang bisa dipakai di KRL, MRT, dan TJ?");
        assert!(card_ans.to_lowercase().contains("e-money"));
        assert!(card_links.iter().any(|l| l.href == "/kartu"));

        let (fare_ans, fare_links) =
            answer_app_question_fallback("Cara kerja tarif integrasi Rp10.000?");
        assert!(fare_ans.contains("10.000"));
        assert!(fare_links.iter().any(|l| l.href == "/tarif"));
        assert!(fare_links.iter().any(|l| l.href == "/kalkulator"));
    }

    #[test]
    fn fallback_geocode_rewriter_handles_typos_and_descriptions() {
        let r1 = rewrite_geocode_fallback("stasiun mgri");
        assert!(r1.iter().any(|q| q.contains("Manggarai")));

        let r2 = rewrite_geocode_fallback("gandaria sity");
        assert!(r2.iter().any(|q| q.eq_ignore_ascii_case("Gandaria City")));
    }

    #[test]
    fn fallback_report_classifier_detects_spam_and_corridors() {
        let valid: HashSet<String> = ["TJ_1", "KRL_B", "MRT_NS"]
            .into_iter()
            .map(String::from)
            .collect();
        let spam =
            classify_report_fallback("promo murah slot gacor https://spam.example", None, &valid);
        assert!(spam.is_spam);

        let real = classify_report_fallback(
            "Koridor 1 arah Kota macet parah di sekitar Harmoni",
            None,
            &valid,
        );
        assert!(!real.is_spam);
        assert!(real.line_ids.contains(&"TJ_1".to_string()));
        assert_eq!(real.issue_type, "macet");
    }
}
