use crate::graph::TransitIndex;
use crate::models::{LatLon, StreetJobInput, StreetSegmentResult};
use crate::router::haversine_meters;
use crate::shapes::to_geojson_coords;
use moka::future::Cache;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

#[derive(Clone)]
pub struct CachedStreetSegment {
    pub geometry: Vec<[f64; 2]>,
    pub distance_m: u32,
    pub duration_min: f64,
    pub street_names: Vec<String>,
    pub source: String,
}

#[derive(Clone)]
pub struct StreetCacheService {
    client: reqwest::Client,
    route_cache: Cache<String, CachedStreetSegment>,
    table_cache: Cache<String, HashMap<String, u32>>,
    outbound_semaphore: Arc<Semaphore>,
}

impl StreetCacheService {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .user_agent("JakartaTransitGuide/2.0 (transit-wayfinding)")
            .local_address(std::net::IpAddr::V4(std::net::Ipv4Addr::UNSPECIFIED))
            .connect_timeout(Duration::from_secs(2))
            .pool_max_idle_per_host(8)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        let route_cache = Cache::builder()
            .max_capacity(10_000)
            .time_to_live(Duration::from_secs(12 * 3600))
            .build();
        let table_cache = Cache::builder()
            .max_capacity(5_000)
            .time_to_live(Duration::from_secs(6 * 3600))
            .build();

