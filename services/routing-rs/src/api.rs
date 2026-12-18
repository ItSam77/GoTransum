use crate::geocode::{sanitize_query, GeocodeService, SearchMode, MAX_GEOCODE_QUERY_CHARS};
use crate::graph::TransitIndex;
use crate::models::{
    GeocodeResponse, LatLon, RouteRequest, RouteResponse, StreetBatchRequest, StreetBatchResponse,
};
use crate::router::{
    check_service_coverage, collect_ojol_table_stops, compute_point_to_point_alternatives,
    infer_period_for_day, SERVICE_MAX_LAT, SERVICE_MAX_LON, SERVICE_MAX_NEAREST_STOP_M,
    SERVICE_MIN_LAT, SERVICE_MIN_LON,
};
use crate::street::StreetCacheService;
use axum::extract::{ConnectInfo, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, Request, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures::future::join_all;
use serde::Deserialize;
use serde_json::json;
use std::net::SocketAddr;
use std::sync::{Arc, OnceLock};
use std::time::Instant;
use tower_governor::governor::GovernorConfigBuilder;
use tower_governor::key_extractor::KeyExtractor;
use tower_governor::{GovernorError, GovernorLayer};
use tower_http::compression::CompressionLayer;
use tower_http::limit::RequestBodyLimitLayer;

pub struct AppState {
    pub index: TransitIndex,
    pub street: StreetCacheService,
    pub geocode: GeocodeService,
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

#[derive(Clone, Debug)]
pub struct SafeIpKeyExtractor;

impl KeyExtractor for SafeIpKeyExtractor {
    type Key = String;

    fn extract<T>(&self, req: &Request<T>) -> Result<Self::Key, GovernorError> {
        if trust_proxy() {
            if let Some(xri) = req.headers().get("x-real-ip").and_then(|v| v.to_str().ok()) {
                let trimmed = xri.trim();
                if !trimmed.is_empty() {
                    return Ok(trimmed.to_string());
                }
            }
            if let Some(xff) = req.headers().get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
                // Take the rightmost proxy-appended IP, never the client-spoofable leftmost value.
                if let Some(last) = xff.split(',').rev().map(|s| s.trim()).find(|s| !s.is_empty()) {
                    return Ok(last.to_string());
                }
            }
        }
        if let Some(ci) = req.extensions().get::<ConnectInfo<SocketAddr>>() {
            return Ok(ci.0.ip().to_string());
        }
        Ok("local".to_string())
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

async fn get_meta(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    Json(json!({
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
    }))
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

    let (results, offline_fallback) = if skip_remote {
        (local_hits, false)
    } else {
        state
            .geocode
            .finalize_full_search(&clean_q, &state.index, local_hits)
            .await
    };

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

    let (origin_road_dist, dest_road_dist) = if !req.skip_remote_table {
        let origin_stops = collect_ojol_table_stops(&state.index.stops, &req.origin, 12);
        let dest_stops = collect_ojol_table_stops(&state.index.stops, &req.dest, 12);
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
    let max_routes = req.max_routes.clamp(1, 5);
    let out = tokio::task::spawn_blocking(move || {
        compute_point_to_point_alternatives(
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
    Ok(Json(RouteResponse {
        period,
        depart_time: req.depart_time,
        day_type: day_type.to_string(),
        has_optional_short_walk: out.has_optional_short_walk,
        direct_ojol: out.direct_ojol,
        direct_street_m: out.direct_street_m,
        latency_ms,
        routes: out.routes,
    }))
}

async fn post_street_batch(
    State(state): State<Arc<AppState>>,
    Json(req): Json<StreetBatchRequest>,
) -> Result<Json<StreetBatchResponse>, (StatusCode, Json<serde_json::Value>)> {
    if req.jobs.len() > 24 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Maksimal 24 segmen per batch." })),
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

pub fn build_app(state: Arc<AppState>) -> Router {
    let governor_conf = Arc::new(
        GovernorConfigBuilder::default()
            .per_millisecond(125)
            .burst_size(35)
            .key_extractor(SafeIpKeyExtractor)
            .finish()
            .expect("valid governor config"),
    );

    Router::new()
        .route("/healthz", get(healthz))
        .route("/api/meta", get(get_meta))
        .route("/api/network", get(get_network))
        .route("/api/geocode", get(get_geocode))
        .route("/api/reverse", get(get_reverse))
        .route("/api/route", post(post_route))
        .route("/api/street/batch", post(post_street_batch))
        .layer(RequestBodyLimitLayer::new(64 * 1024))
        .layer(CompressionLayer::new())
        .layer(GovernorLayer::new(governor_conf))
        .with_state(state)
}

