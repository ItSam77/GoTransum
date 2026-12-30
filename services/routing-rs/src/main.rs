use routing_rs::ai::AiService;
use routing_rs::api::{build_app, AppState};
use routing_rs::geocode::GeocodeService;
use routing_rs::graph::TransitIndex;
use routing_rs::reports::ReportService;
use routing_rs::street::StreetCacheService;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let data_dir = std::env::var("DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            let local = PathBuf::from("../../data/build");
            if local.exists() {
                local
            } else {
                PathBuf::from("data/build")
            }
        });

    tracing::info!("Memuat graf transit dari {}", data_dir.display());
    let index = TransitIndex::load_from_dir(&data_dir).expect("Gagal memuat data/build");
    let geocode = GeocodeService::new_with_data_dir(&data_dir);
    let ai = AiService::new();
    let reports = ReportService::new();
    tracing::info!(
        "Graf siap: {} stops, {} lines, {} POIs, {} alamat FTS5, AI Gemini={}",
        index.stops.len(),
        index.lines.len(),
        index.pois.len(),
        geocode.places_count(),
        if ai.is_configured() {
            "aktif"
        } else {
            "fallback-lokal"
        }
    );

    let state = Arc::new(AppState {
        index,
        street: StreetCacheService::new(),
        geocode,
        ai,
        reports,
    });

    routing_rs::telegram::spawn_telegram_bot(Arc::clone(&state));

    let app = build_app(state);
    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(8080);
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Gagal bind port");
    tracing::info!("routing-rs aktif di http://{addr}");
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await
    .expect("Server error");
}

