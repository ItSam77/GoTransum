use crate::graph::TransitIndex;
use crate::models::PlaceSuggestion;
use crate::router::{format_mode_label, haversine_meters, is_within_service_coverage};
use moka::future::Cache;
use regex::Regex;
use rusqlite::{params, Connection, OpenFlags};
use serde::Deserialize;
use std::collections::HashSet;
use std::path::Path;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::sync::Semaphore;

const PHOTON_BBOX: &str = "106.18,-6.68,107.24,-5.98";
const NOMINATIM_VIEWBOX: &str = "106.18,-5.98,107.24,-6.68";
pub const MAX_GEOCODE_QUERY_CHARS: usize = 120;
pub const MAX_GEOCODE_QUERY_WORDS: usize = 8;
const SQLITE_POOL_SIZE: usize = 4;
const NOMINATIM_MIN_INTERVAL_MS: u64 = 1_100;

pub fn sanitize_query(raw: &str) -> String {
    let truncated: String = raw.trim().chars().take(MAX_GEOCODE_QUERY_CHARS).collect();
    truncated
        .split_whitespace()
        .take(MAX_GEOCODE_QUERY_WORDS)
        .collect::<Vec<_>>()
        .join(" ")
}

fn now_mono_ms() -> u64 {
    static START: OnceLock<Instant> = OnceLock::new();
    let t0 = START.get_or_init(Instant::now);
    t0.elapsed().as_millis() as u64 + NOMINATIM_MIN_INTERVAL_MS
}

static ABBREV_RULES: LazyLock<Vec<(Regex, &'static str)>> = LazyLock::new(|| {
    vec![
        (Regex::new(r"(?i)\buniv\.?\b").unwrap(), "universitas"),
        (Regex::new(r"(?i)\bjln?\.?\b").unwrap(), "jalan"),
        (Regex::new(r"(?i)\bst\.?\b").unwrap(), "stasiun"),
        (Regex::new(r"(?i)\brs\.?\b").unwrap(), "rumah sakit"),
        (Regex::new(r"(?i)\bgd\.?\b").unwrap(), "gedung"),
        (Regex::new(r"(?i)\bgg\.?\b").unwrap(), "gang"),
        (Regex::new(r"(?i)\bkec\.?\b").unwrap(), "kecamatan"),
        (Regex::new(r"(?i)\bkel\.?\b").unwrap(), "kelurahan"),
        (Regex::new(r"(?i)\bperum\.?\b").unwrap(), "perumahan"),
        (Regex::new(r"(?i)\bkomp\.?\b").unwrap(), "komplek"),
        (Regex::new(r"(?i)\bapt\.?\b").unwrap(), "apartemen"),
        (Regex::new(r"(?i)\bkav\.?\b").unwrap(), "kavling"),
        (Regex::new(r"(?i)\b(?:mcd|mekdi|mcdonalds)\b").unwrap(), "McDonald's"),
        (Regex::new(r"(?i)\b(?:sbux|starbak)\b").unwrap(), "Starbucks"),
        (Regex::new(r"(?i)\bbk\b").unwrap(), "Burger King"),
        (Regex::new(r"(?i)\bhokben\b").unwrap(), "HokBen"),
        (Regex::new(r"(?i)\bunpam\b").unwrap(), "Universitas Pamulang"),
        (Regex::new(r"(?i)\bui\b").unwrap(), "Universitas Indonesia"),
        (Regex::new(r"(?i)\bunj\b").unwrap(), "Universitas Negeri Jakarta"),
        (Regex::new(r"(?i)\buin\b").unwrap(), "UIN Syarif Hidayatullah"),
        (Regex::new(r"(?i)\bbinus\b").unwrap(), "Universitas Bina Nusantara"),
        (Regex::new(r"(?i)\buntar\b").unwrap(), "Universitas Tarumanagara"),
        (Regex::new(r"(?i)\bgbk\b").unwrap(), "Gelora Bung Karno"),
        (Regex::new(r"(?i)\btmii\b").unwrap(), "Taman Mini Indonesia Indah"),
        (Regex::new(r"(?i)\bdufan\b").unwrap(), "Dunia Fantasi"),
        (Regex::new(r"(?i)\bsoetta\b").unwrap(), "Bandara Soekarno-Hatta"),
        (Regex::new(r"(?i)\bgi\b").unwrap(), "Grand Indonesia"),
        (Regex::new(r"(?i)\bpi\b").unwrap(), "Plaza Indonesia"),
        (Regex::new(r"(?i)\bcp\b").unwrap(), "Central Park"),
        (Regex::new(r"(?i)\b(?:mta|ta)\b").unwrap(), "Mall Taman Anggrek"),
        (Regex::new(r"(?i)\bmkg\b").unwrap(), "Mall Kelapa Gading"),
        (Regex::new(r"(?i)\bbxc\b").unwrap(), "Bintaro Jaya Xchange"),
        (Regex::new(r"(?i)\bsms\b").unwrap(), "Summarecon Mall Serpong"),
        (Regex::new(r"(?i)\bsmb\b").unwrap(), "Summarecon Mall Bekasi"),
        (Regex::new(r"(?i)\bkuncit\b").unwrap(), "Kuningan City"),
        (Regex::new(r"(?i)\bpim\b").unwrap(), "pondok indah mall"),
        (Regex::new(r"(?i)\bsency\b").unwrap(), "senayan city"),
        (Regex::new(r"(?i)\bkokas\b").unwrap(), "kota kasablanka"),
        (Regex::new(r"(?i)\bgancit\b").unwrap(), "gandaria city"),
    ]
});