        Self {
            client,
            route_cache,
            table_cache,
            outbound_semaphore: Arc::new(Semaphore::new(16)),
        }
    }

    async fn acquire_outbound_permit(&self) -> Option<OwnedSemaphorePermit> {
        tokio::time::timeout(
            Duration::from_millis(300),
            Arc::clone(&self.outbound_semaphore).acquire_owned(),
        )
        .await
        .ok()?
        .ok()
    }

    pub async fn resolve_job(
        &self,
        index: &TransitIndex,
        job: &StreetJobInput,
    ) -> Option<StreetSegmentResult> {
        if let Some(ref tk) = job.transfer_key {
            let rev_key = tk
                .split_once('|')
                .map(|(a, b)| format!("{b}|{a}"));
            let fwd = index.transfer_shapes.get(tk).map(|ts| (ts, false));
            let curated = fwd.or_else(|| {
                rev_key
                    .as_ref()
                    .and_then(|rk| index.transfer_shapes.get(rk).map(|ts| (ts, true)))
            });
            if let Some((ts, need_rev)) = curated {
                let coords_ordered: Vec<[f64; 2]> = if need_rev {
                    ts.coords.iter().copied().rev().collect()
                } else {
                    ts.coords.clone()
                };
                return Some(StreetSegmentResult {
                    slot: job.slot.clone(),
                    geometry: to_geojson_coords(&coords_ordered),
                    distance_m: ts.distance_m,
                    duration_min: ts.duration_min,
                    street_names: ts.street_names.clone(),
                    source: if ts.source.is_empty() {
                        "curated_skybridge".to_string()
                    } else {
                        ts.source.clone()
                    },
                    connector_type: ts.connector_type.clone(),
                    tap_out_required: ts.tap_out_required,
                });
            }
        }

        let (from_is_stop, to_is_stop) = infer_stop_endpoints(&job.slot, &job.profile);
        let seg = self
            .fetch_street_segment_with_endpoints(
                &job.from,
                &job.to,
                &job.profile,
                from_is_stop,
                to_is_stop,
            )
            .await?;
        Some(StreetSegmentResult {
            slot: job.slot.clone(),
            geometry: seg.geometry,
            distance_m: seg.distance_m,
            duration_min: seg.duration_min,
            street_names: seg.street_names,
            source: seg.source,
            connector_type: None,
            tap_out_required: None,
        })
    }

    pub async fn fetch_street_segment(
        &self,
        from: &LatLon,
        to: &LatLon,
        profile: &str,
    ) -> Option<CachedStreetSegment> {
        let is_transfer = profile == "transfer";
        self.fetch_street_segment_with_endpoints(from, to, profile, is_transfer, is_transfer)
            .await
    }

    pub async fn fetch_street_segment_with_endpoints(
        &self,
        from: &LatLon,
        to: &LatLon,
        profile: &str,
        from_is_stop: bool,
        to_is_stop: bool,
    ) -> Option<CachedStreetSegment> {
        if !from.lat.is_finite()
            || !from.lon.is_finite()
            || !to.lat.is_finite()
            || !to.lon.is_finite()
        {
            return None;
        }

        let straight_m = haversine_meters(from.lat, from.lon, to.lat, to.lon);
        if straight_m < 25.0 {
            return Some(CachedStreetSegment {
                geometry: vec![[from.lon, from.lat], [to.lon, to.lat]],
                distance_m: straight_m.round() as u32,
                duration_min: if profile == "ojol" { 2.0 } else { 1.0 },
                street_names: vec![],
                source: "direct".to_string(),
            });
        }

        let norm_profile = match profile {
            "ojol" => "ojol",
            "transfer" => "transfer",
            _ => "walk",
        };
        let cache_key = format!(
            "{norm_profile}|{}{}|{:.5},{:.5}|{:.5},{:.5}",
            u8::from(from_is_stop),
            u8::from(to_is_stop),
            from.lat, from.lon, to.lat, to.lon
        );

        if let Some(hit) = self.route_cache.get(&cache_key).await {
            return Some(hit);
        }

        let resolved = match norm_profile {
            "ojol" => self.resolve_ojol_segment(from, to, straight_m).await,
            "transfer" => {
                self.resolve_transfer_segment(from, to, straight_m, from_is_stop, to_is_stop)
                    .await
            }
            _ => {
                self.resolve_walk_segment(from, to, straight_m, from_is_stop, to_is_stop)
                    .await
            }
        };

        if let Some(ref seg) = resolved {
            if !matches!(seg.source.as_str(), "direct_walk" | "direct_transfer") {
                self.route_cache.insert(cache_key, seg.clone()).await;
            }
        }
        resolved
    }

    pub async fn fetch_driving_distance_table(
        &self,
        anchor: &LatLon,
        stops: &[(String, f64, f64)],
        direction: &str,
    ) -> Option<HashMap<String, u32>> {
        if !anchor.lat.is_finite() || !anchor.lon.is_finite() || stops.is_empty() {
            return None;
        }
        let valid_stops: Vec<&(String, f64, f64)> = stops
            .iter()
            .filter(|(_, lat, lon)| lat.is_finite() && lon.is_finite())
            .take(12)
            .collect();
        if valid_stops.is_empty() {
            return None;
        }

        let norm_dir = if direction == "to_anchor" {
            "to_anchor"
        } else {
            "from_anchor"
        };
        let mut ids_sorted: Vec<&str> = valid_stops.iter().map(|(id, _, _)| id.as_str()).collect();
        ids_sorted.sort();
        let cache_key = format!(
            "table|{norm_dir}|{:.4},{:.4}|{}",
            anchor.lat,
            anchor.lon,
            ids_sorted.join(",")
        );

        if let Some(hit) = self.table_cache.get(&cache_key).await {
            return Some(hit);
        }

        let mut coords_parts = vec![format!("{},{}", anchor.lon, anchor.lat)];
        for (_, lat, lon) in &valid_stops {
            coords_parts.push(format!("{lon},{lat}"));
        }
        let coords = coords_parts.join(";");
        let dir_param = if norm_dir == "to_anchor" {
            "destinations=0"
        } else {
            "sources=0"
        };

        let url_osrm = format!(
            "https://router.project-osrm.org/table/v1/driving/{coords}?{dir_param}&annotations=distance"
        );
        let url_osm_de = format!(
            "https://routing.openstreetmap.de/routed-car/table/v1/driving/{coords}?{dir_param}&annotations=distance"
        );

        let (res_a, res_b) = tokio::join!(
            self.query_osrm_table(&url_osrm, anchor, &valid_stops, norm_dir),
            self.query_osrm_table(&url_osm_de, anchor, &valid_stops, norm_dir)
        );
        if let Some(out) = res_a.or(res_b) {
            self.table_cache.insert(cache_key, out.clone()).await;
            return Some(out);
        }
        None
    }

    async fn query_osrm_table(
        &self,
        url: &str,
        anchor: &LatLon,
        valid_stops: &[&(String, f64, f64)],
        norm_dir: &str,
    ) -> Option<HashMap<String, u32>> {
        let _permit = self.acquire_outbound_permit().await?;
        let resp = self
            .client
            .get(url)
            .timeout(Duration::from_millis(1800))
            .send()
            .await
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let data: OsrmTableResp = resp.json().await.ok()?;
        let distances = data.distances?;
        let mut out = HashMap::new();
        for (i, (sid, slat, slon)) in valid_stops.iter().enumerate() {
            let d_opt = if norm_dir == "to_anchor" {
                distances.get(i + 1).and_then(|row| row.first()).copied().flatten()
            } else {
                distances.first().and_then(|row| row.get(i + 1)).copied().flatten()
            };
            if let Some(d) = d_opt {
                let straight_m = haversine_meters(anchor.lat, anchor.lon, *slat, *slon);
                if d.is_finite() && d > 0.0 && d <= (straight_m * 6.0).max(3500.0) {
                    out.insert(sid.clone(), d.round() as u32);
                }
            }
        }
        if out.is_empty() {
            None
        } else {
            Some(out)
        }
    }

    async fn resolve_foot_or_valhalla(
        &self,
        from: &LatLon,
        to: &LatLon,
        straight_m: f64,
        is_transfer: bool,
        from_is_stop: bool,
        to_is_stop: bool,
    ) -> Option<CachedStreetSegment> {
        let osrm_profile = if is_transfer { "transfer" } else { "walk" };
        let osrm_url = format!(
            "https://routing.openstreetmap.de/routed-foot/route/v1/foot/{},{};{},{}?overview=full&geometries=geojson&steps=true",
            from.lon, from.lat, to.lon, to.lat
        );
        let fb_url = format!(
            "https://router.project-osrm.org/route/v1/foot/{},{};{},{}?overview=full&geometries=geojson&steps=true",
            from.lon, from.lat, to.lon, to.lat
        );

        if is_transfer || from_is_stop || to_is_stop {
            if let Some(res) = self
                .query_valhalla_pedestrian(
                    from,
                    to,
                    straight_m,
                    is_transfer,
                    from_is_stop,
                    to_is_stop,
                )
                .await
            {
                return Some(res);
            }
            if let Some(res) = self
                .query_osrm_route(&osrm_url, osrm_profile, straight_m, "osrm_foot", from, to)
                .await
            {
                return Some(res);
            }
            if let Some(res) = self
                .query_osrm_route(&fb_url, osrm_profile, straight_m, "osrm_fallback", from, to)
                .await
            {
                return Some(res);
            }
            return build_short_walk_fallback(from, to, straight_m, is_transfer);
        }

        if let Some(res) = self
            .query_osrm_route(&osrm_url, osrm_profile, straight_m, "osrm_foot", from, to)
            .await
        {
            return Some(res);
        }
        if let Some(res) = self
            .query_osrm_route(&fb_url, osrm_profile, straight_m, "osrm_fallback", from, to)
            .await
        {
            return Some(res);
        }
        self.query_valhalla_pedestrian(from, to, straight_m, false, false, false)
            .await
            .or_else(|| build_short_walk_fallback(from, to, straight_m, false))
    }

    async fn resolve_walk_segment(
        &self,
        from: &LatLon,
        to: &LatLon,
        straight_m: f64,
        from_is_stop: bool,
        to_is_stop: bool,
    ) -> Option<CachedStreetSegment> {
        self.resolve_foot_or_valhalla(from, to, straight_m, false, from_is_stop, to_is_stop)
            .await
    }

    async fn resolve_transfer_segment(
        &self,
        from: &LatLon,
        to: &LatLon,
        straight_m: f64,
        from_is_stop: bool,
        to_is_stop: bool,
    ) -> Option<CachedStreetSegment> {
        self.resolve_foot_or_valhalla(from, to, straight_m, true, from_is_stop, to_is_stop)
            .await
    }

    async fn resolve_ojol_segment(
        &self,
        from: &LatLon,
        to: &LatLon,
        straight_m: f64,
    ) -> Option<CachedStreetSegment> {
        let urls = [
            format!(
                "https://routing.openstreetmap.de/routed-car/route/v1/driving/{},{};{},{}?overview=full&geometries=geojson&steps=true",
                from.lon, from.lat, to.lon, to.lat
            ),
            format!(
                "https://router.project-osrm.org/route/v1/driving/{},{};{},{}?overview=full&geometries=geojson&steps=true",
                from.lon, from.lat, to.lon, to.lat
            ),
        ];
        let mut toll_fallback: Option<CachedStreetSegment> = None;
        for url in urls {
            if let Some((res, has_toll)) = self
                .query_osrm_route_inner(&url, "ojol", straight_m, "osrm_car", from, to)
                .await
            {
                if !has_toll {
                    return Some(res);
                }
                if toll_fallback.is_none() {
                    toll_fallback = Some(res);
                }
            }
        }
        if let Some(moto) = self.query_valhalla_motorcycle(from, to, straight_m).await {
            return Some(moto);
        }
        toll_fallback
    }

    async fn query_valhalla_motorcycle(
        &self,
        from: &LatLon,
        to: &LatLon,
        straight_m: f64,
    ) -> Option<CachedStreetSegment> {
        let _permit = self.acquire_outbound_permit().await?;
        let payload = serde_json::json!({
            "locations": [
                { "lat": from.lat, "lon": from.lon },
                { "lat": to.lat, "lon": to.lon }
            ],
            "costing": "motorcycle",
            "costing_options": {
                "motorcycle": {
                    "use_highways": 0.0,
                    "use_tolls": 0.0,
                    "use_ferry": 0.0
                }
            },
            "directions_options": { "units": "kilometers", "language": "id-ID" }
        });

        let resp = self
            .client
            .post("https://valhalla1.openstreetmap.de/route")
            .json(&payload)
            .timeout(Duration::from_millis(4500))
            .send()
            .await
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let data: ValhallaResp = resp.json().await.ok()?;
        let trip = data.trip?;
        let leg = trip.legs.into_iter().next()?;
        let raw_lat_lon = decode_polyline6(&leg.shape, 1e6);
        let distance_m = (trip.summary.length * 1000.0).round() as u32;
        if !is_sane_route(&raw_lat_lon, distance_m, straight_m) {
            return None;
        }
        let anchored = anchor_endpoints(raw_lat_lon, from, to);

        let mut flat_names = Vec::new();
        for m in leg.maneuvers {
            flat_names.extend(m.street_names);
        }
        let street_names = normalize_street_names(flat_names);
        let duration_min = if trip.summary.time > 0.0 {
            ((trip.summary.time / 60.0).round()).max(2.0)
        } else {
            (((distance_m as f64 / 1000.0 / 18.0) * 60.0).round()).max(3.0)
        };

        Some(CachedStreetSegment {
            geometry: to_geojson_coords(&anchored),
            distance_m,
            duration_min,
            street_names,
            source: "valhalla_motorcycle".to_string(),
        })
    }

    async fn query_valhalla_pedestrian(
        &self,
        from: &LatLon,
        to: &LatLon,
        straight_m: f64,
        is_transfer: bool,
        from_is_stop: bool,
        to_is_stop: bool,
    ) -> Option<CachedStreetSegment> {
        let _permit = self.acquire_outbound_permit().await?;
        let stop_radius_m = compute_stop_snap_radius_m(straight_m);
        let loc_from = build_valhalla_pedestrian_location(from, from_is_stop, stop_radius_m);
        let loc_to = build_valhalla_pedestrian_location(to, to_is_stop, stop_radius_m);
        let use_shortest = is_transfer || from_is_stop || to_is_stop;
        let payload = if use_shortest {
            serde_json::json!({
                "locations": [loc_from, loc_to],
                "costing": "pedestrian",
                "costing_options": {
                    "pedestrian": {
                        "step_penalty": 0,
                        "walkway_factor": 0.5,
                        "sidewalk_factor": 0.8,
                        "shortest": true
                    }
                },
                "directions_options": { "units": "kilometers", "language": "id-ID" }
            })
        } else {
            serde_json::json!({
                "locations": [loc_from, loc_to],
                "costing": "pedestrian",
                "costing_options": {
                    "pedestrian": {
                        "step_penalty": 0,
                        "walkway_factor": 0.7
                    }
                },
                "directions_options": { "units": "kilometers", "language": "id-ID" }
            })
        };

        let resp = self
            .client
            .post("https://valhalla1.openstreetmap.de/route")
            .json(&payload)
            .timeout(Duration::from_millis(3500))
            .send()
            .await
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let data: ValhallaResp = resp.json().await.ok()?;
        let trip = data.trip?;
        let leg = trip.legs.into_iter().next()?;
        let raw_lat_lon = decode_polyline6(&leg.shape, 1e6);
        if raw_lat_lon.len() < 2 {
            return None;
        }
        let snap_start_m =
            haversine_meters(from.lat, from.lon, raw_lat_lon[0][0], raw_lat_lon[0][1]);
        let last = raw_lat_lon[raw_lat_lon.len() - 1];
        let snap_end_m = haversine_meters(to.lat, to.lon, last[0], last[1]);
        let extra_anchor_m = if snap_start_m > 12.0 { snap_start_m } else { 0.0 }
            + if snap_end_m > 12.0 { snap_end_m } else { 0.0 };
        let distance_m = ((trip.summary.length * 1000.0) + extra_anchor_m).round() as u32;
        if !is_sane_walk_route(&raw_lat_lon, distance_m, straight_m, is_transfer) {
            return None;
        }
        let snap_limit = if straight_m > 800.0 { 260.0 } else { 220.0 };
        if has_excessive_snap_jump(&raw_lat_lon, from, to, snap_limit) {
            return None;
        }
        let anchored = anchor_endpoints(raw_lat_lon, from, to);

        let mut flat_names = Vec::new();
        for m in leg.maneuvers {
            flat_names.extend(m.street_names);
        }
        let street_names = normalize_street_names(flat_names);
        let duration_min = (((distance_m as f64 / 70.0) * 10.0).round() / 10.0).max(1.0);

        Some(CachedStreetSegment {
            geometry: to_geojson_coords(&anchored),
            distance_m,
            duration_min,
            street_names,
            source: "valhalla_pedestrian".to_string(),
        })
    }

    async fn query_osrm_route(
        &self,
        url: &str,
        profile: &str,
        straight_m: f64,
        source: &str,
        from: &LatLon,
        to: &LatLon,
    ) -> Option<CachedStreetSegment> {
        self.query_osrm_route_inner(url, profile, straight_m, source, from, to)
            .await
            .map(|(seg, _)| seg)
    }

    async fn query_osrm_route_inner(
        &self,
        url: &str,
        profile: &str,
        straight_m: f64,
        source: &str,
        from: &LatLon,
        to: &LatLon,
    ) -> Option<(CachedStreetSegment, bool)> {
        let _permit = self.acquire_outbound_permit().await?;
        let resp = self
            .client
            .get(url)
            .timeout(Duration::from_secs(6))
            .send()
            .await
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let data: OsrmRouteResp = resp.json().await.ok()?;
        let route = data.routes.into_iter().next()?;
        let raw_lat_lon: Vec<[f64; 2]> = route
            .geometry
            .coordinates
            .into_iter()
            .filter_map(|pt| {
                if pt.len() >= 2 && pt[0].is_finite() && pt[1].is_finite() {
                    Some([pt[1], pt[0]])
                } else {
                    None
                }
            })
            .collect();
        let distance_m = route.distance.round().max(0.0) as u32;
        let is_pedestrian = profile == "walk" || profile == "transfer";
        if is_pedestrian {
            if !is_sane_walk_route(&raw_lat_lon, distance_m, straight_m, profile == "transfer") {
                return None;
            }
            let snap_limit = if straight_m > 800.0 { 260.0 } else { 220.0 };
            if has_excessive_snap_jump(&raw_lat_lon, from, to, snap_limit) {
                return None;
            }
        } else if !is_sane_route(&raw_lat_lon, distance_m, straight_m) {
            return None;
        }
        let anchored = anchor_endpoints(raw_lat_lon, from, to);

        let mut step_names = Vec::new();
        if let Some(leg0) = route.legs.into_iter().next() {
            for s in leg0.steps {
                if let Some(n) = s.name {
                    step_names.push(n);
                }
            }
        }
        let has_toll = contains_toll_road_name(&step_names);
        let street_names = normalize_street_names(step_names);
        let duration_min = if is_pedestrian {
            (((distance_m as f64 / 70.0) * 10.0).round() / 10.0).max(1.0)
        } else if route.duration > 0.0 {
            ((route.duration / 60.0).round()).max(2.0)
        } else {
            (((distance_m as f64 / 1000.0 / 18.0) * 60.0).round()).max(3.0)
        };

        Some((
            CachedStreetSegment {
                geometry: to_geojson_coords(&anchored),
                distance_m,
                duration_min,
                street_names,
                source: source.to_string(),
            },
            has_toll,
        ))
    }
}

