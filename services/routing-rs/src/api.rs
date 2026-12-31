use crate::ai::{
    AiService, ExplainRouteItem, ExplainRouteRequest, MAX_AI_PROMPT_CHARS, MAX_REPORT_TEXT_CHARS,
};
use crate::geocode::{
    merge_place_results, sanitize_query, GeocodeService, SearchMode, MAX_GEOCODE_QUERY_CHARS,
};
use crate::graph::{compact_line_code, TransitIndex};
use crate::models::{
    GeoPointInput, GeocodeResponse, LatLon, Line, PlaceSuggestion, RecommendRequest, RouteRequest,
    RouteResponse, StreetBatchRequest, StreetBatchResponse,
};
use crate::recommend::compute_recommendations;
use crate::reports::ReportService;
use crate::router::{
    check_service_coverage, collect_ojol_table_stops, compute_point_to_point_alternatives,
    compute_point_to_point_alternatives_with_options, infer_period_for_day,
    is_within_service_coverage, time_to_minutes, SERVICE_MAX_LAT, SERVICE_MAX_LON,
    SERVICE_MAX_NEAREST_STOP_M, SERVICE_MIN_LAT, SERVICE_MIN_LON,
};
use crate::street::StreetCacheService;
use axum::extract::{ConnectInfo, Extension, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, Request, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures::future::join_all;
use moka::future::Cache;
use serde::Deserialize;
use serde_json::json;
use std::collections::HashSet;
use std::net::SocketAddr;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

type RouteResponseCache = Cache<String, RouteResponse>;

#[derive(Clone)]
struct ComputeSemaphore(Arc<Semaphore>);

#[derive(Clone)]
struct LoadShedConfig {
    sem: Arc<Semaphore>,
    timeout: Duration,
}

fn max_concurrent_requests() -> usize {
    static MAX: OnceLock<usize> = OnceLock::new();
    *MAX.get_or_init(|| {
        std::env::var("MAX_CONCURRENT_REQUESTS")
            .ok()
            .and_then(|v| v.trim().parse::<usize>().ok())
            .unwrap_or(256)
            .clamp(16, 4096)
    })
}

fn max_concurrent_compute() -> usize {
    static MAX: OnceLock<usize> = OnceLock::new();
    *MAX.get_or_init(|| {
        std::env::var("MAX_CONCURRENT_COMPUTE")
            .ok()
            .and_then(|v| v.trim().parse::<usize>().ok())
            .unwrap_or(24)
            .clamp(2, 128)
    })
}

async fn acquire_compute_permit(
    sem: &Arc<Semaphore>,
) -> Result<OwnedSemaphorePermit, (StatusCode, Json<serde_json::Value>)> {
    match tokio::time::timeout(Duration::from_millis(500), Arc::clone(sem).acquire_owned()).await {
        Ok(Ok(permit)) => Ok(permit),
        _ => Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({
                "error": "Server perhitungan rute sedang sangat sibuk. Silakan coba beberapa detik lagi."
            })),
        )),
    }
}

async fn global_load_shed_and_timeout(
    State(cfg): State<LoadShedConfig>,
    req: axum::extract::Request,
    next: Next,
) -> Response {
    let Ok(_permit) = Arc::clone(&cfg.sem).try_acquire_owned() else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            [
                (header::RETRY_AFTER, HeaderValue::from_static("2")),
                (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
            ],
            Json(json!({
                "error": "Server sedang sangat sibuk. Silakan coba beberapa detik lagi."
            })),
        )
            .into_response();
    };

    match tokio::time::timeout(cfg.timeout, next.run(req)).await {
        Ok(resp) => resp,
        Err(_) => (
            StatusCode::GATEWAY_TIMEOUT,
            [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
            Json(json!({
                "error": "Permintaan melebihi batas waktu server. Silakan coba lagi."
            })),
        )
            .into_response(),
    }
}

fn build_route_cache_key(
    req: &RouteRequest,
    day_type: &str,
    period: &str,
    max_routes: usize,
) -> String {
    let origin_key = req
        .origin
        .stop_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("s:{s}"))
        .unwrap_or_else(|| format!("{:.4},{:.4}", req.origin.lat, req.origin.lon));
    let dest_key = req
        .dest
        .stop_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("s:{s}"))
        .unwrap_or_else(|| format!("{:.4},{:.4}", req.dest.lat, req.dest.lon));
    let time_bucket = time_to_minutes(&req.depart_time).div_euclid(5);
    format!(
        "{origin_key}|{dest_key}|{day_type}|{period}|{time_bucket}|{}|{}|{}|{}|{}",
        u8::from(req.use_integration),
        u8::from(req.prefer_ojol_short_walk),
        u8::from(req.exclude_mikrotrans),
        max_routes,
        u8::from(req.skip_remote_table),
    )
}
use tower_governor::governor::GovernorConfigBuilder;
use tower_governor::key_extractor::KeyExtractor;
use tower_governor::{GovernorError, GovernorLayer};
use tower_http::compression::CompressionLayer;
use tower_http::limit::RequestBodyLimitLayer;

pub struct AppState {
    pub index: TransitIndex,
    pub street: StreetCacheService,
    pub geocode: GeocodeService,
    pub ai: AiService,
    pub reports: ReportService,
}

fn trust_proxy() -> bool {
    static TRUST: OnceLock<bool> = OnceLock::new();
    *TRUST.get_or_init(|| {
        std::env::var("TRUST_PROXY")
            .ok()
            .map(|v| {
                let low = v.trim().to_ascii_lowercase();
                low == "1" || low == "true" || low == "yes"
            })
            .unwrap_or(false)
    })
}

pub fn ai_endpoints_enabled() -> bool {
    std::env::var("ENABLE_AI_ENDPOINTS")
        .ok()
        .map(|v| {
            let low = v.trim().to_ascii_lowercase();
            low == "1" || low == "true" || low == "yes"
        })
        .unwrap_or(false)
}