pub fn expand_indonesian_query(raw: &str) -> String {
    let mut text = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    for (pat, rep) in ABBREV_RULES.iter() {
        text = pat.replace_all(&text, *rep).into_owned();
    }
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn score_local_name(name_lower: &str, query_variants: &[String]) -> i32 {
    let mut best = 0;

    for q in query_variants {
        if q.is_empty() {
            continue;
        }
        if name_lower.starts_with(q) {
            best = best.max(100);
            continue;
        }
        if name_lower.contains(q) {
            best = best.max(80);
            continue;
        }
        if q.contains(' ') {
            let all_word_prefix = q.split_whitespace().all(|tok| {
                name_lower
                    .split(|c: char| {
                        c.is_whitespace() || matches!(c, '-' | '/' | ',' | '(' | ')' | '.')
                    })
                    .any(|w| !w.is_empty() && w.starts_with(tok))
            });
            if all_word_prefix {
                best = best.max(65);
                continue;
            }
            if q.split_whitespace().all(|tok| name_lower.contains(tok)) {
                best = best.max(50);
            }
        }
    }
    best
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SearchMode {
    Stops,
    Local,
    Full,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum StopModeFilter {
    Any,
    Rail,
    Krl,
    Mrt,
    LrtAny,
    LrtJakarta,
    LrtJabodebek,
    TransJakarta,
    TjBrt,
    TjNonBrt,
    Mikrotrans,
}

fn upgrade_stop_filter(cur: StopModeFilter, next: StopModeFilter) -> StopModeFilter {
    match (cur, next) {
        (StopModeFilter::Any, x) => x,
        (StopModeFilter::Rail | StopModeFilter::TransJakarta, x) if x != StopModeFilter::Any => x,
        (StopModeFilter::LrtAny, StopModeFilter::LrtJakarta | StopModeFilter::LrtJabodebek) => next,
        _ => cur,
    }
}

fn parse_stop_intent(raw: &str) -> (bool, StopModeFilter, String) {
    let cleaned = fold_latin_ascii(raw);
    let tokens: Vec<&str> = cleaned.split_whitespace().collect();
    if tokens.is_empty() {
        return (false, StopModeFilter::Any, String::new());
    }

    let mut matched = false;
    let mut filter = StopModeFilter::Any;
    let mut keep: Vec<&str> = Vec::with_capacity(tokens.len());
    let mut i = 0;

    while i < tokens.len() {
        let t0 = tokens[i];
        let t1 = tokens.get(i + 1).copied();
        let t2 = tokens.get(i + 2).copied();

        if t0 == "halte" && t1 == Some("non") && t2 == Some("brt") {
            matched = true;
            filter = upgrade_stop_filter(filter, StopModeFilter::TjNonBrt);
            i += 3;
            continue;
        }
        if let Some((phrase_len, phrase_filter)) = match (t0, t1) {
            ("halte", Some("brt" | "busway")) => Some((2, StopModeFilter::TjBrt)),
            ("halte", Some("tj" | "transjakarta")) => Some((2, StopModeFilter::TransJakarta)),
            ("halte", Some("jaklingko" | "mikrotrans")) => Some((2, StopModeFilter::Mikrotrans)),
            ("halte", Some("mrt")) => Some((2, StopModeFilter::Mrt)),
            ("halte", Some("krl")) => Some((2, StopModeFilter::Krl)),
            ("halte", Some("lrt")) => Some((2, StopModeFilter::LrtAny)),
            ("bus", Some("stop")) => Some((2, StopModeFilter::TjNonBrt)),
            ("lrt", Some("jakarta" | "jkt")) => Some((2, StopModeFilter::LrtJakarta)),
            ("lrt", Some("jabodebek" | "jb")) => Some((2, StopModeFilter::LrtJabodebek)),
            ("stasiun", Some("krl")) | ("krl", Some("commuter")) => Some((2, StopModeFilter::Krl)),
            ("stasiun", Some("mrt")) => Some((2, StopModeFilter::Mrt)),
            ("stasiun", Some("lrt")) => Some((2, StopModeFilter::LrtAny)),
            _ => None,
        } {
            matched = true;
            filter = upgrade_stop_filter(filter, phrase_filter);
            i += phrase_len;
            continue;
        }

        let single_filter = match t0 {
            "halte" | "hlt" | "transjakarta" | "busway" => Some(StopModeFilter::TransJakarta),
            "stasiun" | "sta" => Some(StopModeFilter::Rail),
            "st" if i == 0 => Some(StopModeFilter::Rail),
            "mrt" => Some(StopModeFilter::Mrt),
            "krl" => Some(StopModeFilter::Krl),
            "lrt" => Some(StopModeFilter::LrtAny),
            "jaklingko" | "mikrotrans" => Some(StopModeFilter::Mikrotrans),
            "tj" if i == 0
                && !matches!(
                    t1,
                    Some("barat" | "priok" | "duren" | "gedong" | "karang" | "rejo")
                ) =>
            {
                Some(StopModeFilter::TransJakarta)
            }
            _ => None,
        };

        if let Some(sf) = single_filter {
            matched = true;
            filter = upgrade_stop_filter(filter, sf);
            i += 1;
            continue;
        }

        keep.push(t0);
        i += 1;
    }

    (matched, filter, keep.join(" "))
}

pub fn is_stop_intent_query(raw: &str) -> bool {
    parse_stop_intent(raw).0
}

fn matches_stop_filter(s: &crate::models::Stop, filter: StopModeFilter) -> bool {
    let st = s.stop_type.as_deref();
    match filter {
        StopModeFilter::Any => true,
        StopModeFilter::Rail => matches!(s.mode.as_str(), "krl" | "mrt" | "lrt_jakarta" | "lrt_jabodebek"),
        StopModeFilter::Krl => s.mode == "krl",
        StopModeFilter::Mrt => s.mode == "mrt",
        StopModeFilter::LrtAny => matches!(s.mode.as_str(), "lrt_jakarta" | "lrt_jabodebek"),
        StopModeFilter::LrtJakarta => s.mode == "lrt_jakarta",
        StopModeFilter::LrtJabodebek => s.mode == "lrt_jabodebek",
        StopModeFilter::TransJakarta => matches!(s.mode.as_str(), "tj" | "tj_non_brt"),
        StopModeFilter::TjBrt => s.mode == "tj" && st != Some("non_brt"),
        StopModeFilter::TjNonBrt => s.mode == "tj_non_brt" || st == Some("non_brt"),
        StopModeFilter::Mikrotrans => s.mode == "mikrotrans",
    }
}

fn stop_to_suggestion(s: &crate::models::Stop, index: &TransitIndex) -> PlaceSuggestion {
    let st_label = match s.stop_type.as_deref() {
        Some("rail") => "Stasiun Rel",
        Some("non_brt") => "Bus Stop Non-BRT",
        Some("mikrotrans") => "Pemberhentian JakLingko",
        _ => "Halte BRT",
    };
    let summary = index.serving_codes_summary(&s.id, 6);
    let sublabel = if summary.is_empty() {
        format!("{} · {st_label}", format_mode_label(&s.mode))
    } else {
        format!("{} · {st_label} · Melayani: {summary}", format_mode_label(&s.mode))
    };
    PlaceSuggestion {
        label: s.name.clone(),
        sublabel,
        lat: s.lat,
        lon: s.lon,
        source: "stop".to_string(),
        stop_id: Some(s.id.clone()),
    }
}

fn stop_tier_boost(s: &crate::models::Stop, index: &TransitIndex) -> i32 {
    let type_boost = match s.stop_type.as_deref() {
        Some("rail") => 14,
        Some("non_brt") => 6,
        Some("mikrotrans") => 2,
        _ => 12, // BRT
    };
    let line_count = index
        .stop_to_line_dirs
        .get(&s.id)
        .map(|set| set.len() as i32)
        .unwrap_or(0);
    type_boost + line_count.min(8)
}

pub fn search_stops_only(
    query: &str,
    index: &TransitIndex,
    limit: usize,
) -> Vec<PlaceSuggestion> {
    let raw_trimmed = query.trim();
    if raw_trimmed.is_empty() {
        return vec![];
    }

    let (is_intent, mode_filter, remainder) = parse_stop_intent(raw_trimmed);
    let effective = if is_intent {
        remainder.as_str()
    } else {
        raw_trimmed
    };

    let effective_clean = fold_latin_ascii(effective)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");

    if !is_intent && effective_clean.len() < 2 {
        return vec![];
    }

    let variants: Vec<String> = if effective_clean.is_empty() {
        vec![]
    } else {
        let expanded = fold_latin_ascii(&expand_indonesian_query(&effective_clean))
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        if !expanded.is_empty() && expanded != effective_clean {
            vec![expanded, effective_clean]
        } else {
            vec![effective_clean]
        }
    };

    let mut primary: Vec<(i32, PlaceSuggestion)> = Vec::new();
    let mut fallback: Vec<(i32, PlaceSuggestion)> = Vec::new();

    for (i, s) in index.stops.iter().enumerate() {
        let matches_mode = matches_stop_filter(s, mode_filter);
        let boost = stop_tier_boost(s, index);

        if variants.is_empty() {
            if matches_mode {
                primary.push((boost, stop_to_suggestion(s, index)));
            }
            continue;
        }

        let norm_name = match index.stop_norm_names.get(i) {
            Some(n) => n.as_str(),
            None => continue,
        };
        let sc = score_local_name(norm_name, &variants);
        if sc <= 0 {
            continue;
        }
        let suggestion = stop_to_suggestion(s, index);
        if matches_mode {
            primary.push((sc + boost, suggestion));
        } else if mode_filter != StopModeFilter::Any {
            fallback.push((sc + boost, suggestion));
        }
    }

    primary.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.label.cmp(&b.1.label)));
    fallback.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.label.cmp(&b.1.label)));

    let chosen = if !primary.is_empty() { primary } else { fallback };
    let mut out: Vec<PlaceSuggestion> = Vec::new();
    for (_, item) in chosen {
        let item_label = norm_text(&item.label);
        let item_sub = norm_text(&item.sublabel);
        let dup = out.iter().any(|x| {
            let same_meta = norm_text(&x.label) == item_label && norm_text(&x.sublabel) == item_sub;
            let same_spot_same_mode = (x.lat - item.lat).abs() < 0.0004
                && (x.lon - item.lon).abs() < 0.0004
                && norm_text(&x.sublabel) == item_sub;
            same_meta || same_spot_same_mode
        });
        if !dup {
            out.push(item);
            if out.len() >= limit {
                break;
            }
        }
    }
    out
}

