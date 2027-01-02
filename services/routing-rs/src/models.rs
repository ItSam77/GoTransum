use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct GraphFile {
    #[serde(default)]
    pub metadata: serde_json::Value,
    pub stops: Vec<Stop>,
    pub lines: Vec<Line>,
    pub headways: Vec<Headway>,
    pub edges: Vec<Edge>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Stop {
    pub id: String,
    pub name: String,
    pub mode: String,
    #[serde(default)]
    pub stop_type: Option<String>,
    #[serde(default)]
    pub direction: Option<String>,
    pub lat: f64,
    pub lon: f64,
    #[serde(default)]
    pub is_interchange: Option<bool>,
    #[serde(default)]
    pub lines: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Line {
    pub id: String,
    pub mode: String,
    #[serde(default)]
    pub service_type: Option<String>,
    #[serde(default)]
    pub fare_idr: Option<u32>,
    pub name: String,
    #[serde(default = "default_line_color")]
    pub color: String,
    #[serde(default)]
    pub text_color: Option<String>,
    #[serde(default)]
    pub first_dep: Option<String>,
    #[serde(default)]
    pub last_dep: Option<String>,
    #[serde(default)]
    pub is_24h: Option<bool>,
    #[serde(default)]
    pub service_windows: Option<Vec<[String; 2]>>,
    #[serde(default)]
    pub service_days: Option<String>,
    #[serde(default)]
    pub schedule_note: Option<String>,
}

fn default_line_color() -> String {
    "#1456b8".to_string()
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Headway {
    pub line_id: String,
    pub period: String,
    pub headway_min_low: f64,
    pub headway_min_high: f64,
    pub confidence: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Edge {
    pub u: String,
    pub v: String,
    pub kind: String,
    #[serde(default)]
    pub line_id: Option<String>,
    #[serde(default)]
    pub dir: Option<i32>,
    pub mode: String,
    #[serde(default)]
    pub stop_type: Option<String>,
    pub min: f64,
    pub conf: String,
}

pub type ShapesMap = HashMap<String, Vec<[f64; 2]>>;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferShape {
    pub coords: Vec<[f64; 2]>,
    #[serde(alias = "distance_m")]
    pub distance_m: u32,
    #[serde(alias = "duration_min")]
    pub duration_min: f64,
    #[serde(default, alias = "street_names")]
    pub street_names: Vec<String>,
    #[serde(default)]
    pub source: String,
    #[serde(default, alias = "connector_type")]
    pub connector_type: Option<String>,
    #[serde(default, alias = "tap_out_required")]
    pub tap_out_required: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Poi {
    pub id: String,
    pub name: String,
    pub category: String,
    pub lat: f64,
    pub lon: f64,
    #[serde(default)]
    pub tags_json: String,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct PoiTags {
    #[serde(default)]
    pub opening_hours: Option<String>,
    #[serde(default)]
    pub website: Option<String>,
    #[serde(default)]
    pub subcategory: Option<String>,
    #[serde(default)]
    pub osm_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct PoiAccess {
    pub poi_id: String,
    pub stop_id: String,
    pub walk_m: u32,
    pub walk_min: f64,
    pub tier: u8,
}


#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct GeoPointInput {
    #[serde(default)]
    pub label: Option<String>,
    pub lat: f64,
    pub lon: f64,
    #[serde(default)]
    pub stop_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct RouteRequest {
    pub origin: GeoPointInput,
    pub dest: GeoPointInput,
    #[serde(default = "default_depart_time")]
    pub depart_time: String,
    #[serde(default = "default_day_type")]
    pub day_type: String,
    #[serde(default = "default_period")]
    pub period: String,
    #[serde(default = "default_true")]
    pub use_integration: bool,
    #[serde(default)]
    pub prefer_ojol_short_walk: bool,
    #[serde(default)]
    pub exclude_mikrotrans: bool,
    #[serde(default = "default_max_routes")]
    pub max_routes: usize,
    #[serde(default)]
    pub skip_remote_table: bool,
}

fn default_depart_time() -> String {
    "10:00".to_string()
}
fn default_day_type() -> String {
    "weekday".to_string()
}
fn default_period() -> String {
    "auto".to_string()
}
fn default_true() -> bool {
    true
}
fn default_max_routes() -> usize {
    3
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AltLineInfo {
    pub line_id: String,
    pub code: String,
    pub line_name: String,
    pub mode: String,
    pub service_type: Option<String>,
    pub color: String,
    pub text_color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RouteLeg {
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dir: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_line_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub service_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fare_idr: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conf: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub schedule_note: Option<String>,
    pub from_stop_id: String,
    pub from_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from_stop_type: Option<String>,
    pub to_stop_id: String,
    pub to_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to_stop_type: Option<String>,
    #[serde(default)]
    pub stops_count: u32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pass_stops: Vec<String>,
    #[serde(default)]
    pub ride_min: f64,
    #[serde(default)]
    pub walk_min: f64,
    #[serde(default)]
    pub wait_low: f64,
    #[serde(default)]
    pub wait_high: f64,
    #[serde(default)]
    pub alt_lines: Vec<AltLineInfo>,
    /// Internal `[lat, lon]` stop chain coordinates
    pub coords: Vec<[f64; 2]>,
    /// GeoJSON `[lon, lat]` sliced route geometry ready for MapLibre GL
    pub geometry: Vec<[f64; 2]>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransitRoute {
    pub stop_id: String,
    pub ride_min: f64,
    pub wait_low: f64,
    pub wait_high: f64,
    pub total_low: f64,
    pub total_high: f64,
    pub total_mid: f64,
    pub transfers: u32,
    pub has_estimated: bool,
    pub lines_used: Vec<String>,
    pub legs: Vec<RouteLeg>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccessStopSummary {
    pub id: String,
    pub name: String,
    pub mode: String,
    pub stop_type: Option<String>,
    pub lat: f64,
    pub lon: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccessMile {
    pub stop: AccessStopSummary,
    pub stop_id: String,
    pub walk_m: u32,
    pub walk_min: f64,
    pub ojol_min: u32,
    pub access_min: f64,
    pub tier: u8,
    pub mode: String,
    #[serde(default)]
    pub converted_from_walk: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OjolEstimate {
    pub dist_km: f64,
    pub fare_low: u32,
    pub fare_high: u32,
    pub time_low: u32,
    pub time_high: u32,
    pub is_estimated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FareItem {
    pub mode: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub amount: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub amount_low: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub amount_high: Option<u32>,
    #[serde(default)]
    pub is_discount: bool,
    pub is_estimated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FareBreakdown {
    pub transit_total: u32,
    pub regular_transit_total: u32,
    pub ojol_low: u32,
    pub ojol_high: u32,
    pub total_low: u32,
    pub total_high: u32,
    pub regular_total_low: u32,
    pub regular_total_high: u32,
    pub items: Vec<FareItem>,
    pub jaklingko_eligible: bool,
    pub jaklingko_applied: bool,
    pub jaklingko_expired_180: bool,
    pub jaklingko_blocked_non_brt_tap_out: bool,
    pub jaklingko_total: Option<u32>,
    pub jaklingko_part: u32,
    pub jaklingko_integrated_part: u32,
    pub jaklingko_km: f64,
    pub jaklingko_savings: u32,
    #[serde(default)]
    pub jaklingko_tap_deducted: u32,
    #[serde(default)]
    pub jaklingko_cashback: u32,
    pub jaklingko_modes: Vec<String>,
    pub non_integrated_modes: Vec<String>,
    pub has_estimated_fare: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RouteOption {
    pub signature: String,
    pub profile: String,
    pub direct_walk_only: bool,
    #[serde(default)]
    pub direct_ojol_only: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub direct_walk_m: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub direct_walk_min: Option<f64>,
    pub first_mile: Option<AccessMile>,
    pub transit_route: TransitRoute,
    pub last_mile: Option<AccessMile>,
    pub total_low: f64,
    pub total_high: f64,
    pub total_mid: f64,
    pub has_estimated: bool,
    pub summary_text: String,
    pub tags: Vec<String>,
    pub fare: FareBreakdown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RouteResponse {
    pub period: String,
    pub depart_time: String,
    pub day_type: String,
    pub has_optional_short_walk: bool,
    pub direct_ojol: OjolEstimate,
    pub direct_street_m: u32,
    pub latency_ms: f64,
    pub routes: Vec<RouteOption>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct LatLon {
    pub lat: f64,
    pub lon: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct StreetJobInput {
    pub slot: String,
    pub from: LatLon,
    pub to: LatLon,
    pub profile: String,
    #[serde(default)]
    pub transfer_key: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct StreetBatchRequest {
    pub jobs: Vec<StreetJobInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StreetSegmentResult {
    pub slot: String,
    /// GeoJSON `[lon, lat]` coordinates for MapLibre
    pub geometry: Vec<[f64; 2]>,
    pub distance_m: u32,
    pub duration_min: f64,
    pub street_names: Vec<String>,
    pub source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub connector_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tap_out_required: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StreetBatchResponse {
    pub results: Vec<Option<StreetSegmentResult>>,
    pub latency_ms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaceSuggestion {
    pub label: String,
    pub sublabel: String,
    pub lat: f64,
    pub lon: f64,
    pub source: String,
    pub stop_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GeocodeResponse {
    pub results: Vec<PlaceSuggestion>,
    pub offline_fallback: bool,
    pub latency_ms: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct RecommendRequest {
    pub origin: GeoPointInput,
    #[serde(default = "default_all")]
    pub category: String,
    #[serde(default = "default_all")]
    pub tier: String,
    #[serde(default)]
    pub search: String,
    #[serde(default = "default_true")]
    pub hide_closed: bool,
    #[serde(default = "default_depart_time")]
    pub depart_time: String,
    #[serde(default = "default_day_type")]
    pub day_type: String,
    #[serde(default = "default_period")]
    pub period: String,
    #[serde(default = "default_true")]
    pub use_integration: bool,
    #[serde(default)]
    pub include_itinerary: bool,
    #[serde(default = "default_itinerary_count")]
    pub itinerary_count: usize,
    #[serde(default = "default_rec_limit")]
    pub limit: usize,
}

fn default_all() -> String {
    "all".to_string()
}
fn default_itinerary_count() -> usize {
    4
}
fn default_rec_limit() -> usize {
    50
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScoreBreakdown {
    pub bobot_kategori: f64,
    pub bobot_akses: f64,
    pub penalti_waktu: f64,
    pub penalti_transfer: f64,
    pub penalti_estimasi: f64,
    pub bonus_data_lengkap: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PoiAccessDto {
    pub stop_id: String,
    pub stop_name: String,
    pub stop_lat: f64,
    pub stop_lon: f64,
    pub walk_m: u32,
    pub walk_min: f64,
    pub tier: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecommendationItem {
    pub poi: Poi,
    pub tags: PoiTags,
    pub category_label: String,
    pub access: PoiAccessDto,
    pub entry_access: AccessMile,
    pub route: TransitRoute,
    pub score: f64,
    pub total_low: f64,
    pub total_high: f64,
    pub total_mid: f64,
    pub last_mile_min: f64,
    pub open_status: String,
    pub arr_hhmm: String,
    pub breakdown: ScoreBreakdown,
    pub fare: FareBreakdown,
    pub route_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ItineraryStep {
    pub step: usize,
    pub item: RecommendationItem,
    pub leg_route: TransitRoute,
    pub leg_access: PoiAccessDto,
    pub leg_total_low: f64,
    pub leg_total_high: f64,
    pub leg_fare: FareBreakdown,
    pub leg_description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecommendResponse {
    pub period: String,
    pub total_matched: usize,
    pub latency_ms: f64,
    pub recommendations: Vec<RecommendationItem>,
    pub itinerary: Vec<ItineraryStep>,
}