pub fn decode_polyline6(encoded: &str, precision: f64) -> Vec<[f64; 2]> {
    if encoded.is_empty() {
        return vec![];
    }
    let bytes = encoded.as_bytes();
    let mut index = 0usize;
    let mut lat: i64 = 0;
    let mut lon: i64 = 0;
    let mut coords = Vec::new();

    while index < bytes.len() {
        let mut shift = 0u32;
        let mut result: i64 = 0;
        loop {
            if index >= bytes.len() {
                break;
            }
            let b = (bytes[index] as i64) - 63;
            index += 1;
            result |= (b & 0x1f) << shift;
            shift += 5;
            if b < 0x20 {
                break;
            }
        }
        let dlat = if (result & 1) != 0 {
            !(result >> 1)
        } else {
            result >> 1
        };
        lat += dlat;

        let mut shift = 0u32;
        let mut result: i64 = 0;
        loop {
            if index >= bytes.len() {
                break;
            }
            let b = (bytes[index] as i64) - 63;
            index += 1;
            result |= (b & 0x1f) << shift;
            shift += 5;
            if b < 0x20 {
                break;
            }
        }
        let dlon = if (result & 1) != 0 {
            !(result >> 1)
        } else {
            result >> 1
        };
        lon += dlon;

        coords.push([lat as f64 / precision, lon as f64 / precision]);
    }
    coords
}