pub fn search_local_places(
    query: &str,
    index: &TransitIndex,
    limit: usize,
) -> Vec<PlaceSuggestion> {
    let raw_lower = fold_latin_ascii(query)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let expanded_lower = fold_latin_ascii(&expand_indonesian_query(query))
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if raw_lower.is_empty() || (raw_lower.len() < 2 && expanded_lower.len() < 2) {
        return vec![];
    }

    let variants = if !expanded_lower.is_empty() && expanded_lower != raw_lower {
        vec![expanded_lower, raw_lower]
    } else {
        vec![raw_lower]
    };

    let mut scored: Vec<(i32, PlaceSuggestion)> = Vec::new();
    for (i, s) in index.stops.iter().enumerate() {
        let norm_name = match index.stop_norm_names.get(i) {
            Some(n) => n.as_str(),
            None => continue,
        };
        let sc = score_local_name(norm_name, &variants);
        if sc <= 0 {
            continue;
        }
        let boost = if s.stop_type.as_deref() == Some("mikrotrans") {
            4
        } else {
            6
        };
        scored.push((sc + boost, stop_to_suggestion(s, index)));
    }

    for (i, p) in index.pois.iter().enumerate() {
        let norm_name = match index.poi_norm_names.get(i) {
            Some(n) => n.as_str(),
            None => continue,
        };
        let sc = score_local_name(norm_name, &variants);
        if sc <= 0 {
            continue;
        }
        scored.push((
            sc,
            PlaceSuggestion {
                label: p.poi.name.clone(),
                sublabel: format!("Tempat DKI ({})", p.poi.category),
                lat: p.poi.lat,
                lon: p.poi.lon,
                source: "poi".to_string(),
                stop_id: None,
            },
        ));
    }

    scored.sort_by(|a, b| b.0.cmp(&a.0));

    let mut out: Vec<PlaceSuggestion> = Vec::new();
    for (_, item) in scored {
        let dup = out.iter().any(|x| {
            (x.lat - item.lat).abs() < 0.0004
                && (x.lon - item.lon).abs() < 0.0004
                && x.sublabel == item.sublabel
        });
        if !dup {
            out.push(item);
            if out.len() >= limit {
                break;
            }
        }
    }
    out
}