fn proxy_shared_secret() -> Option<&'static str> {
    static SECRET: OnceLock<Option<String>> = OnceLock::new();
    SECRET
        .get_or_init(|| {
            std::env::var("PROXY_SHARED_SECRET")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        })
        .as_deref()
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn extract_client_ip_with_config(
    headers: &HeaderMap,
    conn_ip: Option<String>,
    trust_proxy_flag: bool,
    required_secret: Option<&str>,
) -> String {
    let secret_ok = match required_secret {
        None => true,
        Some(expected) => headers
            .get("x-proxy-secret")
            .and_then(|v| v.to_str().ok())
            .map(|v| constant_time_eq(v.trim().as_bytes(), expected.as_bytes()))
            .unwrap_or(false),
    };

    if trust_proxy_flag && secret_ok {
        if let Some(xri) = headers.get("x-real-ip").and_then(|v| v.to_str().ok()) {
            let trimmed = xri.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
        if let Some(xff) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
            // Take the rightmost proxy-appended IP, never the client-spoofable leftmost value.
            if let Some(last) = xff.split(',').rev().map(|s| s.trim()).find(|s| !s.is_empty()) {
                return last.to_string();
            }
        }
    }
    conn_ip.unwrap_or_else(|| "local".to_string())
}

#[derive(Clone, Debug)]
pub struct SafeIpKeyExtractor;

impl KeyExtractor for SafeIpKeyExtractor {
    type Key = String;

    fn extract<T>(&self, req: &Request<T>) -> Result<Self::Key, GovernorError> {
        let conn_ip = req
            .extensions()
            .get::<ConnectInfo<SocketAddr>>()
            .map(|ci| ci.0.ip().to_string());
        Ok(extract_client_ip_with_config(
            req.headers(),
            conn_ip,
            trust_proxy(),
            proxy_shared_secret(),
        ))
    }
}

fn validate_coords(
    index: &TransitIndex,
    lat: f64,
    lon: f64,
) -> Result<(), (StatusCode, Json<serde_json::Value>)> {
    if let Err(msg) = check_service_coverage(index, lat, lon) {
        return Err((StatusCode::BAD_REQUEST, Json(json!({ "error": msg }))));
    }
    Ok(())
}

async fn healthz(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    Json(json!({
        "status": "ok",
        "engine": "rust-axum",
        "stops": state.index.stops.len(),
        "lines": state.index.lines.len(),
        "pois": state.index.pois.len(),
        "places_index_count": state.geocode.places_count()
    }))
}

async fn get_meta(State(state): State<Arc<AppState>>) -> Response {
    let body = json!({
        "stops_count": state.index.stops.len(),
        "lines_count": state.index.lines.len(),
        "pois_count": state.index.pois.len(),
        "places_index_count": state.geocode.places_count(),
        "coverage": {
            "min_lat": SERVICE_MIN_LAT,
            "max_lat": SERVICE_MAX_LAT,
            "min_lon": SERVICE_MIN_LON,
            "max_lon": SERVICE_MAX_LON,
            "max_stop_distance_m": SERVICE_MAX_NEAREST_STOP_M,
            "terminals": ["Rangkasbitung", "Tangerang", "Bogor", "Nambo", "Cikarang"]
        },
        "categories": [
            { "id": "all", "label": "Semua" },
            { "id": "kafe", "label": "Kafe" },
            { "id": "museum", "label": "Museum" },
            { "id": "taman", "label": "Taman" },
            { "id": "wisata", "label": "Wisata" },
            { "id": "kuliner", "label": "Kuliner" },
            { "id": "mal_belanja", "label": "Mal & Buku" },
            { "id": "budaya", "label": "Budaya" }
        ]
    });
    (
        StatusCode::OK,
        [(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=3600"),
        )],
        Json(body),
    )
        .into_response()
}

#[derive(Deserialize)]
struct NetworkQuery {
    layer: Option<String>,
}

async fn get_network(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(q): Query<NetworkQuery>,
) -> Response {
    let layer = match q.layer.as_deref() {
        Some("rail") => &state.index.network_geojson.rail,
        Some("brt") => &state.index.network_geojson.brt,
        Some("non_brt") => &state.index.network_geojson.non_brt,
        Some("mikrotrans") => &state.index.network_geojson.mikrotrans,
        Some("stops") => &state.index.network_geojson.stops,
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": "Parameter layer harus salah satu: rail, brt, non_brt, mikrotrans, stops" })),
            )
                .into_response();
        }
    };

    let accepts_gzip = headers
        .get(header::ACCEPT_ENCODING)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_ascii_lowercase().contains("gzip"))
        .unwrap_or(false);

    if accepts_gzip && !layer.gzip.is_empty() {
        return (
            StatusCode::OK,
            [
                (
                    header::CONTENT_TYPE,
                    HeaderValue::from_static("application/geo+json; charset=utf-8"),
                ),
                (header::CONTENT_ENCODING, HeaderValue::from_static("gzip")),
                (header::VARY, HeaderValue::from_static("Accept-Encoding")),
                (
                    header::CACHE_CONTROL,
                    HeaderValue::from_static("public, max-age=3600"),
                ),
            ],
            layer.gzip.clone(),
        )
            .into_response();
    }

    (
        StatusCode::OK,
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/geo+json; charset=utf-8"),
            ),
            (header::VARY, HeaderValue::from_static("Accept-Encoding")),
            (
                header::CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=3600"),
            ),
        ],
        layer.raw.clone(),
    )
        .into_response()
}

async fn get_stops_index(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Response {
    let accepts_gzip = headers
        .get(header::ACCEPT_ENCODING)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_ascii_lowercase().contains("gzip"))
        .unwrap_or(false);

    if accepts_gzip && !state.index.stops_index.gzip.is_empty() {
        return (
            StatusCode::OK,
            [
                (
                    header::CONTENT_TYPE,
                    HeaderValue::from_static("application/json; charset=utf-8"),
                ),
                (header::CONTENT_ENCODING, HeaderValue::from_static("gzip")),
                (header::VARY, HeaderValue::from_static("Accept-Encoding")),
                (
                    header::CACHE_CONTROL,
                    HeaderValue::from_static("public, max-age=86400"),
                ),
            ],
            state.index.stops_index.gzip.clone(),
        )
            .into_response();
    }

    (
        StatusCode::OK,
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/json; charset=utf-8"),
            ),
            (header::VARY, HeaderValue::from_static("Accept-Encoding")),
            (
                header::CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=86400"),
            ),
        ],
        state.index.stops_index.raw.clone(),
    )
        .into_response()
}

#[derive(Deserialize)]
struct StopDetailQuery {
    id: Option<String>,
}

fn format_line_operating_hours(line: &Line) -> Option<String> {
    if line.is_24h == Some(true) {
        return Some("24 Jam".to_string());
    }
    if let Some(ref windows) = line.service_windows {
        if !windows.is_empty() {
            let joined = windows
                .iter()
                .map(|w| format!("{}–{}", w[0], w[1]))
                .collect::<Vec<_>>()
                .join(", ");
            return Some(format!("{joined} WIB"));
        }
    }
    if let (Some(first), Some(last)) = (line.first_dep.as_deref(), line.last_dep.as_deref()) {
        if !first.is_empty() && !last.is_empty() {
            return Some(format!("{first}–{last} WIB"));
        }
    }
    None
}