fn contains_toll_road_name(names: &[String]) -> bool {
    names.iter().any(|raw| {
        let lower = raw.trim().to_lowercase();
        lower == "tol"
            || lower.contains("jalan tol")
            || lower.starts_with("tol ")
            || lower.contains(" tol ")
            || lower.ends_with(" tol")
    })
}

fn normalize_street_names(raw: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for r in raw {
        let clean = r.trim().to_string();
        if clean.is_empty() || clean == "-" {
            continue;
        }
        let lower = clean.to_lowercase();
        if lower.starts_with("unnamed") {
            continue;
        }
        let is_just_num_suffix = {
            let mut chars = lower.chars();
            let first = chars.next();
            let rest: String = chars.collect();
            first.is_some_and(|c| c.is_ascii_digit())
                && clean.trim_end_matches(|c: char| c.is_ascii_alphabetic()).chars().all(|c| c.is_ascii_digit())
                && rest.len() <= 4
        };
        if is_just_num_suffix {
            continue;
        }
        if seen.insert(lower) {
            out.push(clean);
            if out.len() >= 2 {
                break;
            }
        }
    }
    out
}

fn infer_stop_endpoints(slot: &str, profile: &str) -> (bool, bool) {
    if profile == "transfer" || slot.starts_with("transfer") {
        (true, true)
    } else if slot.starts_with("first-mile") {
        (false, true)
    } else if slot.starts_with("last-mile") {
        (true, false)
    } else {
        (false, false)
    }
}

