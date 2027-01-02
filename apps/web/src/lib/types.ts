export interface GeoPoint {
  label: string;
  lat: number;
  lon: number;
  stop_id?: string | null;
}

export interface PlaceSuggestion {
  label: string;
  sublabel: string;
  lat: number;
  lon: number;
  source: string;
  stop_id?: string | null;
}

export interface GeocodeResponse {
  results: PlaceSuggestion[];
  offline_fallback: boolean;
  latency_ms: number;
}

export interface AltLineInfo {
  line_id: string;
  code: string;
  line_name: string;
  mode: string;
  service_type?: string | null;
  color: string;
  text_color: string;
}

export interface RouteLeg {
  kind: "ride" | "transfer";
  line_id?: string;
  dir?: number | null;
  line_name?: string;
  display_line_name?: string;
  direction_label?: string | null;
  mode?: string;
  service_type?: string | null;
  fare_idr?: number | null;
  color?: string;
  text_color?: string;
  conf?: string;
  schedule_note?: string | null;
  from_stop_id: string;
  from_name: string;
  from_stop_type?: string | null;
  to_stop_id: string;
  to_name: string;
  to_stop_type?: string | null;
  stops_count: number;
  pass_stops?: string[];
  ride_min: number;
  walk_min: number;
  wait_low: number;
  wait_high: number;
  alt_lines: AltLineInfo[];
  coords: [number, number][];
  geometry: [number, number][]; // [lon, lat] GeoJSON
}

export interface TransitRoute {
  stop_id: string;
  ride_min: number;
  wait_low: number;
  wait_high: number;
  total_low: number;
  total_high: number;
  total_mid: number;
  transfers: number;
  has_estimated: boolean;
  lines_used: string[];
  legs: RouteLeg[];
}

export interface AccessStopSummary {
  id: string;
  name: string;
  mode: string;
  stop_type?: string | null;
  lat: number;
  lon: number;
}

export interface AccessMile {
  stop: AccessStopSummary;
  stop_id: string;
  walk_m: number;
  walk_min: number;
  ojol_min: number;
  access_min: number;
  tier: number;
  mode: string;
  converted_from_walk: boolean;
}

export interface OjolEstimate {
  dist_km: number;
  fare_low: number;
  fare_high: number;
  time_low: number;
  time_high: number;
  is_estimated: boolean;
}

export interface FareItem {
  mode: string;
  label: string;
  amount?: number;
  amount_low?: number;
  amount_high?: number;
  is_discount: boolean;
  is_estimated: boolean;
}

export interface FareBreakdown {
  transit_total: number;
  regular_transit_total: number;
  ojol_low: number;
  ojol_high: number;
  total_low: number;
  total_high: number;
  regular_total_low: number;
  regular_total_high: number;
  items: FareItem[];
  jaklingko_eligible: boolean;
  jaklingko_applied: boolean;
  jaklingko_expired_180: boolean;
  jaklingko_blocked_non_brt_tap_out: boolean;
  jaklingko_total?: number | null;
  jaklingko_part: number;
  jaklingko_integrated_part: number;
  jaklingko_km: number;
  jaklingko_savings: number;
  jaklingko_tap_deducted?: number;
  jaklingko_cashback?: number;
  jaklingko_modes: string[];
  non_integrated_modes: string[];
  has_estimated_fare: boolean;
}

export interface RouteOption {
  signature: string;
  profile: string;
  direct_walk_only: boolean;
  direct_ojol_only?: boolean;
  direct_walk_m?: number;
  direct_walk_min?: number;
  first_mile?: AccessMile | null;
  transit_route: TransitRoute;
  last_mile?: AccessMile | null;
  total_low: number;
  total_high: number;
  total_mid: number;
  has_estimated: boolean;
  summary_text: string;
  tags: string[];
  fare: FareBreakdown;
}

export interface RouteResponse {
  period: string;
  depart_time: string;
  day_type: string;
  has_optional_short_walk: boolean;
  direct_ojol: OjolEstimate;
  direct_street_m: number;
  latency_ms: number;
  routes: RouteOption[];
}