async fn get_stop_detail(
    State(state): State<Arc<AppState>>,
    Query(q): Query<StopDetailQuery>,
) -> Response {
    let raw_id = q.id.unwrap_or_default();
    let stop_id = raw_id.trim();
    if stop_id.is_empty() || stop_id.chars().count() > 80 {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Halte atau stasiun tidak ditemukan." })),
        )
            .into_response();
    }
    let Some(stop) = state.index.get_stop(stop_id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Halte atau stasiun tidak ditemukan." })),
        )
            .into_response();
    };

    let lines: Vec<serde_json::Value> = state
        .index
        .serving_lines_for_stop(&stop.id)
        .into_iter()
        .map(|l| {
            json!({
                "id": l.id,
                "code": compact_line_code(l),
                "name": l.name,
                "mode": l.mode,
                "service_type": l.service_type,
                "color": l.color,
                "text_color": l.text_color.as_deref().unwrap_or("#FFFFFF"),
                "is_24h": l.is_24h.unwrap_or(false),
                "operating_hours": format_line_operating_hours(l),
            })
        })
        .collect();

    let prefix = format!("{}|", stop.id);
    let mut connections: Vec<(u32, serde_json::Value)> = state
        .index
        .transfer_shapes
        .iter()
        .filter_map(|(k, ts)| {
            let to_id = k.strip_prefix(&prefix)?;
            let to_stop = state.index.get_stop(to_id)?;
            Some((
                ts.distance_m,
                json!({
                    "to_stop_id": to_stop.id,
                    "to_name": to_stop.name,
                    "to_mode": to_stop.mode,
                    "connector_type": ts.connector_type,
                    "tap_out_required": ts.tap_out_required.unwrap_or(true),
                    "distance_m": ts.distance_m,
                    "label": ts.street_names.first(),
                }),
            ))
        })
        .collect();
    connections.sort_by_key(|(dist, _)| *dist);
    let connections_json: Vec<serde_json::Value> =
        connections.into_iter().map(|(_, v)| v).collect();

    let body = json!({
        "id": stop.id,
        "name": stop.name,
        "mode": stop.mode,
        "stop_type": stop.stop_type.as_deref().unwrap_or("brt"),
        "lat": stop.lat,
        "lon": stop.lon,
        "lines": lines,
        "connections": connections_json,
    });

    (
        StatusCode::OK,
        [(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=3600"),
        )],
        Json(body),
    )
        .into_response()
}

#[derive(Deserialize)]
struct LineDetailQuery {
    id: Option<String>,
}

async fn get_line_detail(
    State(state): State<Arc<AppState>>,
    Query(q): Query<LineDetailQuery>,
) -> Response {
    let raw_id = q.id.unwrap_or_default();
    let line_id = raw_id.trim();
    if line_id.is_empty() || line_id.chars().count() > 64 {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Rute atau koridor tidak ditemukan." })),
        )
            .into_response();
    }
    let Some(line) = state.index.get_line(line_id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Rute atau koridor tidak ditemukan." })),
        )
            .into_response();
    };

    let mut paths: Vec<Vec<[f64; 2]>> = Vec::with_capacity(2);
    for dir in ["0", "1"] {
        let ld_key = format!("{}|{}", line.id, dir);
        if let Some(shape) = state.index.shapes_map.get(&ld_key).filter(|s| s.len() >= 2) {
            paths.push(shape.iter().map(|pt| [pt[1], pt[0]]).collect());
        } else if let Some(chain) = state.index.line_dir_chain.get(&ld_key) {
            let fallback_pts: Vec<[f64; 2]> = chain
                .iter()
                .filter_map(|sid| state.index.get_stop(sid).map(|s| [s.lon, s.lat]))
                .collect();
            if fallback_pts.len() >= 2 {
                paths.push(fallback_pts);
            }
        }
    }

    let mut seen_stops: HashSet<&str> = HashSet::new();
    let mut stops: Vec<serde_json::Value> = Vec::new();
    for dir in ["0", "1"] {
        let ld_key = format!("{}|{}", line.id, dir);
        if let Some(chain) = state.index.line_dir_chain.get(&ld_key) {
            for sid in chain {
                if !seen_stops.insert(sid.as_str()) {
                    continue;
                }
                if let Some(s) = state.index.get_stop(sid) {
                    stops.push(json!({
                        "id": s.id,
                        "name": s.name,
                        "mode": s.mode,
                        "stop_type": s.stop_type.as_deref().unwrap_or("brt"),
                        "lat": s.lat,
                        "lon": s.lon,
                    }));
                }
            }
        }
    }

    let body = json!({
        "id": line.id,
        "code": compact_line_code(line),
        "name": line.name,
        "mode": line.mode,
        "service_type": line.service_type,
        "color": line.color,
        "text_color": line.text_color.as_deref().unwrap_or("#FFFFFF"),
        "is_24h": line.is_24h.unwrap_or(false),
        "operating_hours": format_line_operating_hours(line),
        "paths": paths,
        "stops": stops,
    });

    (
        StatusCode::OK,
        [(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=86400"),
        )],
        Json(body),
    )
        .into_response()
}

#[derive(Deserialize)]
struct GeocodeQuery {
    q: Option<String>,
    mode: Option<String>,
}