fn compute_stop_snap_radius_m(straight_m: f64) -> u32 {
    ((straight_m * 0.35).floor() as u32).clamp(15, 35)
}

fn build_valhalla_pedestrian_location(
    pt: &LatLon,
    is_stop: bool,
    stop_radius_m: u32,
) -> serde_json::Value {
    if is_stop {
        serde_json::json!({
            "lat": pt.lat,
            "lon": pt.lon,
            "radius": stop_radius_m,
            "rank_candidates": false
        })
    } else {
        serde_json::json!({
            "lat": pt.lat,
            "lon": pt.lon
        })
    }
}

fn has_excessive_snap_jump(raw_coords: &[[f64; 2]], from: &LatLon, to: &LatLon, max_snap_m: f64) -> bool {
    if raw_coords.len() < 2 {
        return true;
    }
    let snap_start = haversine_meters(from.lat, from.lon, raw_coords[0][0], raw_coords[0][1]);
    let last = raw_coords[raw_coords.len() - 1];
    let snap_end = haversine_meters(to.lat, to.lon, last[0], last[1]);
    snap_start > max_snap_m || snap_end > max_snap_m
}

fn is_sane_route(coords: &[[f64; 2]], distance_m: u32, straight_m: f64) -> bool {
    if coords.len() < 2 {
        return false;
    }
    if (distance_m as f64) > straight_m * 10.0 && distance_m > 3500 {
        return false;
    }
    true
}