fn fold_latin_ascii(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for c in raw.to_lowercase().chars() {
        match c {
            'æ' | 'ǽ' => out.push_str("ae"),
            'œ' => out.push_str("oe"),
            'á' | 'à' | 'â' | 'ä' | 'ã' | 'å' | 'ā' => out.push('a'),
            'é' | 'è' | 'ê' | 'ë' | 'ē' => out.push('e'),
            'í' | 'ì' | 'î' | 'ï' | 'ī' => out.push('i'),
            'ó' | 'ò' | 'ô' | 'ö' | 'õ' | 'ø' | 'ō' => out.push('o'),
            'ú' | 'ù' | 'û' | 'ü' | 'ū' => out.push('u'),
            'ñ' => out.push('n'),
            'ç' => out.push('c'),
            _ if c.is_ascii_alphanumeric() => out.push(c),
            _ => out.push(' '),
        }
    }
    out
}

pub(crate) fn norm_text(raw: &str) -> String {
    fold_latin_ascii(raw)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn norm_place_label(raw: &str) -> String {
    let head = raw.split(',').next().unwrap_or(raw);
    norm_text(head)
}

pub fn merge_place_results(
    remote: Vec<PlaceSuggestion>,
    local: Vec<PlaceSuggestion>,
    limit: usize,
) -> Vec<PlaceSuggestion> {
    let mut combined: Vec<PlaceSuggestion> = Vec::new();
    let push_unique = |item: PlaceSuggestion, dest: &mut Vec<PlaceSuggestion>| {
        let item_label = norm_text(&item.label);
        let item_sublabel = norm_text(&item.sublabel);
        let dup = dest.iter().any(|x| {
            ((x.lat - item.lat).abs() < 0.0005 && (x.lon - item.lon).abs() < 0.0005)
                || (norm_text(&x.label) == item_label && norm_text(&x.sublabel) == item_sublabel)
        });
        if !dup {
            dest.push(item);
        }
    };

    let remote_labels: HashSet<String> = remote
        .iter()
        .map(|item| norm_place_label(&item.label))
        .filter(|s| !s.is_empty())
        .collect();

    let mut top_stops_pois: Vec<PlaceSuggestion> = Vec::new();
    let mut other_verified_local: Vec<PlaceSuggestion> = Vec::new();
    let mut overture_local: Vec<PlaceSuggestion> = Vec::new();

    for item in local {
        let src = item.source.as_str();
        if src == "overture_place" || src == "overture_address" {
            overture_local.push(item);
        } else if (src == "stop" || src == "poi") && top_stops_pois.len() < 2 {
            top_stops_pois.push(item);
        } else {
            other_verified_local.push(item);
        }
    }

    for item in top_stops_pois {
        push_unique(item, &mut combined);
    }
    for item in remote {
        push_unique(item, &mut combined);
    }
    for item in other_verified_local {
        push_unique(item, &mut combined);
    }
    for item in overture_local {
        let nl = norm_place_label(&item.label);
        if !nl.is_empty() && remote_labels.contains(&nl) {
            continue;
        }
        push_unique(item, &mut combined);
    }

    combined.truncate(limit);
    combined
}

struct SqliteReadPool {
    conns: Vec<Mutex<Connection>>,
    next: AtomicUsize,
}

impl SqliteReadPool {
    fn open(db_path: &Path) -> Option<(Self, usize)> {
        if !db_path.is_file() {
            return None;
        }
        let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
        let mut conns = Vec::with_capacity(SQLITE_POOL_SIZE);
        let mut count = 0usize;
        for i in 0..SQLITE_POOL_SIZE {
            let conn = match Connection::open_with_flags(db_path, flags) {
                Ok(c) => c,
                Err(err) => {
                    if i == 0 {
                        tracing::warn!("Gagal membuka {}: {err}", db_path.display());
                        return None;
                    }
                    break;
                }
            };
            let _ = conn.execute_batch(
                "PRAGMA cache_size = -16000; PRAGMA temp_store = MEMORY; PRAGMA mmap_size = 134217728;",
            );
            if i == 0 {
                count = conn
                    .query_row(
                        "SELECT value FROM meta WHERE key = 'total_count' LIMIT 1",
                        [],
                        |row| row.get::<_, String>(0),
                    )
                    .ok()
                    .and_then(|s| s.parse::<usize>().ok())
                    .or_else(|| {
                        conn.query_row("SELECT COUNT(*) FROM places", [], |row| {
                            row.get::<_, i64>(0)
                        })
                        .ok()
                        .map(|v| v.max(0) as usize)
                    })
                    .unwrap_or(0);
            }
            conns.push(Mutex::new(conn));
        }
        if conns.is_empty() {
            return None;
        }
        Some((
            Self {
                conns,
                next: AtomicUsize::new(0),
            },
            count,
        ))
    }

    fn with_conn<T>(&self, f: impl FnOnce(&Connection) -> T) -> Option<T> {
        let len = self.conns.len();
        if len == 0 {
            return None;
        }
        let start = self.next.fetch_add(1, Ordering::Relaxed) % len;
        for offset in 0..len {
            let idx = (start + offset) % len;
            if let Ok(guard) = self.conns[idx].try_lock() {
                return Some(f(&guard));
            }
        }
        self.conns[start].lock().ok().map(|guard| f(&guard))
    }
}

fn build_fts_query(raw: &str) -> Option<String> {
    let cleaned: String = raw
        .to_lowercase()
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect();
    let tokens: Vec<&str> = cleaned
        .split_whitespace()
        .filter(|t| t.len() >= 2)
        .take(6)
        .collect();
    if tokens.is_empty() {
        return None;
    }
    Some(
        tokens
            .into_iter()
            .map(|t| format!("{t}*"))
            .collect::<Vec<_>>()
            .join(" AND "),
    )
}

#[derive(Clone)]
pub struct GeocodeService {
    client: reqwest::Client,
    local_cache: Cache<String, (Vec<PlaceSuggestion>, bool)>,
    remote_cache: Cache<String, Vec<PlaceSuggestion>>,
    reverse_cache: Cache<String, String>,
    places_pool: Option<Arc<SqliteReadPool>>,
    places_count: usize,
    nominatim_last_ms: Arc<AtomicU64>,
    remote_semaphore: Arc<Semaphore>,
}

impl Default for GeocodeService {
    fn default() -> Self {
        Self::new()
    }
}

impl GeocodeService {
    pub fn new() -> Self {
        for candidate in [
            Path::new("data/build/places_index.db"),
            Path::new("../../data/build/places_index.db"),
        ] {
            if candidate.is_file() {
                if let Some(dir) = candidate.parent() {
                    return Self::new_with_data_dir(dir);
                }
            }
        }
        Self::new_without_db()
    }

    pub fn new_with_data_dir(data_dir: &Path) -> Self {
        let mut svc = Self::new_without_db();
        let db_path = data_dir.join("places_index.db");
        if let Some((pool, count)) = SqliteReadPool::open(&db_path) {
            tracing::info!(
                "Indeks alamat FTS5 aktif: {} lokasi ({} koneksi) dari {}",
                count,
                pool.conns.len(),
                db_path.display()
            );
            svc.places_pool = Some(Arc::new(pool));
            svc.places_count = count;
        }
        svc
    }

    fn new_without_db() -> Self {
        let client = reqwest::Client::builder()
            .user_agent("JakartaTransitGuide/2.0 (transit-wayfinding)")
            .local_address(std::net::IpAddr::V4(std::net::Ipv4Addr::UNSPECIFIED))
            .connect_timeout(Duration::from_secs(2))
            .pool_max_idle_per_host(8)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            client,
            local_cache: Cache::builder()
                .max_capacity(4_000)
                .time_to_live(Duration::from_secs(3600))
                .build(),
            remote_cache: Cache::builder()
                .max_capacity(5_000)
                .time_to_live(Duration::from_secs(24 * 3600))
                .build(),
            reverse_cache: Cache::builder()
                .max_capacity(5_000)
                .time_to_live(Duration::from_secs(24 * 3600))
                .build(),
            places_pool: None,
            places_count: 0,
            nominatim_last_ms: Arc::new(AtomicU64::new(0)),
            remote_semaphore: Arc::new(Semaphore::new(8)),
        }
    }

    fn try_acquire_nominatim_slot(&self) -> bool {
        let now = now_mono_ms();
        loop {
            let prev = self.nominatim_last_ms.load(Ordering::Acquire);
            if now.saturating_sub(prev) < NOMINATIM_MIN_INTERVAL_MS {
                return false;
            }
            if self
                .nominatim_last_ms
                .compare_exchange_weak(prev, now, Ordering::AcqRel, Ordering::Acquire)
                .is_ok()
            {
                return true;
            }
        }
    }

    pub fn places_count(&self) -> usize {
        self.places_count
    }

    pub fn search_places_db(
        &self,
        query: &str,
        index: &TransitIndex,
        limit: usize,
    ) -> Vec<PlaceSuggestion> {
        let pool = match self.places_pool {
            Some(ref p) => p,
            None => return vec![],
        };
        let clean_q = sanitize_query(query);
        if clean_q.len() < 2 {
            return vec![];
        }
        let expanded = expand_indonesian_query(&clean_q);
        // Skip expensive FTS5 full-prefix scans for raw 2-character queries
        // (abbreviations like "ui" / "gi" expand to >= 3 chars and still hit FTS5).
        if expanded.chars().count() < 3 {
            return vec![];
        }
        let mut fts_queries = Vec::new();
        if let Some(fq) = build_fts_query(&expanded) {
            fts_queries.push((fq, expanded.to_lowercase()));
        }
        if expanded.to_lowercase() != clean_q.to_lowercase() {
            if let Some(rq) = build_fts_query(&clean_q) {
                if !fts_queries.iter().any(|(q, _)| q == &rq) {
                    fts_queries.push((rq, clean_q.to_lowercase()));
                }
            }
        }
        if fts_queries.is_empty() {
            return vec![];
        }

        let fetch_limit = (limit * 3).max(15) as i64;
        let sql = "
            WITH cand AS (
                SELECT rowid, bm25(places_fts, 10.0, 4.0, 1.0) AS bscore
                FROM places_fts
                WHERE places_fts MATCH ?1
                LIMIT 800
            )
            SELECT p.name, p.area, p.category, p.source, p.lat, p.lon
            FROM cand c
            JOIN places p ON p.id = c.rowid
            WHERE p.source != 'overture_place'
            ORDER BY (
                CASE
                    WHEN lower(p.name) = ?2 THEN 200.0
                    WHEN lower(p.name) LIKE ?3 THEN 120.0
                    ELSE 0.0
                END + CASE
                    WHEN p.source IN ('osm_building', 'osm_street', 'overture_division') THEN 10.0
                    ELSE 0.0
                END + p.rank - c.bscore * 4.0
            ) DESC
            LIMIT ?4
        ";

        pool.with_conn(|conn| {
            let mut stmt = match conn.prepare_cached(sql) {
                Ok(s) => s,
                Err(_) => return vec![],
            };

            let mut out: Vec<PlaceSuggestion> = Vec::new();
            for (fts_q, q_lower) in fts_queries {
                if out.len() >= limit {
                    break;
                }
                let prefix_like = format!("{q_lower}%");
                let rows =
                    match stmt.query_map(params![fts_q, q_lower, prefix_like, fetch_limit], |row| {
                        let name: String = row.get(0)?;
                        let area: String = row.get(1)?;
                        let category: String = row.get(2)?;
                        let source: String = row.get(3)?;
                        let lat: f64 = row.get(4)?;
                        let lon: f64 = row.get(5)?;
                        Ok((name, area, category, source, lat, lon))
                    }) {
                        Ok(r) => r,
                        Err(_) => continue,
                    };

                for rec in rows.flatten() {
                    let (name, area, category, source, lat, lon) = rec;
                    if !is_within_service_coverage(index, lat, lon) {
                        continue;
                    }
                    let dup = out
                        .iter()
                        .any(|x| (x.lat - lat).abs() < 0.0004 && (x.lon - lon).abs() < 0.0004);
                    if dup {
                        continue;
                    }
                    let sublabel = if area.trim().is_empty() {
                        category
                    } else {
                        format!("{category} · {area}")
                    };
                    out.push(PlaceSuggestion {
                        label: name,
                        sublabel,
                        lat,
                        lon,
                        source,
                        stop_id: None,
                    });
                    if out.len() >= limit {
                        break;
                    }
                }
            }
            out
        })
        .unwrap_or_default()
    }

    pub fn search_places_near(
        &self,
        query: &str,
        index: &TransitIndex,
        anchor_lat: f64,
        anchor_lon: f64,
        limit: usize,
    ) -> Vec<(PlaceSuggestion, u32)> {
        let clean_q = sanitize_query(query);
        if clean_q.len() < 2 {
            return vec![];
        }
        let expanded = expand_indonesian_query(&clean_q);
        let q_variants = [expanded.to_lowercase(), clean_q.to_lowercase()];
        let primary_tokens: Vec<&str> = q_variants[0].split_whitespace().collect();
        let raw_tokens: Vec<&str> = q_variants[1].split_whitespace().collect();

        let mut candidates: Vec<(PlaceSuggestion, u32)> = Vec::new();
        let push_dedup = |item: PlaceSuggestion, dist_m: u32, dest: &mut Vec<(PlaceSuggestion, u32)>| {
            if let Some(pos) = dest
                .iter()
                .position(|(ex, _)| haversine_meters(ex.lat, ex.lon, item.lat, item.lon) < 80.0)
            {
                let ex_is_poi = dest[pos].0.source == "poi";
                let new_is_poi = item.source == "poi";
                if (new_is_poi && !ex_is_poi)
                    || (new_is_poi == ex_is_poi && item.sublabel.len() > dest[pos].0.sublabel.len())
                {
                    dest[pos] = (item, dist_m);
                }
                return;
            }
            dest.push((item, dist_m));
        };

        for parsed_poi in &index.pois {
            let poi = &parsed_poi.poi;
            let nl = poi.name.to_lowercase();
            let matched = (!primary_tokens.is_empty() && primary_tokens.iter().all(|t| nl.contains(t)))
                || (!raw_tokens.is_empty() && raw_tokens.iter().all(|t| nl.contains(t)));
            if !matched || !is_within_service_coverage(index, poi.lat, poi.lon) {
                continue;
            }
            let dist_m = haversine_meters(anchor_lat, anchor_lon, poi.lat, poi.lon).round() as u32;
            push_dedup(
                PlaceSuggestion {
                    label: poi.name.clone(),
                    sublabel: format!("Tempat DKI ({})", poi.category),
                    lat: poi.lat,
                    lon: poi.lon,
                    source: "poi".to_string(),
                    stop_id: None,
                },
                dist_m,
                &mut candidates,
            );
        }

        if let Some(ref pool) = self.places_pool {
            let mut fts_queries = Vec::new();
            if let Some(fq) = build_fts_query(&expanded) {
                fts_queries.push(fq);
            }
            if expanded.to_lowercase() != clean_q.to_lowercase() {
                if let Some(rq) = build_fts_query(&clean_q) {
                    if !fts_queries.contains(&rq) {
                        fts_queries.push(rq);
                    }
                }
            }

            let sql = "
                SELECT p.name, p.area, p.category, p.source, p.lat, p.lon
                FROM places_fts f
                JOIN places p ON p.id = f.rowid
                WHERE places_fts MATCH ?1
                ORDER BY ((p.lat - ?2) * (p.lat - ?2) + (p.lon - ?3) * (p.lon - ?3)) ASC
                LIMIT 60
            ";

            let db_hits: Vec<(PlaceSuggestion, u32)> = pool
                .with_conn(|conn| {
                    let mut stmt = match conn.prepare_cached(sql) {
                        Ok(s) => s,
                        Err(_) => return vec![],
                    };
                    let mut out = Vec::new();
                    for fq in fts_queries {
                        let rows = match stmt.query_map(params![fq, anchor_lat, anchor_lon], |row| {
                            let name: String = row.get(0)?;
                            let area: String = row.get(1)?;
                            let category: String = row.get(2)?;
                            let source: String = row.get(3)?;
                            let lat: f64 = row.get(4)?;
                            let lon: f64 = row.get(5)?;
                            Ok((name, area, category, source, lat, lon))
                        }) {
                            Ok(r) => r,
                            Err(_) => continue,
                        };
                        for (name, area, category, source, lat, lon) in rows.flatten() {
                            if !is_within_service_coverage(index, lat, lon) {
                                continue;
                            }
                            let dist_m =
                                haversine_meters(anchor_lat, anchor_lon, lat, lon).round() as u32;
                            let sublabel = if area.trim().is_empty() {
                                category
                            } else {
                                format!("{category} · {area}")
                            };
                            out.push((
                                PlaceSuggestion {
                                    label: name,
                                    sublabel,
                                    lat,
                                    lon,
                                    source,
                                    stop_id: None,
                                },
                                dist_m,
                            ));
                        }
                    }
                    out
                })
                .unwrap_or_default();

            for (item, dist_m) in db_hits {
                push_dedup(item, dist_m, &mut candidates);
            }
        }

        candidates.sort_by_key(|(_, dist_m)| *dist_m);
        candidates.truncate(limit);
        candidates
    }

    fn local_cache_key(clean_q: &str, mode: SearchMode) -> String {
        let tag = match mode {
            SearchMode::Stops => "s",
            SearchMode::Local => "l",
            SearchMode::Full => "f",
        };
        format!("{tag}|{}", clean_q.to_lowercase())
    }

    pub async fn get_cached_local(
        &self,
        clean_q: &str,
        mode: SearchMode,
    ) -> Option<(Vec<PlaceSuggestion>, bool)> {
        self.local_cache
            .get(&Self::local_cache_key(clean_q, mode))
            .await
    }

    pub async fn put_cached_local(
        &self,
        clean_q: &str,
        mode: SearchMode,
        hits: Vec<PlaceSuggestion>,
        skip_remote: bool,
    ) {
        self.local_cache
            .insert(Self::local_cache_key(clean_q, mode), (hits, skip_remote))
            .await;
    }

    pub fn search_local_sync(
        &self,
        clean_q: &str,
        index: &TransitIndex,
        mode: SearchMode,
    ) -> (Vec<PlaceSuggestion>, bool) {
        if clean_q.is_empty() {
            return (vec![], true);
        }

        if mode == SearchMode::Stops {
            return (search_stops_only(clean_q, index, 12), true);
        }

        if is_stop_intent_query(clean_q) {
            let stop_hits = search_stops_only(clean_q, index, 12);
            if !stop_hits.is_empty() {
                return (stop_hits, true);
            }
        }

        let local_only = mode == SearchMode::Local;
        let curated_local = search_local_places(clean_q, index, 6);
        let fts_hits = self.search_places_db(clean_q, index, 12);

        let mut local: Vec<PlaceSuggestion> = Vec::new();
        let push_local = |item: PlaceSuggestion, dest: &mut Vec<PlaceSuggestion>| {
            let dup = dest
                .iter()
                .any(|x| (x.lat - item.lat).abs() < 0.0004 && (x.lon - item.lon).abs() < 0.0004);
            if !dup {
                dest.push(item);
            }
        };

        // Keep top matching stops accessible while surfacing deep addresses/places right alongside
        for item in curated_local.iter().take(4) {
            push_local(item.clone(), &mut local);
        }
        for item in fts_hits {
            push_local(item, &mut local);
        }
        for item in curated_local.into_iter().skip(4) {
            push_local(item, &mut local);
        }
        local.truncate(if local_only { 12 } else { 8 });
        (local, local_only)
    }

    pub async fn finalize_full_search(
        &self,
        clean_q: &str,
        index: &TransitIndex,
        local: Vec<PlaceSuggestion>,
    ) -> (Vec<PlaceSuggestion>, bool) {
        let (remote, offline_fallback) = self.search_remote(clean_q).await;
        let scoped_remote: Vec<PlaceSuggestion> = remote
            .into_iter()
            .filter(|item| is_within_service_coverage(index, item.lat, item.lon))
            .collect();
        (merge_place_results(scoped_remote, local, 12), offline_fallback)
    }

    pub async fn search_places(
        &self,
        query: &str,
        index: &TransitIndex,
        local_only: bool,
    ) -> (Vec<PlaceSuggestion>, bool) {
        let mode = if local_only {
            SearchMode::Local
        } else {
            SearchMode::Full
        };
        self.search_places_with_mode(query, index, mode).await
    }

    pub async fn search_places_with_mode(
        &self,
        query: &str,
        index: &TransitIndex,
        mode: SearchMode,
    ) -> (Vec<PlaceSuggestion>, bool) {
        let clean_q = sanitize_query(query);
        if clean_q.is_empty() {
            return (vec![], false);
        }

        let (local, skip_remote) = if let Some(cached) = self.get_cached_local(&clean_q, mode).await
        {
            cached
        } else {
            let res = self.search_local_sync(&clean_q, index, mode);
            self.put_cached_local(&clean_q, mode, res.0.clone(), res.1)
                .await;
            res
        };

        if skip_remote {
            return (local, false);
        }
        self.finalize_full_search(&clean_q, index, local).await
    }

    async fn search_remote(&self, query: &str) -> (Vec<PlaceSuggestion>, bool) {
        let expanded = expand_indonesian_query(query);
        if expanded.len() < 2 {
            return (vec![], false);
        }
        let cache_key = expanded.to_lowercase();
        if let Some(hit) = self.remote_cache.get(&cache_key).await {
            return (hit, false);
        }

        let (ph_res, nom_res) = tokio::join!(
            self.query_photon(&expanded),
            self.query_nominatim(&expanded)
        );

        let mut results = Vec::new();
        let mut had_success = false;
        let push_remote = |item: PlaceSuggestion, dest: &mut Vec<PlaceSuggestion>| {
            let dup = dest
                .iter()
                .any(|x| (x.lat - item.lat).abs() < 0.0005 && (x.lon - item.lon).abs() < 0.0005);
            if !dup {
                dest.push(item);
            }
        };

        if let Ok(ph) = ph_res {
            had_success = true;
            for item in ph {
                push_remote(item, &mut results);
            }
        }
        if let Ok(nom) = nom_res {
            had_success = true;
            for item in nom {
                push_remote(item, &mut results);
            }
        }
        results.truncate(8);

        let offline_fallback = !had_success;
        if had_success && !results.is_empty() {
            self.remote_cache.insert(cache_key, results.clone()).await;
        }

        (results, offline_fallback)
    }

    async fn query_nominatim(&self, q: &str) -> Result<Vec<PlaceSuggestion>, ()> {
        if !self.try_acquire_nominatim_slot() {
            return Err(());
        }
        let resp = self
            .client
            .get("https://nominatim.openstreetmap.org/search")
            .query(&[
                ("format", "json"),
                ("limit", "6"),
                ("countrycodes", "id"),
                ("viewbox", NOMINATIM_VIEWBOX),
                ("bounded", "1"),
                ("accept-language", "id"),
                ("q", q),
            ])
            .timeout(Duration::from_millis(2000))
            .send()
            .await
            .map_err(|_| ())?;
        if !resp.status().is_success() {
            return Err(());
        }
        let items: Vec<NominatimItem> = resp.json().await.map_err(|_| ())?;
        Ok(items
            .into_iter()
            .filter_map(|it| {
                let lat: f64 = it.lat.parse().ok()?;
                let lon: f64 = it.lon.parse().ok()?;
                let parts: Vec<&str> = it
                    .display_name
                    .split(',')
                    .map(|x| x.trim())
                    .filter(|x| !x.is_empty())
                    .collect();
                let label = if parts.is_empty() {
                    q.to_string()
                } else {
                    parts[..parts.len().min(2)].join(", ")
                };
                let sub = if parts.len() > 2 {
                    parts[2..parts.len().min(5)].join(", ")
                } else {
                    "Jabodetabek".to_string()
                };
                Some(PlaceSuggestion {
                    label,
                    sublabel: format!("{sub} (Alamat OSM)"),
                    lat,
                    lon,
                    source: "osm_address".to_string(),
                    stop_id: None,
                })
            })
            .collect())
    }

    async fn query_photon(&self, q: &str) -> Result<Vec<PlaceSuggestion>, ()> {
        let Ok(_permit) = self.remote_semaphore.try_acquire() else {
            return Err(());
        };
        let resp = self
            .client
            .get("https://photon.komoot.io/api/")
            .query(&[
                ("q", q),
                ("lat", "-6.2088"),
                ("lon", "106.8456"),
                ("limit", "6"),
                ("bbox", PHOTON_BBOX),
            ])
            .timeout(Duration::from_millis(1800))
            .send()
            .await
            .map_err(|_| ())?;
        if !resp.status().is_success() {
            return Err(());
        }
        let data: PhotonResp = resp.json().await.map_err(|_| ())?;
        Ok(data
            .features
            .into_iter()
            .filter_map(format_photon_feature)
            .filter(|it| is_relevant_photon_result(it, q))
            .collect())
    }

    pub async fn reverse_geocode(&self, lat: f64, lon: f64) -> String {
        let cache_key = format!("{:.5},{:.5}", lat, lon);
        if let Some(hit) = self.reverse_cache.get(&cache_key).await {
            return hit;
        }
        let fallback = format!("Pin ({:.4}, {:.4})", lat, lon);
        if !self.try_acquire_nominatim_slot() {
            return fallback;
        }

        if let Ok(resp) = self
            .client
            .get("https://nominatim.openstreetmap.org/reverse")
            .query(&[
                ("format", "json"),
                ("lat", &lat.to_string()),
                ("lon", &lon.to_string()),
                ("zoom", "17"),
                ("accept-language", "id"),
            ])
            .timeout(Duration::from_millis(3000))
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(data) = resp.json::<NominatimReverse>().await {
                    let addr = data.address.unwrap_or_default();
                    let road = addr
                        .road
                        .clone()
                        .or_else(|| addr.pedestrian.clone())
                        .or_else(|| addr.neighbourhood.clone())
                        .or_else(|| addr.suburb.clone())
                        .or_else(|| addr.village.clone());
                    let area = addr
                        .suburb
                        .or(addr.city_district)
                        .or(addr.city)
                        .or(addr.county);
                    let picked = match (road, area) {
                        (Some(r), Some(a)) if r != a => Some(format!("{r}, {a}")),
                        (Some(r), _) => Some(r),
                        _ => data.display_name.map(|dn| {
                            dn.split(',')
                                .take(2)
                                .map(|s| s.trim())
                                .collect::<Vec<_>>()
                                .join(", ")
                        }),
                    };
                    if let Some(res) = picked.filter(|s| !s.is_empty()) {
                        self.reverse_cache.insert(cache_key, res.clone()).await;
                        return res;
                    }
                }
            }
        }

        if let Ok(resp) = self
            .client
            .get("https://photon.komoot.io/reverse")
            .query(&[("lat", &lat.to_string()), ("lon", &lon.to_string())])
            .timeout(Duration::from_millis(2500))
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(data) = resp.json::<PhotonResp>().await {
                    if let Some(first) = data.features.into_iter().next() {
                        if let Some(fmt) = format_photon_feature(first) {
                            self.reverse_cache.insert(cache_key, fmt.label.clone()).await;
                            return fmt.label;
                        }
                    }
                }
            }
        }

        fallback
    }
}