async fn get_geocode(
    State(state): State<Arc<AppState>>,
    Query(params): Query<GeocodeQuery>,
) -> Result<Json<GeocodeResponse>, (StatusCode, Json<serde_json::Value>)> {
    let t0 = Instant::now();
    let raw_q = params.q.unwrap_or_default();
    if raw_q.trim().chars().count() > MAX_GEOCODE_QUERY_CHARS {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({
                "error": "Kata kunci pencarian terlalu panjang (maksimal 120 karakter)."
            })),
        ));
    }

    let search_mode = match params.mode.as_deref() {
        Some("stops") => SearchMode::Stops,
        Some("local") => SearchMode::Local,
        _ => SearchMode::Full,
    };

    let clean_q = sanitize_query(&raw_q);
    if clean_q.is_empty() {
        return Ok(Json(GeocodeResponse {
            results: vec![],
            offline_fallback: false,
            latency_ms: 0.0,
        }));
    }

    let (local_hits, skip_remote) =
        if let Some(cached) = state.geocode.get_cached_local(&clean_q, search_mode).await {
            cached
        } else {
            let st = Arc::clone(&state);
            let cq = clean_q.clone();
            let res = tokio::task::spawn_blocking(move || {
                st.geocode.search_local_sync(&cq, &st.index, search_mode)
            })
            .await
            .map_err(|_| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": "Gagal memproses pencarian alamat." })),
                )
            })?;
            state
                .geocode
                .put_cached_local(&clean_q, search_mode, res.0.clone(), res.1)
                .await;
            res
        };

    let (mut results, offline_fallback) = if skip_remote {
        (local_hits, false)
    } else {
        state
            .geocode
            .finalize_full_search(&clean_q, &state.index, local_hits)
            .await
    };

    if search_mode == SearchMode::Full
        && !skip_remote
        && results.len() < 2
        && clean_q.chars().count() >= 4
    {
        let (rewritten_queries, _) = state.ai.rewrite_geocode_query(&clean_q).await;
        for rq in rewritten_queries {
            let st = Arc::clone(&state);
            let rq_local = rq.clone();
            let extra_local = tokio::task::spawn_blocking(move || {
                st.geocode
                    .search_local_sync(&rq_local, &st.index, SearchMode::Local)
                    .0
            })
            .await
            .unwrap_or_default();

            let extra_hits = if extra_local.is_empty() {
                let (merged_remote, _) = state
                    .geocode
                    .finalize_full_search(&rq, &state.index, extra_local)
                    .await;
                merged_remote
            } else {
                extra_local
            };

            let scoped_extra: Vec<PlaceSuggestion> = extra_hits
                .into_iter()
                .filter(|item| is_within_service_coverage(&state.index, item.lat, item.lon))
                .collect();
            if !scoped_extra.is_empty() {
                results = merge_place_results(results, scoped_extra, 12);
                if results.len() >= 4 {
                    break;
                }
            }
        }
    }

    let latency_ms = (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0;
    Ok(Json(GeocodeResponse {
        results,
        offline_fallback,
        latency_ms,
    }))
}

#[derive(Deserialize)]
struct ReverseQuery {
    lat: f64,
    lon: f64,
}

async fn get_reverse(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ReverseQuery>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    validate_coords(&state.index, q.lat, q.lon)?;
    let t0 = Instant::now();
    let label = state.geocode.reverse_geocode(q.lat, q.lon).await;
    let latency_ms = (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0;
    Ok(Json(json!({
        "label": label,
        "lat": q.lat,
        "lon": q.lon,
        "latency_ms": latency_ms
    })))
}

async fn post_route(
    State(state): State<Arc<AppState>>,
    Extension(route_cache): Extension<RouteResponseCache>,
    Extension(compute_sem): Extension<ComputeSemaphore>,
    Json(req): Json<RouteRequest>,
) -> Result<Json<RouteResponse>, (StatusCode, Json<serde_json::Value>)> {
    validate_coords(&state.index, req.origin.lat, req.origin.lon)?;
    validate_coords(&state.index, req.dest.lat, req.dest.lon)?;

    let t0 = Instant::now();
    let day_type = if req.day_type.is_empty() {
        "weekday"
    } else {
        req.day_type.as_str()
    };
    let period = if req.period.is_empty() || req.period == "auto" {
        infer_period_for_day(&req.depart_time, day_type).to_string()
    } else {
        req.period.clone()
    };
    let max_routes = req.max_routes.clamp(1, 5);
    let cache_key = build_route_cache_key(&req, day_type, &period, max_routes);
    if let Some(mut cached) = route_cache.get(&cache_key).await {
        cached.depart_time = req.depart_time;
        cached.latency_ms = (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0;
        return Ok(Json(cached));
    }

    let _compute_permit = acquire_compute_permit(&compute_sem.0).await?;

    let (origin_road_dist, dest_road_dist) = if !req.skip_remote_table {
        let candidate_stops: Vec<_> = if req.exclude_mikrotrans {
            state
                .index
                .stops
                .iter()
                .filter(|s| s.mode != "mikrotrans")
                .cloned()
                .collect()
        } else {
            Vec::new()
        };
        let stops_slice = if req.exclude_mikrotrans {
            candidate_stops.as_slice()
        } else {
            state.index.stops.as_slice()
        };
        let origin_stops = collect_ojol_table_stops(stops_slice, &req.origin, 12);
        let dest_stops = collect_ojol_table_stops(stops_slice, &req.dest, 12);
        let o_anchor = LatLon {
            lat: req.origin.lat,
            lon: req.origin.lon,
        };
        let d_anchor = LatLon {
            lat: req.dest.lat,
            lon: req.dest.lon,
        };
        let o_fut = async {
            if origin_stops.len() >= 2 {
                state
                    .street
                    .fetch_driving_distance_table(&o_anchor, &origin_stops, "from_anchor")
                    .await
            } else {
                None
            }
        };
        let d_fut = async {
            if dest_stops.len() >= 2 {
                state
                    .street
                    .fetch_driving_distance_table(&d_anchor, &dest_stops, "to_anchor")
                    .await
            } else {
                None
            }
        };
        tokio::join!(o_fut, d_fut)
    } else {
        (None, None)
    };

    let st = Arc::clone(&state);
    let origin_req = req.origin.clone();
    let dest_req = req.dest.clone();
    let period_c = period.clone();
    let depart_c = req.depart_time.clone();
    let day_type_c = day_type.to_string();
    let use_integration = req.use_integration;
    let prefer_ojol = req.prefer_ojol_short_walk;
    let exclude_mikrotrans = req.exclude_mikrotrans;
    let out = tokio::task::spawn_blocking(move || {
        compute_point_to_point_alternatives_with_options(
            &st.index,
            &origin_req,
            &dest_req,
            &period_c,
            &depart_c,
            &day_type_c,
            use_integration,
            prefer_ojol,
            origin_road_dist.as_ref(),
            dest_road_dist.as_ref(),
            max_routes,
            exclude_mikrotrans,
        )
    })
    .await
    .map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": "Gagal memproses perhitungan rute." })),
        )
    })?;

    let latency_ms = (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0;
    let resp = RouteResponse {
        period,
        depart_time: req.depart_time,
        day_type: day_type.to_string(),
        has_optional_short_walk: out.has_optional_short_walk,
        direct_ojol: out.direct_ojol,
        direct_street_m: out.direct_street_m,
        latency_ms,
        routes: out.routes,
    };
    route_cache.insert(cache_key, resp.clone()).await;
    Ok(Json(resp))
}

const MAX_STREET_BATCH_JOBS: usize = 12;