fn is_sane_walk_route(
    coords: &[[f64; 2]],
    distance_m: u32,
    straight_m: f64,
    is_transfer: bool,
) -> bool {
    if !is_sane_route(coords, distance_m, straight_m) {
        return false;
    }
    let max_walk_m = if is_transfer {
        (straight_m * 4.5).max(550.0)
    } else {
        (straight_m * 4.5).max(650.0)
    };
    (distance_m as f64) <= max_walk_m
}

fn anchor_endpoints(mut coords: Vec<[f64; 2]>, from: &LatLon, to: &LatLon) -> Vec<[f64; 2]> {
    if !coords.is_empty()
        && haversine_meters(coords[0][0], coords[0][1], from.lat, from.lon) > 12.0
    {
        coords.insert(0, [from.lat, from.lon]);
    }
    if let Some(&last) = coords.last() {
        if haversine_meters(last[0], last[1], to.lat, to.lon) > 12.0 {
            coords.push([to.lat, to.lon]);
        }
    }
    coords
}

#[derive(Deserialize)]
struct OsrmTableResp {
    distances: Option<Vec<Vec<Option<f64>>>>,
}

#[derive(Deserialize)]
struct OsrmRouteResp {
    #[serde(default)]
    routes: Vec<OsrmRoute>,
}