fn format_photon_feature(feat: PhotonFeature) -> Option<PlaceSuggestion> {
    let coords = feat.geometry?.coordinates;
    if coords.len() < 2 || !coords[0].is_finite() || !coords[1].is_finite() {
        return None;
    }
    let lon = coords[0];
    let lat = coords[1];
    let p = feat.properties.unwrap_or_default();
    let primary = p
        .name
        .or_else(|| p.street.clone())
        .or_else(|| p.district.clone())
        .or_else(|| p.locality.clone())
        .unwrap_or_else(|| "Lokasi".to_string());

    let mut sub_parts = Vec::new();
    if let Some(st) = p.street {
        if st != primary {
            sub_parts.push(st);
        }
    }
    if let Some(d) = p.district.or(p.locality) {
        sub_parts.push(d);
    }
    if let Some(c) = p.city.or(p.county) {
        sub_parts.push(c);
    }
    if let Some(s) = p.state {
        sub_parts.push(s);
    }
    sub_parts.truncate(3);
    let sublabel = if sub_parts.is_empty() {
        "Alamat OpenStreetMap".to_string()
    } else {
        format!("{} (Alamat OSM)", sub_parts.join(", "))
    };
    Some(PlaceSuggestion {
        label: primary,
        sublabel,
        lat,
        lon,
        source: "osm_address".to_string(),
        stop_id: None,
    })
}