async fn post_street_batch(
    State(state): State<Arc<AppState>>,
    Json(req): Json<StreetBatchRequest>,
) -> Result<Json<StreetBatchResponse>, (StatusCode, Json<serde_json::Value>)> {
    if req.jobs.len() > MAX_STREET_BATCH_JOBS {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Maksimal 12 segmen per batch." })),
        ));
    }
    for j in &req.jobs {
        validate_coords(&state.index, j.from.lat, j.from.lon)?;
        validate_coords(&state.index, j.to.lat, j.to.lon)?;
    }

    let t0 = Instant::now();
    let futs = req
        .jobs
        .iter()
        .map(|job| state.street.resolve_job(&state.index, job));
    let results = join_all(futs).await;
    let latency_ms = (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0;

    Ok(Json(StreetBatchResponse {
        results,
        latency_ms,
    }))
}

fn extract_client_key(
    headers: &HeaderMap,
    conn_info: Option<&Extension<ConnectInfo<SocketAddr>>>,
) -> String {
    let conn_ip = conn_info.map(|Extension(ConnectInfo(addr))| addr.ip().to_string());
    extract_client_ip_with_config(headers, conn_ip, trust_proxy(), proxy_shared_secret())
}

async fn resolve_place_with_ai_fallback(state: &Arc<AppState>, query: &str) -> Option<GeoPointInput> {
    let clean = sanitize_query(query);
    if clean.is_empty() {
        return None;
    }
    let (mut hits, _) = state
        .geocode
        .search_places_with_mode(&clean, &state.index, SearchMode::Full)
        .await;
    if hits.is_empty() {
        let (rewrites, _) = state.ai.rewrite_geocode_query(&clean).await;
        for rq in rewrites {
            let (extra, _) = state
                .geocode
                .search_places_with_mode(&rq, &state.index, SearchMode::Full)
                .await;
            if !extra.is_empty() {
                hits = extra;
                break;
            }
        }
    }
    let picked = hits
        .into_iter()
        .find(|p| is_within_service_coverage(&state.index, p.lat, p.lon))?;
    Some(GeoPointInput {
        label: Some(picked.label),
        lat: picked.lat,
        lon: picked.lon,
        stop_id: picked.stop_id,
    })
}

async fn post_recommendations(
    State(state): State<Arc<AppState>>,
    Extension(compute_sem): Extension<ComputeSemaphore>,
    Json(req): Json<RecommendRequest>,
) -> Result<Json<crate::models::RecommendResponse>, (StatusCode, Json<serde_json::Value>)> {
    validate_coords(&state.index, req.origin.lat, req.origin.lon)?;
    let _compute_permit = acquire_compute_permit(&compute_sem.0).await?;
    let st = Arc::clone(&state);
    let resp = tokio::task::spawn_blocking(move || compute_recommendations(&st.index, &req))
        .await
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Gagal menghitung rekomendasi tempat." })),
            )
        })?;
    Ok(Json(resp))
}

#[derive(Deserialize)]
struct AiPlanRequest {
    prompt: String,
    #[serde(default = "default_ai_depart")]
    depart_time: String,
    #[serde(default = "default_ai_day")]
    day_type: String,
    #[serde(default)]
    origin_hint: Option<GeoPointInput>,
}

fn default_ai_depart() -> String {
    "10:00".to_string()
}

fn default_ai_day() -> String {
    "weekday".to_string()
}