#[derive(Deserialize)]
struct OsrmRoute {
    geometry: OsrmGeometry,
    #[serde(default)]
    distance: f64,
    #[serde(default)]
    duration: f64,
    #[serde(default)]
    legs: Vec<OsrmLeg>,
}

#[derive(Deserialize)]
struct OsrmGeometry {
    coordinates: Vec<Vec<f64>>,
}

#[derive(Deserialize)]
struct OsrmLeg {
    #[serde(default)]
    steps: Vec<OsrmStep>,
}

#[derive(Deserialize)]
struct OsrmStep {
    name: Option<String>,
}

#[derive(Deserialize)]
struct ValhallaResp {
    trip: Option<ValhallaTrip>,
}

#[derive(Deserialize)]
struct ValhallaTrip {
    summary: ValhallaSummary,
    #[serde(default)]
    legs: Vec<ValhallaLeg>,
}

#[derive(Deserialize)]
struct ValhallaSummary {
    #[serde(default)]
    length: f64,
    #[serde(default)]
    time: f64,
}

#[derive(Deserialize)]
struct ValhallaLeg {
    #[serde(default)]
    shape: String,
    #[serde(default)]
    maneuvers: Vec<ValhallaManeuver>,
}

#[derive(Deserialize)]
struct ValhallaManeuver {
    #[serde(default)]
    street_names: Vec<String>,
}

fn build_short_walk_fallback(
    from: &LatLon,
    to: &LatLon,
    straight_m: f64,
    is_transfer: bool,
) -> Option<CachedStreetSegment> {
    if straight_m > 400.0 {
        return None;
    }
    let est_dist = (straight_m * 1.2).round() as u32;
    let speed_m_per_min = if is_transfer { 70.0 } else { 75.0 };
    let duration_min = (((est_dist as f64 / speed_m_per_min) * 10.0).round() / 10.0).max(1.0);
    let geometry = if straight_m <= 85.0 {
        vec![[from.lon, from.lat], [to.lon, to.lat]]
    } else {
        vec![]
    };
    Some(CachedStreetSegment {
        geometry,
        distance_m: est_dist,
        duration_min,
        street_names: vec![],
        source: if is_transfer {
            "direct_transfer".to_string()
        } else {
            "direct_walk".to_string()
        },
    })
}