export interface StreetJobInput {
  slot: string;
  from: { lat: number; lon: number };
  to: { lat: number; lon: number };
  profile: "walk" | "ojol" | "transfer";
  transfer_key?: string | null;
}

export interface StreetSegmentResult {
  slot: string;
  geometry: [number, number][]; // [lon, lat]
  distance_m: number;
  duration_min: number;
  street_names: string[];
  source: string;
  connector_type?: "paid_jpo" | "skybridge" | "jpo" | "tunnel" | "underground" | string | null;
  tap_out_required?: boolean | null;
}

export interface StreetBatchResponse {
  results: (StreetSegmentResult | null)[];
  latency_ms: number;
}

export interface StopServingLine {
  id: string;
  code: string;
  name: string;
  mode: string;
  service_type?: string | null;
  color: string;
  text_color: string;
  is_24h: boolean;
  operating_hours?: string | null;
}

export interface StopCuratedConnection {
  to_stop_id: string;
  to_name: string;
  to_mode: string;
  connector_type?: string | null;
  tap_out_required: boolean;
  distance_m: number;
  label?: string | null;
}

export interface StopDetailResponse {
  id: string;
  name: string;
  mode: string;
  stop_type: string;
  lat: number;
  lon: number;
  lines: StopServingLine[];
  connections: StopCuratedConnection[];
}

export interface LinePreviewStop {
  id: string;
  name: string;
  mode: string;
  stop_type: string;
  lat: number;
  lon: number;
}

export interface LineDetailResponse {
  id: string;
  code: string;
  name: string;
  mode: string;
  service_type?: string | null;
  color: string;
  text_color: string;
  is_24h: boolean;
  operating_hours?: string | null;
  paths: [number, number][][];
  stops: LinePreviewStop[];
}

export interface MetaResponse {
  stops_count: number;
  lines_count: number;
  pois_count: number;
  categories: { id: string; label: string }[];
}

export interface PoiAccessDto {
  stop_id: string;
  stop_name: string;
  stop_lat: number;
  stop_lon: number;
  walk_m: number;
  walk_min: number;
  tier: number;
}

export interface RecommendationItem {
  poi: {
    id: string;
    name: string;
    category: string;
    lat: number;
    lon: number;
  };
  tags: {
    opening_hours?: string | null;
    website?: string | null;
    subcategory?: string | null;
  };
  category_label: string;
  access: PoiAccessDto;
  entry_access: AccessMile;
  route: TransitRoute;
  score: number;
  total_low: number;
  total_high: number;
  total_mid: number;
  last_mile_min: number;
  open_status: "open" | "closed" | "unknown";
  arr_hhmm: string;
  breakdown: {
    bobot_kategori: number;
    bobot_akses: number;
    penalti_waktu: number;
    penalti_transfer: number;
    penalti_estimasi: number;
    bonus_data_lengkap: number;
  };
  fare: FareBreakdown;
  route_text: string;
}

export interface ItineraryStep {
  step: number;
  item: RecommendationItem;
  leg_route: TransitRoute;
  leg_access: PoiAccessDto;
  leg_total_low: number;
  leg_total_high: number;
  leg_fare: FareBreakdown;
  leg_description: string;
}

export interface RecommendResponse {
  period: string;
  total_matched: number;
  latency_ms: number;
  recommendations: RecommendationItem[];
  itinerary: ItineraryStep[];
}

export interface MapFocusSegment {
  id: string;
  label: string;
  color: string;
  dashed: boolean;
  coordinates: [number, number][]; // [lon, lat] GeoJSON coords
}

export interface ParsedTripIntent {
  intent_type: "route" | "explore" | "qa";
  origin_query?: string | null;
  dest_query?: string | null;
  search_query?: string | null;
  category?: string | null;
  budget_idr?: number | null;
  depart_time?: string | null;
  day_type?: string | null;
  prefer_modes: string[];
}

export interface NearbyPlaceItem {
  id: string;
  name: string;
  sublabel: string;
  lat: number;
  lon: number;
  distance_m: number;
  walk_min: number;
}

export interface SuggestedLink {
  label: string;
  href: string;
}