async fn post_ai_plan(
    State(state): State<Arc<AppState>>,
    Extension(compute_sem): Extension<ComputeSemaphore>,
    Json(req): Json<AiPlanRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    let t0 = Instant::now();
    let prompt = req.prompt.trim();
    if prompt.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Tulis rencana perjalanan terlebih dahulu." })),
        ));
    }
    if prompt.chars().count() > MAX_AI_PROMPT_CHARS {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Kalimat terlalu panjang (maksimal 240 karakter)." })),
        ));
    }

    let (parsed, used_ai_parse) = state
        .ai
        .parse_trip_intent(prompt, &req.depart_time, &req.day_type)
        .await;

    if parsed.intent_type == "qa" {
        let (answer, suggested_links, used_ai_qa) = state.ai.answer_app_question(prompt).await;
        let latency_ms = (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0;
        return Ok(Json(json!({
            "mode": "answer",
            "used_ai": used_ai_parse || used_ai_qa,
            "parsed": parsed,
            "message": answer,
            "origin": null,
            "dest": null,
            "routes": [],
            "recommendations": [],
            "nearby_places": [],
            "suggested_links": suggested_links,
            "summary": answer,
            "latency_ms": latency_ms
        })));
    }

    let depart_time = parsed
        .depart_time
        .clone()
        .unwrap_or_else(|| req.depart_time.clone());
    let day_type = parsed
        .day_type
        .clone()
        .unwrap_or_else(|| req.day_type.clone());
    let period = infer_period_for_day(&depart_time, &day_type).to_string();

    let origin = if let Some(ref oq) = parsed.origin_query {
        resolve_place_with_ai_fallback(&state, oq).await
    } else {
        req.origin_hint
            .clone()
            .filter(|pt| is_within_service_coverage(&state.index, pt.lat, pt.lon))
    };

    let dest = if let Some(ref dq) = parsed.dest_query {
        resolve_place_with_ai_fallback(&state, dq).await
    } else {
        None
    };

    if parsed.intent_type == "route" {
        if let (Some(orig), Some(dst)) = (origin.clone(), dest.clone()) {
            let st = Arc::clone(&state);
            let orig_c = orig.clone();
            let dst_c = dst.clone();
            let period_c = period.clone();
            let depart_c = depart_time.clone();
            let day_c = day_type.clone();
            let out = {
                let _compute_permit = acquire_compute_permit(&compute_sem.0).await?;
                tokio::task::spawn_blocking(move || {
                    compute_point_to_point_alternatives(
                        &st.index,
                        &orig_c,
                        &dst_c,
                        &period_c,
                        &depart_c,
                        &day_c,
                        false,
                        false,
                        None,
                        None,
                        3,
                    )
                })
                .await
                .map_err(|_| {
                    (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        Json(json!({ "error": "Gagal menghitung rute perjalanan." })),
                    )
                })?
            };

            let explain_items: Vec<ExplainRouteItem> = out
                .routes
                .iter()
                .map(|r| {
                    let modes: Vec<String> = r
                        .transit_route
                        .legs
                        .iter()
                        .filter(|l| l.kind == "ride")
                        .filter_map(|l| l.mode.clone())
                        .collect();
                    ExplainRouteItem {
                        signature: r.signature.clone(),
                        total_low: r.total_low,
                        total_high: r.total_high,
                        fare_low: r.fare.total_low,
                        fare_high: r.fare.total_high,
                        transfers: r.transit_route.transfers,
                        modes,
                        tags: r.tags.clone(),
                    }
                })
                .collect();
            let explain_req = ExplainRouteRequest {
                origin_label: orig
                    .label
                    .clone()
                    .unwrap_or_else(|| "Asal".to_string()),
                dest_label: dst
                    .label
                    .clone()
                    .unwrap_or_else(|| "Tujuan".to_string()),
                period: period.clone(),
                depart_time: depart_time.clone(),
                routes: explain_items,
            };
            let (summary, used_ai_sum) = state.ai.explain_routes(&explain_req).await;
            let budget_matched = parsed.budget_idr.map(|b| {
                out.routes.iter().any(|r| r.fare.total_low <= b)
            });
            let latency_ms = (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0;
            return Ok(Json(json!({
                "mode": "route",
                "used_ai": used_ai_parse || used_ai_sum,
                "parsed": parsed,
                "budget_matched": budget_matched,
                "message": "Rute berhasil disusun berdasarkan preferensi kamu.",
                "origin": orig,
                "dest": dst,
                "routes": out.routes,
                "recommendations": [],
                "nearby_places": [],
                "suggested_links": [],
                "summary": summary,
                "latency_ms": latency_ms
            })));
        }
    }

    if parsed.intent_type == "explore"
        || (dest.is_none() && (parsed.category.is_some() || parsed.search_query.is_some()))
    {
        let orig = origin.clone().unwrap_or_else(|| GeoPointInput {
            label: Some("Pusat Jakarta (Dukuh Atas)".to_string()),
            lat: -6.2008,
            lon: 106.8228,
            stop_id: None,
        });
        if let Some(ref sq) = parsed.search_query {
            let st = Arc::clone(&state);
            let sq_c = sq.clone();
            let olat = orig.lat;
            let olon = orig.lon;
            let near_hits = tokio::task::spawn_blocking(move || {
                st.geocode
                    .search_places_near(&sq_c, &st.index, olat, olon, 6)
            })
            .await
            .unwrap_or_default();

            if !near_hits.is_empty() {
                let nearby_places: Vec<serde_json::Value> = near_hits
                    .into_iter()
                    .enumerate()
                    .map(|(i, (p, dist_m))| {
                        let walk_min = ((dist_m as f64 / 70.0).ceil() as u32).max(1);
                        json!({
                            "id": format!("near-{i}"),
                            "name": p.label,
                            "sublabel": p.sublabel,
                            "lat": p.lat,
                            "lon": p.lon,
                            "distance_m": dist_m,
                            "walk_min": walk_min
                        })
                    })
                    .collect();
                let count = nearby_places.len();
                let orig_lbl = orig.label.as_deref().unwrap_or("lokasi tersebut");
                let summary = format!(
                    "Ditemukan {count} lokasi \"{sq}\" di sekitar {orig_lbl}. Pilih salah satu untuk dijadikan tujuan (B) di peta."
                );
                let latency_ms = (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0;
                return Ok(Json(json!({
                    "mode": "explore",
                    "used_ai": used_ai_parse,
                    "parsed": parsed,
                    "message": summary,
                    "origin": orig,
                    "dest": null,
                    "routes": [],
                    "recommendations": [],
                    "nearby_places": nearby_places,
                    "suggested_links": [],
                    "summary": summary,
                    "latency_ms": latency_ms
                })));
            }
        }
        {
            let category = parsed
                .category
                .clone()
                .unwrap_or_else(|| "all".to_string());
            let rec_req = RecommendRequest {
                origin: orig.clone(),
                category: category.clone(),
                tier: "all".to_string(),
                search: parsed.search_query.clone().unwrap_or_default(),
                hide_closed: true,
                depart_time: depart_time.clone(),
                day_type: day_type.clone(),
                period: period.clone(),
                use_integration: true,
                include_itinerary: false,
                itinerary_count: 3,
                limit: 24,
            };
            let st = Arc::clone(&state);
            let mut rec_resp = {
                let _compute_permit = acquire_compute_permit(&compute_sem.0).await?;
                tokio::task::spawn_blocking(move || compute_recommendations(&st.index, &rec_req))
                    .await
                    .map_err(|_| {
                        (
                            StatusCode::INTERNAL_SERVER_ERROR,
                            Json(json!({ "error": "Gagal mencari rekomendasi tempat." })),
                        )
                    })?
            };

            if let Some(budget) = parsed.budget_idr {
                let within: Vec<_> = rec_resp
                    .recommendations
                    .iter()
                    .filter(|item| item.fare.total_low <= budget)
                    .cloned()
                    .collect();
                if !within.is_empty() {
                    rec_resp.recommendations = within;
                }
            }
            if !parsed.prefer_modes.is_empty() {
                let prefs = parsed.prefer_modes.clone();
                rec_resp.recommendations.sort_by_key(|item| {
                    let hit = item.route.legs.iter().any(|l| {
                        l.kind == "ride"
                            && l.mode
                                .as_deref()
                                .is_some_and(|m| prefs.iter().any(|p| p == m))
                    });
                    !hit
                });
            }
            rec_resp.recommendations.truncate(6);

            let count = rec_resp.recommendations.len();
            let cat_label = if category == "all" {
                "tempat".to_string()
            } else {
                category.replace('_', " ")
            };
            let summary = if count == 0 {
                "Belum ditemukan tempat yang cocok. Coba kata kunci atau kategori lain.".to_string()
            } else if let Some(ref oq) = parsed.origin_query {
                let area = orig.label.as_deref().unwrap_or(oq.as_str());
                format!(
                    "Ditemukan {count} rekomendasi {cat_label} di sekitar {area}. Pilih salah satu untuk dijadikan tujuan (B) di peta."
                )
            } else {
                format!(
                    "Berikut {count} rekomendasi {cat_label} yang mudah dijangkau transportasi umum. Pilih salah satu untuk dijadikan tujuan (B) di peta."
                )
            };
            let latency_ms = (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0;
            return Ok(Json(json!({
                "mode": "explore",
                "used_ai": used_ai_parse,
                "parsed": parsed,
                "message": summary,
                "origin": orig,
                "dest": null,
                "routes": [],
                "recommendations": rec_resp.recommendations,
                "nearby_places": [],
                "suggested_links": [],
                "summary": summary,
                "latency_ms": latency_ms
            })));
        }
    }

    let (answer, suggested_links, used_ai_qa) = state.ai.answer_app_question(prompt).await;
    let latency_ms = (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0;
    Ok(Json(json!({
        "mode": "answer",
        "used_ai": used_ai_parse || used_ai_qa,
        "parsed": parsed,
        "message": answer,
        "origin": origin,
        "dest": dest,
        "routes": [],
        "recommendations": [],
        "suggested_links": suggested_links,
        "summary": answer,
        "latency_ms": latency_ms
    })))
}

async fn post_ai_explain_route(
    State(state): State<Arc<AppState>>,
    Json(mut req): Json<ExplainRouteRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    if req.routes.is_empty() || req.routes.len() > 5 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Jumlah rute harus antara 1 sampai 5." })),
        ));
    }
    req.origin_label = req.origin_label.trim().chars().take(80).collect();
    req.dest_label = req.dest_label.trim().chars().take(80).collect();
    let t0 = Instant::now();
    let (summary, used_ai) = state.ai.explain_routes(&req).await;
    let latency_ms = (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0;
    Ok(Json(json!({
        "summary": summary,
        "used_ai": used_ai,
        "latency_ms": latency_ms
    })))
}

async fn get_active_reports(State(state): State<Arc<AppState>>) -> Response {
    let body = state.reports.list_active_alerts(&state.index);
    (
        StatusCode::OK,
        [(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=30"),
        )],
        Json(body),
    )
        .into_response()
}

#[derive(Deserialize)]
struct SubmitReportRequest {
    text: String,
    #[serde(default)]
    line_id_hint: Option<String>,
}

async fn post_report(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    conn_info: Option<Extension<ConnectInfo<SocketAddr>>>,
    Json(req): Json<SubmitReportRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), (StatusCode, Json<serde_json::Value>)> {
    let text = req.text.trim();
    let len = text.chars().count();
    if len < 6 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Tuliskan laporan singkat minimal 6 karakter." })),
        ));
    }
    if len > MAX_REPORT_TEXT_CHARS {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Laporan terlalu panjang (maksimal 300 karakter)." })),
        ));
    }

    let valid_line_ids: HashSet<String> = state.index.lines.iter().map(|l| l.id.clone()).collect();
    let (classification, used_ai) = state
        .ai
        .classify_disruption_report(text, req.line_id_hint.as_deref(), &valid_line_ids)
        .await;
    let reporter_key = extract_client_key(&headers, conn_info.as_ref());
    let outcome = state
        .reports
        .record_classified_report(classification, &reporter_key);

    let status = if outcome.status == "rejected_spam" {
        StatusCode::UNPROCESSABLE_ENTITY
    } else {
        StatusCode::OK
    };
    Ok((
        status,
        Json(json!({
            "accepted": outcome.accepted,
            "status": outcome.status,
            "message": outcome.message,
            "classification": outcome.classification,
            "consensus_count": outcome.consensus_count,
            "consensus_required": outcome.consensus_required,
            "used_ai": used_ai
        })),
    ))
}