#[cfg(test)]
mod tests {
    use super::{
        build_short_walk_fallback, build_valhalla_pedestrian_location, compute_stop_snap_radius_m,
        contains_toll_road_name, infer_stop_endpoints, is_sane_walk_route,
    };
    use crate::models::LatLon;

    #[test]
    fn builds_short_walk_fallback_up_to_400m_only() {
        let a = LatLon { lat: -6.289, lon: 106.774 };
        let b = LatLon { lat: -6.287, lon: 106.775 };

        let cross = build_short_walk_fallback(&a, &b, 70.0, true).unwrap();
        assert_eq!(cross.geometry.len(), 2);

        let walk = build_short_walk_fallback(&a, &b, 250.0, false).unwrap();
        assert_eq!(walk.source, "direct_walk");
        assert_eq!(walk.distance_m, 300);
        assert_eq!(walk.duration_min, 4.0);
        assert!(walk.geometry.is_empty());

        let transfer = build_short_walk_fallback(&a, &b, 250.0, true).unwrap();
        assert_eq!(transfer.source, "direct_transfer");
        assert_eq!(transfer.distance_m, 300);
        assert!((transfer.duration_min - 4.3).abs() < 0.05);
        assert!(transfer.geometry.is_empty());

        assert!(build_short_walk_fallback(&a, &b, 450.0, false).is_none());
        assert!(build_short_walk_fallback(&a, &b, 450.0, true).is_none());
    }

    #[test]
    fn detects_indonesian_toll_road_names_without_false_positives() {
        assert!(contains_toll_road_name(&[
            "Jalan Tol Serpong–Cinere".to_string()
        ]));
        assert!(contains_toll_road_name(&["Tol Dalam Kota".to_string()]));
        assert!(contains_toll_road_name(&["Akses Tol Cikupa".to_string()]));
        assert!(contains_toll_road_name(&["Gerbang Tol".to_string()]));

        assert!(!contains_toll_road_name(&[
            "Jalan Pajajaran Raya".to_string(),
            "Jalan Otista Raya".to_string(),
        ]));
        assert!(!contains_toll_road_name(&["Jalan Botol".to_string()]));
    }

    #[test]
    fn rejects_extreme_pedestrian_transfer_detours() {
        let coords = [[-6.207, 106.797], [-6.208, 106.796]];
        assert!(!is_sane_walk_route(&coords, 2_247, 138.0, true));
        assert!(is_sane_walk_route(&coords, 324, 138.0, true));
        assert!(is_sane_walk_route(&coords, 1_464, 397.3, true));
    }

    #[test]
    fn infers_stop_endpoints_from_slot_and_profile() {
        assert_eq!(infer_stop_endpoints("transfer-0", "transfer"), (true, true));
        assert_eq!(infer_stop_endpoints("first-mile", "walk"), (false, true));
        assert_eq!(infer_stop_endpoints("last-mile", "walk"), (true, false));
        assert_eq!(infer_stop_endpoints("direct-walk", "walk"), (false, false));
    }

    #[test]
    fn builds_multi_exit_valhalla_locations_for_stops_only() {
        assert_eq!(compute_stop_snap_radius_m(50.0), 17);
        assert_eq!(compute_stop_snap_radius_m(98.0), 34);
        assert_eq!(compute_stop_snap_radius_m(390.0), 35);

        let pt = LatLon { lat: -6.205702, lon: 106.82223 };
        let stop_loc = build_valhalla_pedestrian_location(&pt, true, 35);
        assert_eq!(stop_loc["radius"], 35);
        assert_eq!(stop_loc["rank_candidates"], false);

        let pin_loc = build_valhalla_pedestrian_location(&pt, false, 35);
        assert!(pin_loc.get("radius").is_none());
        assert!(pin_loc.get("rank_candidates").is_none());
    }
}