export interface AiPlanResponse {
  mode: "route" | "explore" | "answer" | "needs_location";
  used_ai: boolean;
  parsed: ParsedTripIntent;
  budget_matched?: boolean | null;
  message: string;
  origin?: GeoPoint | null;
  dest?: GeoPoint | null;
  routes: RouteOption[];
  recommendations: RecommendationItem[];
  nearby_places?: NearbyPlaceItem[];
  suggested_links?: SuggestedLink[];
  summary: string;
  latency_ms: number;
}

export interface ExplainRoutePayload {
  origin_label: string;
  dest_label: string;
  period: string;
  depart_time: string;
  routes: {
    signature: string;
    total_low: number;
    total_high: number;
    fare_low: number;
    fare_high: number;
    transfers: number;
    modes: string[];
    tags: string[];
  }[];
}

export interface ExplainRouteResponse {
  summary: string;
  used_ai: boolean;
  latency_ms: number;
}

export interface ActiveCommunityAlert {
  line_id: string;
  line_name: string;
  mode: string;
  issue_type: string;
  issue_label: string;
  direction_hint?: string | null;
  summary_id: string;
  report_count: number;
  updated_at_epoch: number;
  source?: "verified_admin" | "community";
  expires_at_epoch?: number | null;
}

export interface ActiveReportsResponse {
  alerts: ActiveCommunityAlert[];
  pending_clusters: number;
  consensus_required: number;
  window_minutes: number;
}

export interface SubmitReportResponse {
  accepted: boolean;
  status: "active" | "pending_consensus" | "needs_corridor" | "rejected_spam";
  message: string;
  classification: {
    is_spam: boolean;
    line_ids: string[];
    direction_hint?: string | null;
    issue_type: string;
    summary_id: string;
    confidence: string;
  };
  consensus_count: number;
  consensus_required: number;
  used_ai: boolean;
}

export type BanjirkuStatusSiaga = "normal" | "siaga_3" | "siaga_2" | "siaga_1";
export type BanjirkuTrend = "naik_cepat" | "naik" | "stabil" | "turun";

export interface BanjirkuWaterLevelProperties {
  stationId: number;
  nama: string;
  sungai: string | null;
  kota: string | null;
  tinggiCm: number;
  deltaCm: number | null;
  trend: BanjirkuTrend;
  statusSiaga: BanjirkuStatusSiaga;
  statusLabel: string;
  statusSymbol: "▲" | "◆" | "●" | "✓" | string;
  markerColor: string;
  measuredAt: string;
  fetchedAt: string;
  isStale: boolean;
  isMock: boolean;
  osmUrl?: string | null;
}

export interface BanjirkuWaterLevelsMetadata {
  mode?: string;
  lastFetchedAt?: string | null;
  latestMeasuredAt?: string | null;
  isStale?: boolean;
  isMock?: boolean;
  staleMessage?: string | null;
  attribution?: string | null;
  totalFeatures?: number;
}

export interface BanjirkuWaterLevelsGeoJson
  extends GeoJSON.FeatureCollection<GeoJSON.Point, BanjirkuWaterLevelProperties> {
  metadata?: BanjirkuWaterLevelsMetadata;
}

export interface BanjirkuNearbyPoint {
  lat: number;
  lon: number;
  label?: string;
}

export interface BanjirkuNearbyMatch {
  stationId: number;
  nama: string;
  sungai: string | null;
  tinggiCm: number;
  deltaCm: number | null;
  trend: BanjirkuTrend;
  statusSiaga: BanjirkuStatusSiaga;
  measuredAt: string;
  minDistanceKm: number;
  nearestPointLabel?: string | null;
  osmUrl?: string | null;
}

export interface BanjirkuNearbyRouteResponse {
  mode?: string;
  meta?: {
    latestMeasuredAt?: string | null;
    lastFetchedAt?: string | null;
    isStale?: boolean;
    isMock?: boolean;
    staleMessage?: string | null;
  };
  radiusKm: number;
  hasAlert: boolean;
  alertCount: number;
  highestStatus: BanjirkuStatusSiaga | null;
  matches: BanjirkuNearbyMatch[];
}