pub fn build_app(state: Arc<AppState>) -> Router {
    build_app_with_ai_enabled(state, ai_endpoints_enabled())
}

pub fn build_app_with_ai_enabled(state: Arc<AppState>, enable_ai: bool) -> Router {
    build_app_with_limits(
        state,
        enable_ai,
        max_concurrent_requests(),
        max_concurrent_compute(),
        Duration::from_secs(12),
    )
}

fn build_app_with_limits(
    state: Arc<AppState>,
    enable_ai: bool,
    max_req_concurrency: usize,
    max_compute_concurrency: usize,
    request_timeout: Duration,
) -> Router {
    let governor_conf = Arc::new(
        GovernorConfigBuilder::default()
            .per_millisecond(125)
            .burst_size(35)
            .key_extractor(SafeIpKeyExtractor)
            .finish()
            .expect("valid governor config"),
    );

    let ai_governor_conf = Arc::new(
        GovernorConfigBuilder::default()
            .per_second(2)
            .burst_size(12)
            .key_extractor(SafeIpKeyExtractor)
            .finish()
            .expect("valid ai governor config"),
    );

    let street_governor_conf = Arc::new(
        GovernorConfigBuilder::default()
            .per_millisecond(500)
            .burst_size(12)
            .key_extractor(SafeIpKeyExtractor)
            .finish()
            .expect("valid street governor config"),
    );

    let route_governor_conf = Arc::new(
        GovernorConfigBuilder::default()
            .per_millisecond(350)
            .burst_size(12)
            .key_extractor(SafeIpKeyExtractor)
            .finish()
            .expect("valid route governor config"),
    );

    let geocode_governor_conf = Arc::new(
        GovernorConfigBuilder::default()
            .per_millisecond(250)
            .burst_size(15)
            .key_extractor(SafeIpKeyExtractor)
            .finish()
            .expect("valid geocode governor config"),
    );

    let limiters = vec![
        Arc::downgrade(governor_conf.limiter()),
        Arc::downgrade(ai_governor_conf.limiter()),
        Arc::downgrade(street_governor_conf.limiter()),
        Arc::downgrade(route_governor_conf.limiter()),
        Arc::downgrade(geocode_governor_conf.limiter()),
    ];
    if let Ok(handle) = tokio::runtime::Handle::try_current() {
        handle.spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(60));
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                interval.tick().await;
                let mut alive = 0usize;
                for weak in &limiters {
                    if let Some(limiter) = weak.upgrade() {
                        limiter.retain_recent();
                        limiter.shrink_to_fit();
                        alive += 1;
                    }
                }
                if alive == 0 {
                    break;
                }
            }
        });
    }

    let street_routes = Router::new()
        .route("/api/street/batch", post(post_street_batch))
        .layer(GovernorLayer::new(street_governor_conf));

    let route_routes = Router::new()
        .route("/api/route", post(post_route))
        .route("/api/recommendations", post(post_recommendations))
        .layer(GovernorLayer::new(route_governor_conf));

    let geocode_routes = Router::new()
        .route("/api/geocode", get(get_geocode))
        .route("/api/reverse", get(get_reverse))
        .layer(GovernorLayer::new(geocode_governor_conf));

    let mut ai_and_report_routes = Router::new().route("/api/reports", post(post_report));
    if enable_ai {
        ai_and_report_routes = ai_and_report_routes
            .route("/api/ai/plan", post(post_ai_plan))
            .route("/api/ai/explain-route", post(post_ai_explain_route));
    }
    let ai_and_report_routes = ai_and_report_routes.layer(GovernorLayer::new(ai_governor_conf));

    let route_cache: RouteResponseCache = Cache::builder()
        .max_capacity(4_000)
        .time_to_live(Duration::from_secs(15 * 60))
        .build();
    let compute_sem = Arc::new(Semaphore::new(max_compute_concurrency));
    let global_sem = Arc::new(Semaphore::new(max_req_concurrency));

    let api_router = Router::new()
        .route("/api/meta", get(get_meta))
        .route("/api/network", get(get_network))
        .route("/api/stops-index", get(get_stops_index))
        .route("/api/stop", get(get_stop_detail))
        .route("/api/line", get(get_line_detail))
        .route("/api/reports/active", get(get_active_reports))
        .merge(geocode_routes)
        .merge(route_routes)
        .merge(street_routes)
        .merge(ai_and_report_routes)
        .layer(Extension(route_cache))
        .layer(Extension(ComputeSemaphore(compute_sem)))
        .layer(middleware::from_fn_with_state(
            LoadShedConfig {
                sem: global_sem,
                timeout: request_timeout,
            },
            global_load_shed_and_timeout,
        ))
        .layer(RequestBodyLimitLayer::new(64 * 1024))
        .layer(CompressionLayer::new())
        .layer(GovernorLayer::new(governor_conf));

    Router::new()
        .route("/healthz", get(healthz))
        .merge(api_router)
        .with_state(state)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignores_spoofed_headers_when_trust_proxy_disabled() {
        let mut headers = HeaderMap::new();
        headers.insert("x-real-ip", HeaderValue::from_static("1.2.3.4"));
        headers.insert("x-forwarded-for", HeaderValue::from_static("5.6.7.8"));

        let ip = extract_client_ip_with_config(
            &headers,
            Some("203.0.113.10".to_string()),
            false,
            None,
        );
        assert_eq!(ip, "203.0.113.10");
    }

    #[test]
    fn requires_matching_proxy_secret_when_configured() {
        let mut headers = HeaderMap::new();
        headers.insert("x-real-ip", HeaderValue::from_static("198.51.100.7"));

        let ip_missing = extract_client_ip_with_config(
            &headers,
            Some("203.0.113.10".to_string()),
            true,
            Some("super-secret"),
        );
        assert_eq!(ip_missing, "203.0.113.10");

        headers.insert("x-proxy-secret", HeaderValue::from_static("wrong-secret"));
        let ip_wrong = extract_client_ip_with_config(
            &headers,
            Some("203.0.113.10".to_string()),
            true,
            Some("super-secret"),
        );
        assert_eq!(ip_wrong, "203.0.113.10");

        headers.insert("x-proxy-secret", HeaderValue::from_static("super-secret"));
        let ip_ok = extract_client_ip_with_config(
            &headers,
            Some("203.0.113.10".to_string()),
            true,
            Some("super-secret"),
        );
        assert_eq!(ip_ok, "198.51.100.7");
    }

    #[test]
    fn street_batch_limit_is_capped_at_12() {
        assert_eq!(MAX_STREET_BATCH_JOBS, 12);
    }

    #[test]
    fn route_cache_key_uses_stop_ids_time_buckets_and_flags() {
        let base_req = |depart: &str, origin_stop: Option<&str>, exclude_mk: bool| RouteRequest {
            origin: GeoPointInput {
                label: Some("A".into()),
                lat: -6.24421,
                lon: 106.80123,
                stop_id: origin_stop.map(str::to_string),
            },
            dest: GeoPointInput {
                label: Some("B".into()),
                lat: -6.17542,
                lon: 106.82724,
                stop_id: None,
            },
            depart_time: depart.to_string(),
            day_type: "weekday".to_string(),
            period: "offpeak".to_string(),
            use_integration: true,
            prefer_ojol_short_walk: false,
            exclude_mikrotrans: exclude_mk,
            skip_remote_table: true,
            max_routes: 3,
        };

        let k_1000 = build_route_cache_key(&base_req("10:00", None, false), "weekday", "offpeak", 3);
        let k_1004 = build_route_cache_key(&base_req("10:04", None, false), "weekday", "offpeak", 3);
        let k_1005 = build_route_cache_key(&base_req("10:05", None, false), "weekday", "offpeak", 3);
        let k_stop = build_route_cache_key(&base_req("10:00", Some("mrt_a"), false), "weekday", "offpeak", 3);
        let k_no_mk = build_route_cache_key(&base_req("10:00", None, true), "weekday", "offpeak", 3);

        assert_eq!(k_1000, k_1004);
        assert_ne!(k_1000, k_1005);
        assert_ne!(k_1000, k_stop);
        assert!(k_stop.starts_with("s:mrt_a|"));
        assert_ne!(k_1000, k_no_mk);
    }

    #[tokio::test]
    async fn load_shed_returns_503_with_retry_after_and_keeps_healthz_open() {
        use axum::body::Body;
        use tower::ServiceExt;

        let sem = Arc::new(Semaphore::new(0));
        let api = Router::new()
            .route("/api/slow", get(|| async { StatusCode::OK }))
            .layer(middleware::from_fn_with_state(
                LoadShedConfig {
                    sem,
                    timeout: Duration::from_secs(5),
                },
                global_load_shed_and_timeout,
            ));
        let app = Router::new()
            .route("/healthz", get(|| async { StatusCode::OK }))
            .merge(api);

        let api_resp = app
            .clone()
            .oneshot(Request::builder().uri("/api/slow").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(api_resp.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(
            api_resp
                .headers()
                .get(header::RETRY_AFTER)
                .and_then(|v| v.to_str().ok()),
            Some("2")
        );

        let health_resp = app
            .oneshot(Request::builder().uri("/healthz").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(health_resp.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn load_shed_timeout_returns_504() {
        use axum::body::Body;
        use tower::ServiceExt;

        let sem = Arc::new(Semaphore::new(4));
        let app = Router::new()
            .route(
                "/api/hang",
                get(|| async {
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    StatusCode::OK
                }),
            )
            .layer(middleware::from_fn_with_state(
                LoadShedConfig {
                    sem,
                    timeout: Duration::from_millis(30),
                },
                global_load_shed_and_timeout,
            ));

        let resp = app
            .oneshot(Request::builder().uri("/api/hang").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::GATEWAY_TIMEOUT);
    }

    #[tokio::test]
    async fn acquire_compute_permit_returns_503_when_exhausted() {
        let sem = Arc::new(Semaphore::new(0));
        let err = acquire_compute_permit(&sem).await.unwrap_err();
        assert_eq!(err.0, StatusCode::SERVICE_UNAVAILABLE);
    }
}