pub fn is_relevant_photon_result(item: &PlaceSuggestion, expanded_query: &str) -> bool {
    let haystack = fold_latin_ascii(&format!("{} {}", item.label, item.sublabel));
    let q_clean = fold_latin_ascii(expanded_query);
    let q_tokens: Vec<&str> = q_clean.split_whitespace().filter(|t| t.len() >= 2).collect();
    if q_tokens.is_empty() {
        return true;
    }
    let matched_count = q_tokens.iter().filter(|tok| haystack.contains(**tok)).count();
    let first_matched = haystack.contains(q_tokens[0]);
    if q_tokens.len() >= 2 && matched_count < 2 && !first_matched {
        return false;
    }
    first_matched || matched_count * 5 >= q_tokens.len() * 3
}

#[derive(Deserialize)]
struct NominatimItem {
    lat: String,
    lon: String,
    #[serde(default)]
    display_name: String,
}

#[derive(Deserialize)]
struct NominatimReverse {
    display_name: Option<String>,
    address: Option<NominatimAddr>,
}

#[derive(Default, Deserialize)]
struct NominatimAddr {
    road: Option<String>,
    pedestrian: Option<String>,
    neighbourhood: Option<String>,
    suburb: Option<String>,
    village: Option<String>,
    city_district: Option<String>,
    city: Option<String>,
    county: Option<String>,
}

#[derive(Deserialize)]
struct PhotonResp {
    #[serde(default)]
    features: Vec<PhotonFeature>,
}

#[derive(Deserialize)]
struct PhotonFeature {
    geometry: Option<PhotonGeom>,
    properties: Option<PhotonProps>,
}

#[derive(Deserialize)]
struct PhotonGeom {
    coordinates: Vec<f64>,
}

#[derive(Default, Deserialize)]
struct PhotonProps {
    name: Option<String>,
    street: Option<String>,
    district: Option<String>,
    locality: Option<String>,
    city: Option<String>,
    county: Option<String>,
    state: Option<String>,
}
