use crate::fares::{calculate_point_to_point_fare, estimate_ojol_trip};
use crate::graph::{mode_to_code, TransitIndex};
use crate::models::{
    AccessMile, AccessStopSummary, AltLineInfo, FareBreakdown, FareItem, GeoPointInput, Line,
    OjolEstimate, RouteLeg, RouteOption, Stop, TransitRoute,
};
use crate::shapes::{slice_shape_coords, to_geojson_coords};
use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap, HashSet};

pub const MAX_WALK_ACCESS_M: u32 = 750;
pub const SHORT_OJOL_MIN_M: u32 = 300;
pub const SHORT_OJOL_MAX_M: u32 = MAX_WALK_ACCESS_M;

pub fn time_to_minutes(hhmm: &str) -> i32 {
    let mut parts = hhmm.trim().split(':');
    let h = parts.next().and_then(|s| s.parse::<i32>().ok());
    let m = parts.next().and_then(|s| s.parse::<i32>().ok());
    match (h, m) {
        (Some(h), Some(m)) => h * 60 + m,
        _ => 600,
    }
}

pub fn infer_period_for_day(hhmm: &str, day_type: &str) -> &'static str {
    let mins = time_to_minutes(hhmm);
    if !(300..1290).contains(&mins) {
        "night"
    } else if day_type == "weekday" && ((360..=570).contains(&mins) || (990..=1200).contains(&mins))
    {
        "peak"
    } else {
        "offpeak"
    }
}

pub fn infer_period(hhmm: &str) -> &'static str {
    infer_period_for_day(hhmm, "weekday")
}

pub fn is_line_operating_at(
    line_opt: Option<&Line>,
    depart_min: Option<i32>,
    day_type: &str,
    reserve_min: i32,
) -> bool {
    let line = match line_opt {
        Some(l) => l,
        None => return true,
    };

    let s_days = line.service_days.as_deref().unwrap_or("all");
    if s_days == "weekday" && day_type != "weekday" {
        return false;
    }
    if s_days == "weekend" && day_type != "saturday" && day_type != "sunday" {
        return false;
    }
    if s_days == "sunday" && day_type != "sunday" {
        return false;
    }

    let raw_dep = match depart_min {
        Some(d) => d,
        None => return true,
    };
    let dep = raw_dep.rem_euclid(1440);

    if let Some(ref windows) = line.service_windows {
        if !windows.is_empty() {
            return windows.iter().any(|win| {
                let start_m = time_to_minutes(&win[0]);
                let mut end_m = time_to_minutes(&win[1]);
                if end_m <= start_m {
                    end_m += 1440;
                }
                let norm_dep = if dep < start_m && end_m > 1440 {
                    dep + 1440
                } else {
                    dep
                };
                let eff_end = if end_m - start_m > reserve_min {
                    end_m - reserve_min
                } else {
                    end_m
                };
                norm_dep >= start_m && norm_dep <= eff_end
            });
        }
    }

    if line.is_24h.unwrap_or(false) {
        return true;
    }

    let first_min = time_to_minutes(line.first_dep.as_deref().unwrap_or("05:00"));
    let mut last_min = time_to_minutes(line.last_dep.as_deref().unwrap_or("22:00"));
    if last_min <= first_min {
        last_min += 1440;
    }
    let norm_dep = if dep < first_min && last_min > 1440 {
        dep + 1440
    } else {
        dep
    };
    let eff_end = if last_min - first_min > reserve_min {
        last_min - reserve_min
    } else {
        last_min
    };
    norm_dep >= first_min && norm_dep <= eff_end
}

pub fn format_mode_label(mode: &str) -> String {
    match mode {
        "krl" => "KRL".to_string(),
        "mrt" => "MRT".to_string(),
        "lrt_jakarta" => "LRT JKT".to_string(),
        "lrt_jabodebek" => "LRT Jabodebek".to_string(),
        "tj" => "TJ BRT".to_string(),
        "tj_non_brt" => "TJ Non-BRT".to_string(),
        "mikrotrans" => "JakLingko".to_string(),
        other => other.to_uppercase(),
    }
}

pub fn format_range(low: f64, high: f64) -> String {
    let l = low.round() as i64;
    let h = high.round() as i64;
    if l == h {
        format!("{l} mnt")
    } else {
        format!("{l}–{h} mnt")
    }
}

pub const SERVICE_MIN_LAT: f64 = -6.68;
pub const SERVICE_MAX_LAT: f64 = -5.98;
pub const SERVICE_MIN_LON: f64 = 106.18;
pub const SERVICE_MAX_LON: f64 = 107.24;
pub const SERVICE_MAX_NEAREST_STOP_M: f64 = 10_000.0;

pub fn haversine_meters(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
    const R: f64 = 6_371_000.0;
    let d_lat = (lat2 - lat1).to_radians();
    let d_lon = (lon2 - lon1).to_radians();
    let a = (d_lat / 2.0).sin().powi(2)
        + lat1.to_radians().cos() * lat2.to_radians().cos() * (d_lon / 2.0).sin().powi(2);
    2.0 * R * a.sqrt().atan2((1.0 - a).sqrt())
}

pub fn check_service_coverage(index: &TransitIndex, lat: f64, lon: f64) -> Result<(), String> {
    if !lat.is_finite() || !lon.is_finite() {
        return Err("Koordinat lokasi tidak valid.".to_string());
    }
    let in_bbox = (SERVICE_MIN_LAT..=SERVICE_MAX_LAT).contains(&lat)
        && (SERVICE_MIN_LON..=SERVICE_MAX_LON).contains(&lon);

    let mut best: Option<(f64, &str)> = None;
    for s in &index.stops {
        let d = haversine_meters(lat, lon, s.lat, s.lon);
        if best.is_none_or(|(bd, _)| d < bd) {
            best = Some((d, s.name.as_str()));
        }
    }

    if let Some((nearest_m, stop_name)) = best {
        if in_bbox && nearest_m <= SERVICE_MAX_NEAREST_STOP_M {
            return Ok(());
        }
        return Err(format!(
            "Lokasi di luar jangkauan layanan GoTransum (~{:.1} km dari {}). Batas akses hanya sampai ujung jaringan KRL & Jabodetabek (Rangkasbitung, Tangerang, Bogor/Nambo, hingga Cikarang).",
            nearest_m / 1000.0,
            stop_name
        ));
    }

    if in_bbox {
        Ok(())
    } else {
        Err("Lokasi di luar batas jangkauan layanan GoTransum (Jabodetabek & ujung KRL: Rangkasbitung, Tangerang, Bogor/Nambo, Cikarang).".to_string())
    }
}

pub fn is_within_service_coverage(index: &TransitIndex, lat: f64, lon: f64) -> bool {
    check_service_coverage(index, lat, lon).is_ok()
}

fn short_line_code_for_id(line: &Line) -> String {
    if line.mode == "tj" || line.mode == "tj_non_brt" || line.mode == "mikrotrans" {
        if line.id == "TJ_12_FULL" {
            return "12 Penuh".to_string();
        }
        return line.id.strip_prefix("TJ_").unwrap_or(&line.id).to_string();
    }
    if line.mode == "lrt_jabodebek" {
        return if line.id == "LRTJB_CB" {
            "Cibubur".to_string()
        } else {
            "Bekasi".to_string()
        };
    }
    if line.mode == "krl" {
        return match line.id.as_str() {
            "KRL_B" => "Bogor",
            "KRL_BN" => "Nambo",
            "KRL_C" => "Cikarang",
            "KRL_R" => "Rangkas",
            "KRL_T" => "Tangerang",
            "KRL_TP" => "Priok",
            _ => "KRL",
        }
        .to_string();
    }
    line.name.clone()
}

fn natural_cmp(a: &str, b: &str) -> Ordering {
    let mut ia = 0usize;
    let mut ib = 0usize;
    let ba = a.as_bytes();
    let bb = b.as_bytes();
    while ia < ba.len() && ib < bb.len() {
        let da = ba[ia].is_ascii_digit();
        let db = bb[ib].is_ascii_digit();
        if da && db {
            let mut ja = ia;
            while ja < ba.len() && ba[ja].is_ascii_digit() {
                ja += 1;
            }
            let mut jb = ib;
            while jb < bb.len() && bb[jb].is_ascii_digit() {
                jb += 1;
            }
            let na: u64 = std::str::from_utf8(&ba[ia..ja]).unwrap_or("0").parse().unwrap_or(0);
            let nb: u64 = std::str::from_utf8(&bb[ib..jb]).unwrap_or("0").parse().unwrap_or(0);
            match na.cmp(&nb) {
                Ordering::Equal => {
                    ia = ja;
                    ib = jb;
                }
                non_eq => return non_eq,
            }
        } else {
            match ba[ia].to_ascii_lowercase().cmp(&bb[ib].to_ascii_lowercase()) {
                Ordering::Equal => {
                    ia += 1;
                    ib += 1;
                }
                non_eq => return non_eq,
            }
        }
    }
    ba.len().cmp(&bb.len())
}

fn sort_alt_lines(mut alts: Vec<AltLineInfo>, primary_line_id: &str, is_tj_family: bool) -> Vec<AltLineInfo> {
    if !is_tj_family {
        alts.sort_by(|a, b| {
            let ap = a.line_id == primary_line_id;
            let bp = b.line_id == primary_line_id;
            bp.cmp(&ap).then_with(|| natural_cmp(&a.code, &b.code))
        });
        return alts;
    }

    let primary_code = primary_line_id.strip_prefix("TJ_").unwrap_or(primary_line_id);
    let stem_len = primary_code
        .bytes()
        .take_while(|c| c.is_ascii_digit())
        .count();
    let primary_stem = &primary_code[..stem_len];

    alts.sort_by(|a, b| {
        let a_stem = if !primary_stem.is_empty() && a.code.starts_with(primary_stem) { 0 } else { 1 };
        let b_stem = if !primary_stem.is_empty() && b.code.starts_with(primary_stem) { 0 } else { 1 };
        if a_stem != b_stem {
            return a_stem.cmp(&b_stem);
        }
        let a_brt = if a.mode == "tj" { 0 } else { 1 };
        let b_brt = if b.mode == "tj" { 0 } else { 1 };
        if a_brt != b_brt {
            return a_brt.cmp(&b_brt);
        }
        let a_pure = if !a.code.is_empty() && a.code.bytes().all(|c| c.is_ascii_digit()) { 0 } else { 1 };
        let b_pure = if !b.code.is_empty() && b.code.bytes().all(|c| c.is_ascii_digit()) { 0 } else { 1 };
        if a_pure != b_pure {
            return a_pure.cmp(&b_pure);
        }
        if a.code.len() != b.code.len() {
            return a.code.len().cmp(&b.code.len());
        }
        natural_cmp(&a.code, &b.code)
    });
    alts
}

fn find_equivalent_lines_for_leg(
    leg: &RouteLeg,
    index: &TransitIndex,
    period: &str,
    depart_min: Option<i32>,
    day_type: &str,
) -> Vec<AltLineInfo> {
    let leg_line_id = leg.line_id.as_deref().unwrap_or("");
    let leg_mode = leg.mode.as_deref().unwrap_or("");
    let primary_line = index.get_line(leg_line_id);

    let make_entry = |l: &Line| AltLineInfo {
        line_id: l.id.clone(),
        code: short_line_code_for_id(l),
        line_name: l.name.clone(),
        mode: l.mode.clone(),
        service_type: l.service_type.clone(),
        color: l.color.clone(),
        text_color: l
            .text_color
            .clone()
            .unwrap_or_else(|| "#FFFFFF".to_string()),
    };

    let mut by_line_id: HashMap<String, AltLineInfo> = HashMap::new();
    if let Some(pl) = primary_line {
        by_line_id.insert(pl.id.clone(), make_entry(pl));
    }

    let is_tj_family = leg_mode == "tj" || leg_mode == "tj_non_brt";
    let both_brt = (leg.from_stop_type.as_deref() == Some("brt")
        || (leg.from_stop_type.is_none() && leg.from_stop_id.starts_with("tj_brt_")))
        && (leg.to_stop_type.as_deref() == Some("brt")
            || (leg.to_stop_type.is_none() && leg.to_stop_id.starts_with("tj_brt_")));
    let effective_tj_fare =
        |mode: &str, service_type: Option<&str>, fare_idr: Option<u32>| -> u32 {
            let raw = fare_idr.unwrap_or_else(|| match (mode, service_type) {
                ("mikrotrans", _) | (_, Some("mikrotrans")) => 2_000,
                (_, Some("transjabodetabek")) => 10_000,
                _ => 5_000,
            });
            if both_brt && service_type == Some("transjabodetabek") && raw <= 10_000 {
                5_000
            } else {
                raw
            }
        };
    let leg_fare = effective_tj_fare(leg_mode, leg.service_type.as_deref(), leg.fare_idr);

    if let (Some(from_dirs), Some(to_dirs)) = (
        index.stop_to_line_dirs.get(&leg.from_stop_id),
        index.stop_to_line_dirs.get(&leg.to_stop_id),
    ) {
        for ld_key in from_dirs {
            if !to_dirs.contains(ld_key) {
                continue;
            }
            let cand_line_id = ld_key.split('|').next().unwrap_or(ld_key);
            if by_line_id.contains_key(cand_line_id) {
                continue;
            }
            if (leg_line_id == "TJ_12" && cand_line_id == "TJ_12_FULL")
                || (leg_line_id == "TJ_12_FULL" && cand_line_id == "TJ_12")
            {
                continue;
            }
            let has_hw = index
                .headway_map
                .contains_key(&format!("{cand_line_id}|{period}"))
                || (period == "night"
                    && depart_min.is_some()
                    && index
                        .headway_map
                        .contains_key(&format!("{cand_line_id}|offpeak")));
            if !has_hw {
                continue;
            }
            let cand_line = match index.get_line(cand_line_id) {
                Some(l) => l,
                None => continue,
            };
            if !is_line_operating_at(Some(cand_line), depart_min, day_type, 0) {
                continue;
            }
            if is_tj_family {
                if cand_line.mode != "tj" && cand_line.mode != "tj_non_brt" {
                    continue;
                }
                let cand_fare = effective_tj_fare(
                    &cand_line.mode,
                    cand_line.service_type.as_deref(),
                    cand_line.fare_idr,
                );
                if cand_fare != leg_fare {
                    continue;
                }
            } else if cand_line.mode != leg_mode {
                continue;
            }

            let pos_map = match index.line_dir_stops.get(ld_key) {
                Some(m) => m,
                None => continue,
            };
            let u_pos = match pos_map.get(&leg.from_stop_id) {
                Some(p) => p,
                None => continue,
            };
            let v_pos = match pos_map.get(&leg.to_stop_id) {
                Some(p) => p,
                None => continue,
            };

            let mut best_delta = f64::INFINITY;
            for pu in u_pos {
                for pv in v_pos {
                    if pv.idx > pu.idx {
                        let d = pv.cum_min - pu.cum_min;
                        if d >= 0.0 && d < best_delta {
                            best_delta = d;
                        }
                    }
                }
            }
            if best_delta <= leg.ride_min * 1.35 + 4.0 {
                by_line_id.insert(cand_line_id.to_string(), make_entry(cand_line));
            }
        }
    }

    sort_alt_lines(by_line_id.into_values().collect(), leg_line_id, is_tj_family)
}

fn format_leg_display_line_name(leg: &RouteLeg) -> String {
    let alts = &leg.alt_lines;
    let fallback = leg.line_name.clone().unwrap_or_default();
    if alts.len() <= 1 {
        return fallback;
    }
    let mode = leg.mode.as_deref().unwrap_or("");
    let codes: Vec<&str> = alts.iter().map(|a| a.code.as_str()).collect();
    if mode == "tj" || mode == "tj_non_brt" {
        let all_transjabo = alts
            .iter()
            .all(|a| a.service_type.as_deref() == Some("transjabodetabek"));
        let prefix = if all_transjabo { "Transjabo" } else { "TJ" };
        return format!("{prefix} {}", codes.join(" / "));
    }
    if mode == "mikrotrans" {
        return format!("JakLingko {}", codes.join(" / "));
    }
    if mode == "lrt_jabodebek" {
        return format!("LRT Jabodebek ({})", codes.join(" / "));
    }
    if mode == "krl" {
        return format!("KRL ({})", codes.join(" / "));
    }
    fallback
}

#[derive(Clone, Copy, PartialEq)]
struct HeapItem {
    key: u64,
    cost: f64,
}

impl Eq for HeapItem {}

impl Ord for HeapItem {
    fn cmp(&self, other: &Self) -> Ordering {
        other
            .cost
            .partial_cmp(&self.cost)
            .unwrap_or(Ordering::Equal)
            .then_with(|| other.key.cmp(&self.key))
    }
}

impl PartialOrd for HeapItem {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

#[derive(Clone, Copy)]
struct CompactNode {
    stop_idx: usize,
    line_dir_slot: usize,
    last_seq: u16,
    used_lines: [u128; 4],
    ride_min: f64,
    wait_low: f64,
    wait_high: f64,
    transfers: u32,
    has_estimated: bool,
    has_boarded: bool,
    arrived_via_transfer: bool,
    entry_idx: u16,
    prev_node: u32,
    edge_idx: u32,
    board_wait_low: f64,
    board_wait_high: f64,
}

#[inline]
fn bit_has(mask: &[u128; 4], idx: usize) -> bool {
    let w = idx >> 7;
    w < 4 && ((mask[w] >> (idx & 127)) & 1) != 0
}

#[inline]
fn bit_set(mask: &mut [u128; 4], idx: usize) {
    let w = idx >> 7;
    if w < 4 {
        mask[w] |= 1u128 << (idx & 127);
    }
}

#[inline]
fn pack_state_key(stop_idx: usize, line_dir_slot: usize, seq_key: u16) -> u64 {
    ((stop_idx as u64) << 32) | ((line_dir_slot as u64) << 16) | (seq_key as u64)
}

#[derive(Default)]
pub struct SearchOptions<'a> {
    pub transfer_penalty: f64,
    pub mode_multipliers: Option<&'a HashMap<&'static str, f64>>,
    pub exclude_modes: Option<&'a HashSet<&'static str>>,
    pub target_stop_ids: Option<&'a HashSet<String>>,
    pub depart_hhmm: Option<&'a str>,
    pub day_type: &'a str,
}

pub fn attach_route_geometries(route: &mut TransitRoute, index: &TransitIndex) {
    for leg in &mut route.legs {
        if leg.kind != "ride" {
            continue;
        }
        if let Some(ref lid) = leg.line_id {
            let sliced = slice_shape_coords(lid, leg.dir, &leg.coords, &index.shapes_map);
            leg.geometry = to_geojson_coords(&sliced);
        }
    }
}

pub fn compute_shortest_paths_from(
    index: &TransitIndex,
    origin_stop_id: &str,
    period: &str,
    opts: &SearchOptions<'_>,
) -> HashMap<String, TransitRoute> {
    compute_shortest_paths_from_inner(index, origin_stop_id, period, opts, true)
}

pub fn compute_shortest_paths_from_inner(
    index: &TransitIndex,
    origin_stop_id: &str,
    period: &str,
    opts: &SearchOptions<'_>,
    with_geometry: bool,
) -> HashMap<String, TransitRoute> {
    let origin_idx = match index.stop_by_id.get(origin_stop_id) {
        Some(&idx) => idx,
        None => return HashMap::new(),
    };
    let raw = run_transit_dijkstra(
        index,
        &[(origin_idx, 0.0, 0)],
        period,
        opts,
        false,
        false,
        with_geometry,
    );
    raw.into_iter().map(|(k, (_, route))| (k, route)).collect()
}

fn ojol_extra_penalty(mile: &AccessMile, ojol_pen_val: f64) -> f64 {
    if mile.tier == 3 {
        ojol_pen_val + (mile.walk_m as f64 / 1000.0) * 8.0
    } else {
        0.0
    }
}

fn ojol_access_search_cost(mile: &AccessMile, ojol_pen_val: f64) -> f64 {
    mile.access_min + ojol_extra_penalty(mile, ojol_pen_val)
}

#[allow(clippy::too_many_arguments)]
fn compute_shortest_paths_multi_source(
    index: &TransitIndex,
    entries: &[AccessMile],
    period: &str,
    opts: &SearchOptions<'_>,
    ojol_pen_val: f64,
    disallow_initial_transfer: bool,
    disallow_terminal_transfer: bool,
) -> HashMap<String, (usize, TransitRoute)> {
    let mut seeds: Vec<(usize, f64, u16)> = Vec::with_capacity(entries.len());
    for (i, entry) in entries.iter().enumerate() {
        if let Some(&stop_idx) = index.stop_by_id.get(&entry.stop_id) {
            let init_cost = ojol_access_search_cost(entry, ojol_pen_val);
            seeds.push((stop_idx, init_cost, i as u16));
        }
    }
    if seeds.is_empty() {
        return HashMap::new();
    }
    run_transit_dijkstra(
        index,
        &seeds,
        period,
        opts,
        disallow_initial_transfer,
        disallow_terminal_transfer,
        false,
    )
}

#[allow(clippy::too_many_arguments)]
fn reconstruct_route_for_stop(
    index: &TransitIndex,
    nodes: &[CompactNode],
    final_node_idx: u32,
    stop_id: String,
    period: &str,
    depart_min: Option<i32>,
    day_type: &str,
    with_geometry: bool,
) -> (usize, TransitRoute) {
    let final_state = nodes[final_node_idx as usize];

    let mut raw_edges: Vec<(&crate::models::Edge, f64, f64)> = Vec::new();
    let mut cursor = final_node_idx;
    while cursor != u32::MAX {
        let st = &nodes[cursor as usize];
        if st.edge_idx != u32::MAX {
            raw_edges.push((
                &index.all_edges[st.edge_idx as usize],
                st.board_wait_low,
                st.board_wait_high,
            ));
        }
        cursor = st.prev_node;
    }
    raw_edges.reverse();

    let mut legs: Vec<RouteLeg> = Vec::new();
    let mut lines_used: Vec<String> = Vec::new();

    for (e, b_low, b_high) in raw_edges {
        let from_stop = match index.get_stop(&e.u) {
            Some(s) => s,
            None => continue,
        };
        let to_stop = match index.get_stop(&e.v) {
            Some(s) => s,
            None => continue,
        };

        if e.kind == "transfer" {
            let coords = vec![
                [from_stop.lat, from_stop.lon],
                [to_stop.lat, to_stop.lon],
            ];
            legs.push(RouteLeg {
                kind: "transfer".to_string(),
                line_id: None,
                dir: None,
                line_name: None,
                display_line_name: None,
                direction_label: None,
                mode: None,
                service_type: None,
                fare_idr: None,
                color: None,
                text_color: None,
                conf: None,
                schedule_note: None,
                from_stop_id: e.u.clone(),
                from_name: from_stop.name.clone(),
                from_stop_type: from_stop.stop_type.clone(),
                to_stop_id: e.v.clone(),
                to_name: to_stop.name.clone(),
                to_stop_type: to_stop.stop_type.clone(),
                stops_count: 0,
                pass_stops: vec![],
                ride_min: 0.0,
                walk_min: e.min,
                wait_low: 0.0,
                wait_high: 0.0,
                alt_lines: vec![],
                geometry: to_geojson_coords(&coords),
                coords,
            });
            continue;
        }

        let lid = e.line_id.as_deref().unwrap_or("");
        let line_obj = index.get_line(lid);
        if !lines_used.iter().any(|x| x == lid) {
            lines_used.push(lid.to_string());
        }

        let can_append = legs.last().is_some_and(|last| {
            last.kind == "ride"
                && last.line_id.as_deref() == Some(lid)
                && last.dir == e.dir
        });

        if can_append {
            let last = legs.last_mut().unwrap();
            last.pass_stops.push(last.to_name.clone());
            last.to_stop_id = e.v.clone();
            last.to_name = to_stop.name.clone();
            last.to_stop_type = to_stop.stop_type.clone();
            last.stops_count += 1;
            last.ride_min = ((last.ride_min + e.min) * 10.0).round() / 10.0;
            last.coords.push([to_stop.lat, to_stop.lon]);
        } else {
            legs.push(RouteLeg {
                kind: "ride".to_string(),
                line_id: Some(lid.to_string()),
                dir: e.dir,
                line_name: Some(
                    line_obj
                        .map(|l| l.name.clone())
                        .unwrap_or_else(|| lid.to_string()),
                ),
                display_line_name: None,
                direction_label: None,
                mode: Some(e.mode.clone()),
                service_type: line_obj.and_then(|l| l.service_type.clone()),
                fare_idr: line_obj.and_then(|l| l.fare_idr),
                color: Some(
                    line_obj
                        .map(|l| l.color.clone())
                        .unwrap_or_else(|| "#1456b8".to_string()),
                ),
                text_color: Some(
                    line_obj
                        .and_then(|l| l.text_color.clone())
                        .unwrap_or_else(|| "#FFFFFF".to_string()),
                ),
                conf: Some(e.conf.clone()),
                schedule_note: line_obj.and_then(|l| l.schedule_note.clone()),
                from_stop_id: e.u.clone(),
                from_name: from_stop.name.clone(),
                from_stop_type: from_stop.stop_type.clone(),
                to_stop_id: e.v.clone(),
                to_name: to_stop.name.clone(),
                to_stop_type: to_stop.stop_type.clone(),
                stops_count: 1,
                pass_stops: vec![],
                ride_min: e.min,
                walk_min: 0.0,
                wait_low: b_low,
                wait_high: b_high,
                alt_lines: vec![],
                coords: vec![
                    [from_stop.lat, from_stop.lon],
                    [to_stop.lat, to_stop.lon],
                ],
                geometry: vec![],
            });
        }
    }

    let mut elapsed_ride_min = 0.0;
    for leg in &mut legs {
        if leg.kind != "ride" {
            elapsed_ride_min += leg.walk_min;
            continue;
        }
        let leg_depart_min =
            depart_min.map(|d| (d + elapsed_ride_min.round() as i32).rem_euclid(1440));
        leg.alt_lines =
            find_equivalent_lines_for_leg(leg, index, period, leg_depart_min, day_type);
        leg.display_line_name = Some(format_leg_display_line_name(leg));
        leg.direction_label = compute_leg_direction_label(leg, index);
        if with_geometry {
            if let Some(ref lid) = leg.line_id {
                let sliced = slice_shape_coords(lid, leg.dir, &leg.coords, &index.shapes_map);
                leg.geometry = to_geojson_coords(&sliced);
            }
        }
        elapsed_ride_min += leg.ride_min;
    }

    let total_low = ((final_state.ride_min + final_state.wait_low) * 10.0).round() / 10.0;
    let total_high = ((final_state.ride_min + final_state.wait_high) * 10.0).round() / 10.0;
    let total_mid = (((total_low + total_high) / 2.0) * 10.0).round() / 10.0;

    (
        final_state.entry_idx as usize,
        TransitRoute {
            stop_id,
            ride_min: (final_state.ride_min * 10.0).round() / 10.0,
            wait_low: (final_state.wait_low * 10.0).round() / 10.0,
            wait_high: (final_state.wait_high * 10.0).round() / 10.0,
            total_low,
            total_high,
            total_mid,
            transfers: final_state.transfers,
            has_estimated: final_state.has_estimated,
            lines_used,
            legs,
        },
    )
}

#[allow(clippy::too_many_arguments)]
fn run_transit_dijkstra(
    index: &TransitIndex,
    seeds: &[(usize, f64, u16)],
    period: &str,
    opts: &SearchOptions<'_>,
    disallow_initial_transfer: bool,
    disallow_terminal_transfer: bool,
    with_geometry: bool,
) -> HashMap<String, (usize, TransitRoute)> {
    let period_idx = match period {
        "peak" => Some(0usize),
        "offpeak" => Some(1usize),
        "night" => Some(2usize),
        _ => None,
    };

    let mut mult_arr = [1.0f64; 8];
    if let Some(mm) = opts.mode_multipliers {
        for (k, &v) in mm {
            let code = mode_to_code(k) as usize;
            if code < 8 {
                mult_arr[code] = v;
            }
        }
    }
    let mut excl_mask = 0u8;
    if let Some(ex) = opts.exclude_modes {
        for k in ex {
            let code = mode_to_code(k);
            if code < 8 {
                excl_mask |= 1 << code;
            }
        }
    }

    let target_indices: Option<Vec<usize>> = opts.target_stop_ids.map(|set| {
        set.iter()
            .filter_map(|id| index.stop_by_id.get(id).copied())
            .collect()
    });
    let mut is_target_stop = if target_indices.is_some() {
        vec![false; index.stops.len()]
    } else {
        vec![]
    };
    let total_targets = target_indices.as_ref().map_or(0, |v| {
        for &idx in v {
            is_target_stop[idx] = true;
        }
        v.len()
    });

    let transfer_penalty = opts.transfer_penalty;
    let depart_min = opts.depart_hhmm.map(time_to_minutes);
    let day_type = if opts.day_type.is_empty() {
        "weekday"
    } else {
        opts.day_type
    };

    let mut dist: HashMap<u64, (f64, u32)> = HashMap::with_capacity(1024);
    let mut nodes: Vec<CompactNode> = Vec::with_capacity(1024);
    let mut heap = BinaryHeap::with_capacity(512);

    for &(stop_idx, init_cost, entry_idx) in seeds {
        let start_key = pack_state_key(stop_idx, 0, 0);
        let prev_best = dist.get(&start_key).map_or(f64::INFINITY, |x| x.0);
        if init_cost < prev_best {
            let new_idx = nodes.len() as u32;
            nodes.push(CompactNode {
                stop_idx,
                line_dir_slot: 0,
                last_seq: u16::MAX,
                used_lines: [0u128; 4],
                ride_min: 0.0,
                wait_low: 0.0,
                wait_high: 0.0,
                transfers: 0,
                has_estimated: false,
                has_boarded: false,
                arrived_via_transfer: false,
                entry_idx,
                prev_node: u32::MAX,
                edge_idx: u32::MAX,
                board_wait_low: 0.0,
                board_wait_high: 0.0,
            });
            dist.insert(start_key, (init_cost, new_idx));
            heap.push(HeapItem {
                key: start_key,
                cost: init_cost,
            });
        }
    }

    let mut best_by_stop: Vec<Option<(u32, f64)>> = vec![None; index.stops.len()];
    let mut touched_stops: Vec<usize> = Vec::with_capacity(512);
    let mut settled_targets = 0usize;

    while let Some(HeapItem { key, cost }) = heap.pop() {
        let &(best_cost, node_idx) = match dist.get(&key) {
            Some(entry) => entry,
            None => continue,
        };
        if cost > best_cost {
            continue;
        }
        let cur = nodes[node_idx as usize];

        let valid_exit =
            cur.has_boarded && (!disallow_terminal_transfer || !cur.arrived_via_transfer);
        if valid_exit {
            if let Some(ref mut prev_best) = best_by_stop[cur.stop_idx] {
                if cost < prev_best.1 {
                    *prev_best = (node_idx, cost);
                }
            } else {
                best_by_stop[cur.stop_idx] = Some((node_idx, cost));
                touched_stops.push(cur.stop_idx);
                if total_targets > 0 && is_target_stop[cur.stop_idx] {
                    settled_targets += 1;
                    if settled_targets >= total_targets {
                        break;
                    }
                }
            }
        }

        for ce in &index.compact_adj[cur.stop_idx] {
            if ce.is_transfer {
                if !cur.has_boarded && disallow_initial_transfer {
                    continue;
                }
                let next_key = pack_state_key(ce.v_idx, 0, 0);
                let next_cost = cost + ce.min;
                let prev_dist = dist.get(&next_key).map_or(f64::INFINITY, |x| x.0);
                if next_cost < prev_dist {
                    let new_idx = nodes.len() as u32;
                    nodes.push(CompactNode {
                        stop_idx: ce.v_idx,
                        line_dir_slot: 0,
                        last_seq: u16::MAX,
                        used_lines: cur.used_lines,
                        ride_min: cur.ride_min + ce.min,
                        wait_low: cur.wait_low,
                        wait_high: cur.wait_high,
                        transfers: cur.transfers,
                        has_estimated: cur.has_estimated,
                        has_boarded: cur.has_boarded,
                        arrived_via_transfer: true,
                        entry_idx: cur.entry_idx,
                        prev_node: node_idx,
                        edge_idx: ce.orig_edge_idx,
                        board_wait_low: 0.0,
                        board_wait_high: 0.0,
                    });
                    dist.insert(next_key, (next_cost, new_idx));
                    heap.push(HeapItem {
                        key: next_key,
                        cost: next_cost,
                    });
                }
                continue;
            }

            if (excl_mask & (1 << ce.mode_code)) != 0 {
                continue;
            }

            let line_idx = match ce.line_idx {
                Some(li) => li,
                None => continue,
            };
            let dir_slot = (ce.dir.clamp(0, 3)) as usize;
            let edge_line_slot = (line_idx + 1) * 4 + dir_slot;
            let is_same_vehicle = cur.line_dir_slot == edge_line_slot
                && cur.last_seq != u16::MAX
                && ce.seq == cur.last_seq.saturating_add(1);
            let is_new_boarding = !is_same_vehicle;

            let mut add_wait_low = 0.0;
            let mut add_wait_high = 0.0;
            let mut add_transfer = 0u32;

            if is_new_boarding {
                if bit_has(&cur.used_lines, line_idx) {
                    continue;
                }
                let board_min = depart_min.map(|d| {
                    if cur.has_boarded {
                        (d + cur.ride_min.round() as i32).rem_euclid(1440)
                    } else {
                        d
                    }
                });
                let line_obj = &index.lines[line_idx];
                if !is_line_operating_at(Some(line_obj), board_min, day_type, 0) {
                    continue;
                }
                let hw_pair = match period_idx {
                    Some(2) => index.headway_by_line_period[line_idx][2].or_else(|| {
                        if depart_min.is_some() {
                            index.headway_by_line_period[line_idx][1]
                        } else {
                            None
                        }
                    }),
                    Some(pi) => index.headway_by_line_period[line_idx][pi],
                    None => index
                        .headway_map
                        .get(&format!("{}|{period}", line_obj.id))
                        .map(|h| (h.headway_min_low, h.headway_min_high)),
                };
                let (hl, hh) = match hw_pair {
                    Some(p) => p,
                    None => continue,
                };
                add_wait_low = hl / 2.0;
                add_wait_high = hh / 2.0;
                if cur.has_boarded {
                    add_transfer = 1;
                }
            }

            let mode_mult = mult_arr[ce.mode_code as usize];
            let add_wait_mid = ((add_wait_low + add_wait_high) / 2.0) * mode_mult;
            let next_cost =
                cost + ce.min * mode_mult + add_wait_mid + (add_transfer as f64) * transfer_penalty;
            let next_key = pack_state_key(ce.v_idx, edge_line_slot, ce.seq.saturating_add(1));
            let prev_dist = dist.get(&next_key).map_or(f64::INFINITY, |x| x.0);

            if next_cost < prev_dist {
                let mut next_used = cur.used_lines;
                if is_new_boarding {
                    bit_set(&mut next_used, line_idx);
                }
                let new_idx = nodes.len() as u32;
                nodes.push(CompactNode {
                    stop_idx: ce.v_idx,
                    line_dir_slot: edge_line_slot,
                    last_seq: ce.seq,
                    used_lines: next_used,
                    ride_min: cur.ride_min + ce.min,
                    wait_low: cur.wait_low + add_wait_low,
                    wait_high: cur.wait_high + add_wait_high,
                    transfers: cur.transfers + add_transfer,
                    has_estimated: cur.has_estimated || ce.is_estimated,
                    has_boarded: true,
                    arrived_via_transfer: false,
                    entry_idx: cur.entry_idx,
                    prev_node: node_idx,
                    edge_idx: ce.orig_edge_idx,
                    board_wait_low: add_wait_low,
                    board_wait_high: add_wait_high,
                });
                dist.insert(next_key, (next_cost, new_idx));
                heap.push(HeapItem {
                    key: next_key,
                    cost: next_cost,
                });
            }
        }
    }

    let iter_stops: Vec<usize> = match target_indices {
        Some(ts) => ts,
        None => touched_stops,
    };

    let mut routes = HashMap::with_capacity(iter_stops.len());
    for stop_idx in iter_stops {
        let (final_node_idx, _) = match best_by_stop[stop_idx] {
            Some(info) => info,
            None => continue,
        };
        let stop_id = index.stops[stop_idx].id.clone();
        let (entry_idx, tr) = reconstruct_route_for_stop(
            index,
            &nodes,
            final_node_idx,
            stop_id.clone(),
            period,
            depart_min,
            day_type,
            with_geometry,
        );
        routes.insert(stop_id, (entry_idx, tr));
    }

    routes
}

pub fn format_route_description(
    route: &TransitRoute,
    stop_name: &str,
    walk_m: u32,
    walk_min: f64,
    tier: u8,
) -> String {
    let mut parts = Vec::new();
    for leg in &route.legs {
        if leg.kind == "ride" {
            let wait_txt = if leg.wait_high > 0.0 {
                format!(" (tunggu {})", format_range(leg.wait_low, leg.wait_high))
            } else {
                String::new()
            };
            let lname = leg
                .display_line_name
                .as_deref()
                .or(leg.line_name.as_deref())
                .unwrap_or("");
            parts.push(format!(
                "{lname}: {} → {}{}",
                leg.from_name, leg.to_name, wait_txt
            ));
        } else {
            parts.push(format!(
                "pindah jalan kaki ke {} ({} mnt)",
                leg.to_name,
                leg.walk_min.round() as i64
            ));
        }
    }

    if tier == 3 {
        let ojol_min = ((walk_m as f64 / 300.0).round() as u32).max(5);
        parts.push(format!(
            "butuh ojol dari {stop_name}, sekitar {ojol_min} mnt (~{:.1} km)",
            walk_m as f64 / 1000.0
        ));
    } else {
        parts.push(format!(
            "jalan kaki {} mnt ({walk_m} m)",
            walk_min.round() as i64
        ));
    }

    let last_mile_min = if tier == 3 {
        ((walk_m as f64 / 300.0).round() as u32).max(5) as f64
    } else {
        walk_min
    };
    let grand_low = route.total_low + last_mile_min;
    let grand_high = route.total_high + last_mile_min;
    let prefix_est = if route.has_estimated { "estimasi " } else { "" };
    format!(
        "{}. Total {prefix_est}sekitar {}.",
        parts.join(" · "),
        format_range(grand_low, grand_high)
    )
}

fn compute_median_circuity(
    stops: &[&Stop],
    lat: f64,
    lon: f64,
    road_dist_by_stop_id: Option<&HashMap<String, u32>>,
) -> f64 {
    let map = match road_dist_by_stop_id {
        Some(m) if !m.is_empty() => m,
        _ => return 1.25,
    };
    let mut ratios = Vec::new();
    for s in stops {
        if let Some(&d_road) = map.get(&s.id) {
            let d_straight = haversine_meters(lat, lon, s.lat, s.lon);
            if d_straight <= 50.0 {
                continue;
            }
            if d_road > 0 {
                ratios.push(d_road as f64 / d_straight);
            }
        }
    }
    if ratios.is_empty() {
        return 1.25;
    }
    ratios.sort_by(|a, b| a.partial_cmp(b).unwrap_or(Ordering::Equal));
    let mid = ratios.len() / 2;
    let median = if ratios.len() % 2 == 1 {
        ratios[mid]
    } else {
        (ratios[mid - 1] + ratios[mid]) / 2.0
    };
    median.clamp(1.25, 2.5)
}

fn to_access_summary(s: &Stop) -> AccessStopSummary {
    AccessStopSummary {
        id: s.id.clone(),
        name: s.name.clone(),
        mode: s.mode.clone(),
        stop_type: s.stop_type.clone(),
        lat: s.lat,
        lon: s.lon,
    }
}

pub fn find_nearest_access_stops(
    stops: &[&Stop],
    lat: f64,
    lon: f64,
    max_count: usize,
    within_meters: u32,
    road_dist_by_stop_id: Option<&HashMap<String, u32>>,
) -> Vec<AccessMile> {
    let has_road_map = road_dist_by_stop_id.is_some_and(|m| !m.is_empty());
    let fallback_circuity = if has_road_map {
        compute_median_circuity(stops, lat, lon, road_dist_by_stop_id)
    } else {
        1.25
    };

    let mut scored: Vec<AccessMile> = stops
        .iter()
        .map(|s| {
            let d_straight = haversine_meters(lat, lon, s.lat, s.lon);
            let base_walk_m = (d_straight * 1.25).round() as u32;
            let base_tier = if base_walk_m <= 500 {
                1u8
            } else if base_walk_m <= MAX_WALK_ACCESS_M {
                2u8
            } else {
                3u8
            };

            let mut walk_m = base_walk_m;
            if base_tier == 3 && has_road_map {
                let road_map = road_dist_by_stop_id.unwrap();
                walk_m = road_map
                    .get(&s.id)
                    .copied()
                    .unwrap_or_else(|| (d_straight * fallback_circuity).round() as u32);
            }

            let walk_min = (((walk_m as f64 / 75.0) * 10.0).round() / 10.0).max(1.0);
            let tier = if base_tier == 3 || walk_m > MAX_WALK_ACCESS_M {
                3
            } else if walk_m <= 500 {
                1
            } else {
                2
            };
            let ojol_min = ((walk_m as f64 / 300.0).round() as u32).max(5);
            let access_min = if tier == 3 {
                ojol_min as f64
            } else {
                walk_min
            };

            AccessMile {
                stop: to_access_summary(s),
                stop_id: s.id.clone(),
                walk_m,
                walk_min,
                ojol_min,
                access_min,
                tier,
                mode: if tier == 3 { "ojol" } else { "walk" }.to_string(),
                converted_from_walk: false,
            }
        })
        .collect();

    scored.sort_by_key(|a| a.walk_m);
    if scored.is_empty() {
        return vec![];
    }

    let first = scored[0].clone();
    let min_walk_m = first.walk_m;
    let effective_radius = within_meters.max(min_walk_m + 2500);

    let mut picked = vec![first.clone()];
    let mut used_ids: HashSet<String> = HashSet::from([first.stop_id]);
    let mut used_modes: HashSet<String> = HashSet::from([first.stop.mode]);

    let within: Vec<AccessMile> = scored
        .into_iter()
        .skip(1)
        .filter(|x| x.walk_m <= effective_radius)
        .collect();

    // Pass 1: halte seberang / pasangan arah berlawanan (lebih luas untuk hub padat yg bisa dijangkau jalan kaki)
    let hub_cluster = min_walk_m <= 950;
    let paired_cap = if hub_cluster { 12 } else { 2 };
    let paired_delta = if hub_cluster { 550 } else { 600 };
    let mut paired_picked = 0usize;
    for cand in &within {
        if picked.len() >= max_count || paired_picked >= paired_cap {
            break;
        }
        if hub_cluster && cand.walk_m > 950 {
            break;
        }
        if cand.walk_m > min_walk_m + paired_delta {
            break;
        }
        if used_ids.insert(cand.stop_id.clone()) {
            used_modes.insert(cand.stop.mode.clone());
            picked.push(cand.clone());
            paired_picked += 1;
        }
    }

    // Pass 2: moda lain dalam radius adaptif
    for cand in &within {
        if picked.len() >= max_count {
            break;
        }
        if !used_ids.contains(&cand.stop_id) && !used_modes.contains(&cand.stop.mode) {
            used_ids.insert(cand.stop_id.clone());
            used_modes.insert(cand.stop.mode.clone());
            picked.push(cand.clone());
        }
    }

    // Pass 3: sisa slot terdekat
    for cand in &within {
        if picked.len() >= max_count {
            break;
        }
        if used_ids.insert(cand.stop_id.clone()) {
            picked.push(cand.clone());
        }
    }

    picked
}

pub fn collect_ojol_table_stops(
    stops: &[Stop],
    point: &GeoPointInput,
    max_count: usize,
) -> Vec<(String, f64, f64)> {
    if point.stop_id.is_some() || !point.lat.is_finite() || !point.lon.is_finite() {
        return vec![];
    }
    let all_refs: Vec<&Stop> = stops.iter().collect();
    let top_all = find_nearest_access_stops(&all_refs, point.lat, point.lon, 10, 2200, None);
    if top_all.is_empty() {
        return vec![];
    }
    let needs_ojol = top_all[0].tier == 3 || top_all.get(1).is_some_and(|x| x.tier == 3);
    if !needs_ojol {
        return vec![];
    }

    let rail_refs: Vec<&Stop> = stops
        .iter()
        .filter(|s| !matches!(s.mode.as_str(), "tj" | "tj_non_brt" | "mikrotrans"))
        .collect();
    let top_rail = find_nearest_access_stops(&rail_refs, point.lat, point.lon, 2, 2200, None);

    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for cand in top_all.into_iter().chain(top_rail.into_iter()) {
        if out.len() >= max_count {
            break;
        }
        if cand.tier != 3 || !seen.insert(cand.stop_id) {
            continue;
        }
        out.push((cand.stop.id, cand.stop.lat, cand.stop.lon));
    }
    out
}

fn build_p2p_summary_text(
    first_mile: Option<&AccessMile>,
    transit_route: &TransitRoute,
    last_mile: Option<&AccessMile>,
    total_low: f64,
    total_high: f64,
    has_estimated: bool,
) -> String {
    let mut parts = Vec::new();
    if let Some(fm) = first_mile {
        if fm.mode == "walk" {
            parts.push(format!(
                "Jalan kaki {} mnt ({} m) ke {}",
                fm.walk_min.round() as i64,
                fm.walk_m,
                fm.stop.name
            ));
        } else if fm.mode == "ojol" {
            parts.push(format!(
                "Ojol ~{} mnt (~{:.1} km) ke {}",
                fm.ojol_min,
                fm.walk_m as f64 / 1000.0,
                fm.stop.name
            ));
        }
    }

    for leg in &transit_route.legs {
        if leg.kind == "ride" {
            let wait_txt = if leg.wait_high > 0.0 {
                format!(" (tunggu {})", format_range(leg.wait_low, leg.wait_high))
            } else {
                String::new()
            };
            let lname = leg
                .display_line_name
                .as_deref()
                .or(leg.line_name.as_deref())
                .unwrap_or("");
            parts.push(format!("{lname}: {} → {}{}", leg.from_name, leg.to_name, wait_txt));
        } else {
            parts.push(format!(
                "pindah jalan kaki ke {} ({} mnt)",
                leg.to_name,
                leg.walk_min.round() as i64
            ));
        }
    }

    if let Some(lm) = last_mile {
        if lm.mode == "walk" {
            parts.push(format!(
                "jalan kaki {} mnt ({} m) ke tujuan",
                lm.walk_min.round() as i64,
                lm.walk_m
            ));
        } else if lm.mode == "ojol" {
            parts.push(format!(
                "butuh ojol dari {}, sekitar {} mnt (~{:.1} km)",
                lm.stop.name,
                lm.ojol_min,
                lm.walk_m as f64 / 1000.0
            ));
        }
    }

    let prefix_est = if has_estimated { "estimasi " } else { "" };
    format!(
        "{}. Total {prefix_est}sekitar {}.",
        parts.join(" · "),
        format_range(total_low, total_high)
    )
}

struct P2PCandidate {
    score_cost: f64,
    first_mile: AccessMile,
    transit_route: TransitRoute,
    last_mile: AccessMile,
    total_low: f64,
    total_high: f64,
    total_mid: f64,
    has_estimated: bool,
    summary_text: String,
}

#[allow(clippy::too_many_arguments)]
fn collect_p2p_candidates(
    index: &TransitIndex,
    origin: &GeoPointInput,
    dest: &GeoPointInput,
    period: &str,
    max_access_stops: usize,
    within_meters: u32,
    ojol_pen_val: f64,
    transfer_pen_val: f64,
    mode_multipliers: Option<&HashMap<&'static str, f64>>,
    exclude_modes: Option<&HashSet<&'static str>>,
    origin_road_dist: Option<&HashMap<String, u32>>,
    dest_road_dist: Option<&HashMap<String, u32>>,
    depart_hhmm: Option<&str>,
    day_type: &str,
) -> Vec<P2PCandidate> {
    let make_direct = |stop_id: &str| -> Vec<AccessMile> {
        let s = match index.get_stop(stop_id) {
            Some(s) => s,
            None => return vec![],
        };
        if exclude_modes.is_some_and(|ex| ex.contains(s.mode.as_str())) {
            return vec![];
        }
        vec![AccessMile {
            stop: to_access_summary(s),
            stop_id: s.id.clone(),
            walk_m: 0,
            walk_min: 0.0,
            ojol_min: 0,
            access_min: 0.0,
            tier: 1,
            mode: "none".to_string(),
            converted_from_walk: false,
        }]
    };

    let filtered_stops: Vec<&Stop> = index
        .stops
        .iter()
        .filter(|s| !exclude_modes.is_some_and(|ex| ex.contains(s.mode.as_str())))
        .collect();

    let entry_list = match origin.stop_id.as_deref() {
        Some(sid) if !sid.is_empty() => make_direct(sid),
        _ => find_nearest_access_stops(
            &filtered_stops,
            origin.lat,
            origin.lon,
            max_access_stops,
            within_meters,
            origin_road_dist,
        ),
    };

    let exit_list = match dest.stop_id.as_deref() {
        Some(sid) if !sid.is_empty() => make_direct(sid),
        _ => find_nearest_access_stops(
            &filtered_stops,
            dest.lat,
            dest.lon,
            max_access_stops,
            within_meters,
            dest_road_dist,
        ),
    };

    let target_stop_ids: HashSet<String> = exit_list.iter().map(|x| x.stop_id.clone()).collect();
    let search_opts = SearchOptions {
        transfer_penalty: transfer_pen_val,
        mode_multipliers,
        exclude_modes,
        target_stop_ids: Some(&target_stop_ids),
        depart_hhmm,
        day_type,
    };

    let disallow_initial_transfer = origin.stop_id.is_none();
    let disallow_terminal_transfer = dest.stop_id.is_none();
    let check_progress = origin.stop_id.is_none() && dest.stop_id.is_none();

    let mut results = Vec::new();
    let best_by_exit = compute_shortest_paths_multi_source(
        index,
        &entry_list,
        period,
        &search_opts,
        ojol_pen_val,
        disallow_initial_transfer,
        disallow_terminal_transfer,
    );

    for exit in &exit_list {
        let (entry_idx, tr) = match best_by_exit.get(&exit.stop_id) {
            Some((ei, r)) if !r.legs.is_empty() => (*ei, r),
            _ => continue,
        };
        let entry = match entry_list.get(entry_idx) {
            Some(e) => e,
            None => continue,
        };
        let first_leg = &tr.legs[0];
        let last_leg = tr.legs.last().unwrap();
        if disallow_initial_transfer && first_leg.kind == "transfer" {
            continue;
        }
        if disallow_terminal_transfer && last_leg.kind == "transfer" {
            continue;
        }

        if check_progress {
            let d_orig_entry =
                haversine_meters(origin.lat, origin.lon, entry.stop.lat, entry.stop.lon);
            let d_orig_exit =
                haversine_meters(origin.lat, origin.lon, exit.stop.lat, exit.stop.lon);
            let d_entry_dest =
                haversine_meters(entry.stop.lat, entry.stop.lon, dest.lat, dest.lon);
            let d_exit_dest =
                haversine_meters(exit.stop.lat, exit.stop.lon, dest.lat, dest.lon);
            if d_orig_exit <= d_orig_entry + 50.0
                || d_exit_dest >= d_entry_dest - 50.0
                || d_orig_exit <= 550.0
            {
                continue;
            }
        }

        let total_low =
            ((entry.access_min + tr.total_low + exit.access_min) * 10.0).round() / 10.0;
        let total_high =
            ((entry.access_min + tr.total_high + exit.access_min) * 10.0).round() / 10.0;
        let total_mid = (((total_low + total_high) / 2.0) * 10.0).round() / 10.0;
        let ojol_pen =
            ojol_extra_penalty(entry, ojol_pen_val) + ojol_extra_penalty(exit, ojol_pen_val);
        let score_cost = total_mid + (tr.transfers as f64) * transfer_pen_val + ojol_pen;

        let summary_text = build_p2p_summary_text(
            Some(entry),
            tr,
            Some(exit),
            total_low,
            total_high,
            tr.has_estimated,
        );

        results.push(P2PCandidate {
            score_cost,
            first_mile: entry.clone(),
            transit_route: tr.clone(),
            last_mile: exit.clone(),
            total_low,
            total_high,
            total_mid,
            has_estimated: tr.has_estimated,
            summary_text,
        });
    }

    results.sort_by(|a, b| {
        a.score_cost
            .partial_cmp(&b.score_cost)
            .unwrap_or(Ordering::Equal)
    });
    results
}

fn ojol_meters_for_mile(mile: Option<&AccessMile>) -> u32 {
    mile.filter(|m| m.mode == "ojol").map_or(0, |m| m.walk_m)
}

fn max_ojol_for_nearest_stop(nearest_stop_m: u32) -> u32 {
    if nearest_stop_m <= MAX_WALK_ACCESS_M {
        1_500
    } else if nearest_stop_m <= 2_500 {
        nearest_stop_m.saturating_add(1_200)
    } else {
        let extra = ((nearest_stop_m as u64 * 40) / 100).clamp(1_200, 2_000) as u32;
        nearest_stop_m.saturating_add(extra)
    }
}

fn total_ojol_meters(first: Option<&AccessMile>, last: Option<&AccessMile>) -> u32 {
    ojol_meters_for_mile(first) + ojol_meters_for_mile(last)
}

fn dominates_cost_speed(better: &RouteOption, worse: &RouteOption) -> bool {
    let not_worse = better.fare.total_low <= worse.fare.total_low
        && better.fare.total_high <= worse.fare.total_high
        && better.total_mid <= worse.total_mid;
    let strictly_better = better.fare.total_low < worse.fare.total_low
        || better.fare.total_high < worse.fare.total_high
        || better.total_mid < worse.total_mid
        || better.transit_route.transfers < worse.transit_route.transfers;
    not_worse && strictly_better
}

fn compute_pareto_dominated_flags(routes: &[RouteOption]) -> Vec<bool> {
    (0..routes.len())
        .map(|i| (0..routes.len()).any(|j| i != j && dominates_cost_speed(&routes[j], &routes[i])))
        .collect()
}

fn cmp_cheapest_fastest(a: &RouteOption, b: &RouteOption) -> Ordering {
    a.fare
        .total_low
        .cmp(&b.fare.total_low)
        .then_with(|| a.fare.total_high.cmp(&b.fare.total_high))
        .then_with(|| a.total_mid.partial_cmp(&b.total_mid).unwrap_or(Ordering::Equal))
        .then_with(|| a.total_low.partial_cmp(&b.total_low).unwrap_or(Ordering::Equal))
        .then_with(|| a.transit_route.transfers.cmp(&b.transit_route.transfers))
        .then_with(|| a.signature.cmp(&b.signature))
}

pub struct P2PAlternativesOutput {
    pub routes: Vec<RouteOption>,
    pub direct_ojol: OjolEstimate,
    pub direct_street_m: u32,
    pub has_optional_short_walk: bool,
}

fn build_direct_ojol_option(direct_ojol: &OjolEstimate, direct_street_m: u32) -> RouteOption {
    let empty_tr = TransitRoute {
        stop_id: String::new(),
        ride_min: 0.0,
        wait_low: 0.0,
        wait_high: 0.0,
        total_low: 0.0,
        total_high: 0.0,
        total_mid: 0.0,
        transfers: 0,
        has_estimated: false,
        lines_used: vec![],
        legs: vec![],
    };
    let low = direct_ojol.time_low as f64;
    let high = direct_ojol.time_high as f64;
    let mid = (((low + high) / 2.0) * 10.0).round() / 10.0;
    let fare = FareBreakdown {
        transit_total: 0,
        regular_transit_total: 0,
        ojol_low: direct_ojol.fare_low,
        ojol_high: direct_ojol.fare_high,
        total_low: direct_ojol.fare_low,
        total_high: direct_ojol.fare_high,
        regular_total_low: direct_ojol.fare_low,
        regular_total_high: direct_ojol.fare_high,
        items: vec![FareItem {
            mode: "ojol".to_string(),
            label: format!("Ojol Langsung (~{:.1} km, estimasi)", direct_ojol.dist_km),
            amount: None,
            amount_low: Some(direct_ojol.fare_low),
            amount_high: Some(direct_ojol.fare_high),
            is_discount: false,
            is_estimated: true,
        }],
        jaklingko_eligible: false,
        jaklingko_applied: false,
        jaklingko_expired_180: false,
        jaklingko_blocked_non_brt_tap_out: false,
        jaklingko_total: None,
        jaklingko_part: 0,
        jaklingko_integrated_part: 0,
        jaklingko_km: 0.0,
        jaklingko_savings: 0,
        jaklingko_tap_deducted: 0,
        jaklingko_cashback: 0,
        jaklingko_modes: vec![],
        non_integrated_modes: vec![],
        has_estimated_fare: true,
    };
    RouteOption {
        signature: "direct_ojol".to_string(),
        profile: "direct_ojol".to_string(),
        direct_walk_only: false,
        direct_ojol_only: true,
        direct_walk_m: Some(direct_street_m),
        direct_walk_min: Some(mid),
        first_mile: None,
        transit_route: empty_tr,
        last_mile: None,
        total_low: low,
        total_high: high,
        total_mid: mid,
        has_estimated: true,
        summary_text: format!(
            "Naik ojol langsung ke tujuan sekitar {}-{} mnt (~{:.1} km, estimasi).",
            direct_ojol.time_low, direct_ojol.time_high, direct_ojol.dist_km
        ),
        tags: vec!["Ojol Langsung".to_string()],
        fare,
    }
}

pub fn compute_leg_direction_label(leg: &RouteLeg, index: &TransitIndex) -> Option<String> {
    if leg.kind != "ride" {
        return None;
    }
    let lid = leg.line_id.as_deref()?;
    let dir = leg.dir.unwrap_or(0);
    let key = format!("{lid}|{dir}");
    let chain = index.line_dir_chain.get(&key)?;
    if chain.len() < 2 {
        return None;
    }

    let start_stop = index.get_stop(&chain[0])?;
    let end_stop = index.get_stop(chain.last()?)?;
    let line_name = index
        .get_line(lid)
        .map(|l| l.name.as_str())
        .or(leg.line_name.as_deref())
        .unwrap_or(lid);
    let parsed_endpoints = parse_line_endpoints(line_name);

    if lid == "KRL_C" {
        let turn_idx = farthest_chain_index(chain, start_stop, index);
        let (from_idx, to_idx) = find_leg_chain_span(
            chain,
            &leg.from_stop_id,
            &leg.to_stop_id,
            leg.stops_count as usize,
        );
        let outbound_via = if dir == 0 {
            "via Pasar Senen"
        } else {
            "via Manggarai"
        };
        let return_via = if dir == 0 {
            "via Manggarai"
        } else {
            "via Pasar Senen"
        };
        return if to_idx <= turn_idx || (from_idx < turn_idx && from_idx + to_idx <= turn_idx * 2) {
            Some(format!("Cikarang → Kampung Bandan ({outbound_via})"))
        } else {
            Some(format!("Kampung Bandan → Cikarang ({return_via})"))
        };
    }

    if chain.first() == chain.last() {
        let turn_idx = farthest_chain_index(chain, start_stop, index);
        let turn_stop_name = index
            .get_stop(&chain[turn_idx])
            .map(|s| clean_terminal_name(&s.name))
            .unwrap_or_default();
        let start_clean = clean_terminal_name(&start_stop.name);
        let (orig_label, turn_label) = match parsed_endpoints {
            Some((a, b)) => {
                if endpoint_overlap(&start_clean, &b) > endpoint_overlap(&start_clean, &a) {
                    (b, a)
                } else {
                    (a, b)
                }
            }
            None => (start_clean, turn_stop_name),
        };
        let (from_idx, to_idx) = find_leg_chain_span(
            chain,
            &leg.from_stop_id,
            &leg.to_stop_id,
            leg.stops_count as usize,
        );
        return if to_idx <= turn_idx || (from_idx < turn_idx && from_idx + to_idx <= turn_idx * 2) {
            Some(format!("{orig_label} → {turn_label}"))
        } else {
            Some(format!("{turn_label} → {orig_label}"))
        };
    }

    let first_name = clean_terminal_name(&start_stop.name);
    let last_name = clean_terminal_name(&end_stop.name);
    if let Some((a, b)) = parsed_endpoints {
        let ab = endpoint_overlap(&first_name, &a) + endpoint_overlap(&last_name, &b);
        let ba = endpoint_overlap(&first_name, &b) + endpoint_overlap(&last_name, &a);
        if ab > ba {
            return Some(format!("{a} → {b}"));
        }
        if ba > ab {
            return Some(format!("{b} → {a}"));
        }
    }
    Some(format!("{first_name} → {last_name}"))
}

fn clean_terminal_name(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    for suffix in [" Bank Syariah Indonesia", " Bank Jakarta", " Bank DKI"] {
        if s.len() >= suffix.len()
            && s[s.len() - suffix.len()..].eq_ignore_ascii_case(suffix)
        {
            s.truncate(s.len() - suffix.len());
            s = s.trim().to_string();
        }
    }
    s
}

fn parse_line_endpoints(line_name: &str) -> Option<(String, String)> {
    let body = line_name
        .split_once(':')
        .map(|(_, rest)| rest.trim())
        .unwrap_or_else(|| line_name.trim());
    let body = body
        .split(" via ")
        .next()
        .unwrap_or(body)
        .trim();
    let (a, b) = body
        .split_once(" - ")
        .or_else(|| body.split_once(" – "))?;
    let a = a.trim();
    let b = b.trim();
    if a.is_empty() || b.is_empty() {
        return None;
    }
    Some((a.to_string(), b.to_string()))
}

fn endpoint_overlap(stop_name: &str, term: &str) -> usize {
    let s_low = stop_name.to_ascii_lowercase();
    let t_low = term.to_ascii_lowercase();
    let mut score = 0usize;
    if s_low.contains(&t_low) || t_low.contains(&s_low) {
        score += 3;
    }
    let s_words: HashSet<String> = s_low
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| w.len() >= 2)
        .map(|w| w.to_string())
        .collect();
    for w in t_low
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| w.len() >= 2)
    {
        if s_words.contains(w) {
            score += 2;
        }
    }
    score
}

fn farthest_chain_index(chain: &[String], start_stop: &Stop, index: &TransitIndex) -> usize {
    let mut best_i = chain.len() / 2;
    let mut best_d = -1.0_f64;
    for (i, sid) in chain.iter().enumerate() {
        if let Some(s) = index.get_stop(sid) {
            let d = haversine_meters(start_stop.lat, start_stop.lon, s.lat, s.lon);
            if d > best_d {
                best_d = d;
                best_i = i;
            }
        }
    }
    best_i
}

fn find_leg_chain_span(
    chain: &[String],
    from_stop_id: &str,
    to_stop_id: &str,
    stops_count: usize,
) -> (usize, usize) {
    if stops_count > 0 {
        for i in 0..chain.len() {
            if chain[i] == from_stop_id
                && chain.get(i + stops_count).map(String::as_str) == Some(to_stop_id)
            {
                return (i, i + stops_count);
            }
        }
    }
    let mut best: Option<(usize, usize, usize)> = None;
    for (i, fs) in chain.iter().enumerate() {
        if fs != from_stop_id {
            continue;
        }
        for (j, ts) in chain.iter().enumerate().skip(i + 1) {
            if ts != to_stop_id {
                continue;
            }
            let diff = (j - i).abs_diff(stops_count);
            if best.is_none_or(|(_, _, bd)| diff < bd) {
                best = Some((i, j, diff));
            }
        }
    }
    if let Some((i, j, _)) = best {
        return (i, j);
    }
    let fallback_i = chain.iter().position(|s| s == from_stop_id).unwrap_or(0);
    let fallback_j = chain
        .iter()
        .enumerate()
        .skip(fallback_i)
        .find(|(_, s)| s.as_str() == to_stop_id)
        .map(|(j, _)| j)
        .unwrap_or(fallback_i.saturating_add(stops_count).min(chain.len() - 1));
    (fallback_i, fallback_j)
}

#[allow(clippy::too_many_arguments)]
pub fn compute_point_to_point_alternatives(
    index: &TransitIndex,
    origin: &GeoPointInput,
    dest: &GeoPointInput,
    period: &str,
    depart_hhmm: &str,
    day_type: &str,
    use_integration: bool,
    prefer_ojol_short_walk: bool,
    origin_road_dist: Option<&HashMap<String, u32>>,
    dest_road_dist: Option<&HashMap<String, u32>>,
    max_routes: usize,
) -> P2PAlternativesOutput {
    compute_point_to_point_alternatives_with_options(
        index,
        origin,
        dest,
        period,
        depart_hhmm,
        day_type,
        use_integration,
        prefer_ojol_short_walk,
        origin_road_dist,
        dest_road_dist,
        max_routes,
        false,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn compute_point_to_point_alternatives_with_options(
    index: &TransitIndex,
    origin: &GeoPointInput,
    dest: &GeoPointInput,
    period: &str,
    depart_hhmm: &str,
    day_type: &str,
    use_integration: bool,
    prefer_ojol_short_walk: bool,
    origin_road_dist: Option<&HashMap<String, u32>>,
    dest_road_dist: Option<&HashMap<String, u32>>,
    max_routes: usize,
    exclude_mikrotrans: bool,
) -> P2PAlternativesOutput {
    let mut origin_eff = origin.clone();
    let mut dest_eff = dest.clone();
    if exclude_mikrotrans {
        if let Some(ref sid) = origin_eff.stop_id {
            if index
                .get_stop(sid)
                .is_some_and(|s| s.mode == "mikrotrans")
            {
                origin_eff.stop_id = None;
            }
        }
        if let Some(ref sid) = dest_eff.stop_id {
            if index
                .get_stop(sid)
                .is_some_and(|s| s.mode == "mikrotrans")
            {
                dest_eff.stop_id = None;
            }
        }
    }
    let origin = &origin_eff;
    let dest = &dest_eff;
    let direct_straight = haversine_meters(origin.lat, origin.lon, dest.lat, dest.lon);
    let direct_street_m = (direct_straight * 1.25).round() as u32;
    let direct_walk_min = (((direct_street_m as f64 / 75.0) * 10.0).round() / 10.0).max(1.0);
    let direct_ojol = estimate_ojol_trip(direct_street_m);

    if direct_street_m <= 600 {
        let empty_tr = TransitRoute {
            stop_id: String::new(),
            ride_min: 0.0,
            wait_low: 0.0,
            wait_high: 0.0,
            total_low: 0.0,
            total_high: 0.0,
            total_mid: 0.0,
            transfers: 0,
            has_estimated: false,
            lines_used: vec![],
            legs: vec![],
        };
        let fare = calculate_point_to_point_fare(
            true,
            &empty_tr,
            None,
            None,
            direct_walk_min,
            period,
            use_integration,
        );
        let walk_opt = RouteOption {
            signature: "direct_walk".to_string(),
            profile: "direct_walk".to_string(),
            direct_walk_only: true,
            direct_ojol_only: false,
            direct_walk_m: Some(direct_street_m),
            direct_walk_min: Some(direct_walk_min),
            first_mile: None,
            transit_route: empty_tr,
            last_mile: None,
            total_low: direct_walk_min,
            total_high: direct_walk_min,
            total_mid: direct_walk_min,
            has_estimated: false,
            summary_text: format!(
                "Cukup jalan kaki langsung sekitar {} mnt ({direct_street_m} m) tanpa perlu naik transit.",
                direct_walk_min.round() as i64
            ),
            tags: vec!["Jalan Kaki".to_string()],
            fare,
        };
        return P2PAlternativesOutput {
            routes: vec![walk_opt],
            direct_ojol,
            direct_street_m,
            has_optional_short_walk: false,
        };
    }

    struct ProfileDef {
        name: &'static str,
        max_access_stops: usize,
        within_meters: u32,
        transfer_penalty: f64,
        ojol_penalty: f64,
        mode_multipliers: Option<HashMap<&'static str, f64>>,
        exclude_modes: Option<HashSet<&'static str>>,
    }

    let profiles = vec![
        ProfileDef {
            name: "fastest",
            max_access_stops: 18,
            within_meters: 2000,
            transfer_penalty: 5.0,
            ojol_penalty: 10.0,
            mode_multipliers: Some(HashMap::from([("mikrotrans", 1.15)])),
            exclude_modes: None,
        },
        ProfileDef {
            name: "fewest_transfers",
            max_access_stops: 18,
            within_meters: 2000,
            transfer_penalty: 18.0,
            ojol_penalty: 10.0,
            mode_multipliers: Some(HashMap::from([("mikrotrans", 1.1)])),
            exclude_modes: None,
        },
        ProfileDef {
            name: "cheapest",
            max_access_stops: 18,
            within_meters: 2000,
            transfer_penalty: 6.0,
            ojol_penalty: 30.0,
            mode_multipliers: Some(HashMap::from([
                ("mrt", 1.65),
                ("lrt_jabodebek", 1.65),
                ("lrt_jakarta", 1.25),
                ("tj", 0.9),
                ("tj_non_brt", 0.95),
                ("mikrotrans", 0.85),
                ("krl", 0.95),
            ])),
            exclude_modes: None,
        },
        ProfileDef {
            name: "rail_only",
            max_access_stops: 10,
            within_meters: 2200,
            transfer_penalty: 6.0,
            ojol_penalty: 14.0,
            mode_multipliers: None,
            exclude_modes: Some(HashSet::from(["tj", "tj_non_brt", "mikrotrans"])),
        },
        ProfileDef {
            name: "brt_focus",
            max_access_stops: 18,
            within_meters: 2000,
            transfer_penalty: 6.0,
            ojol_penalty: 14.0,
            mode_multipliers: Some(HashMap::from([
                ("mrt", 2.2),
                ("lrt_jabodebek", 2.2),
                ("krl", 1.5),
                ("tj", 0.7),
                ("tj_non_brt", 0.85),
                ("mikrotrans", 1.0),
            ])),
            exclude_modes: None,
        },
        ProfileDef {
            name: "mrt_focus",
            max_access_stops: 18,
            within_meters: 2200,
            transfer_penalty: 6.0,
            ojol_penalty: 12.0,
            mode_multipliers: Some(HashMap::from([
                ("mrt", 0.65),
                ("tj", 1.6),
                ("tj_non_brt", 1.6),
                ("mikrotrans", 1.1),
                ("krl", 1.1),
            ])),
            exclude_modes: None,
        },
        ProfileDef {
            name: "bus_only",
            max_access_stops: 18,
            within_meters: 2000,
            transfer_penalty: 6.0,
            ojol_penalty: 16.0,
            mode_multipliers: Some(HashMap::from([
                ("tj", 0.9),
                ("tj_non_brt", 0.9),
                ("mikrotrans", 1.05),
            ])),
            exclude_modes: Some(HashSet::from(["krl", "mrt", "lrt_jakarta", "lrt_jabodebek"])),
        },
        ProfileDef {
            name: "no_mikrotrans",
            max_access_stops: 18,
            within_meters: 2000,
            transfer_penalty: 5.0,
            ojol_penalty: 12.0,
            mode_multipliers: None,
            exclude_modes: Some(HashSet::from(["mikrotrans"])),
        },
    ];

    let mut unique_map: HashMap<String, RouteOption> = HashMap::new();
    for prof in &profiles {
        if exclude_mikrotrans && prof.name == "no_mikrotrans" {
            continue;
        }
        let merged_exclude = if exclude_mikrotrans {
            let mut ex = prof.exclude_modes.clone().unwrap_or_default();
            ex.insert("mikrotrans");
            Some(ex)
        } else {
            prof.exclude_modes.clone()
        };
        let cands = collect_p2p_candidates(
            index,
            origin,
            dest,
            period,
            prof.max_access_stops,
            prof.within_meters,
            prof.ojol_penalty,
            prof.transfer_penalty,
            prof.mode_multipliers.as_ref(),
            merged_exclude.as_ref(),
            origin_road_dist,
            dest_road_dist,
            Some(depart_hhmm),
            day_type,
        );

        for mut res in cands {
            if exclude_mikrotrans {
                for leg in &mut res.transit_route.legs {
                    if leg.kind != "ride" {
                        continue;
                    }
                    let prev_len = leg.alt_lines.len();
                    leg.alt_lines.retain(|a| a.mode != "mikrotrans");
                    if leg.alt_lines.len() != prev_len {
                        leg.display_line_name = Some(format_leg_display_line_name(leg));
                    }
                }
            }
            let sig = res
                .transit_route
                .legs
                .iter()
                .filter(|l| l.kind == "ride")
                .map(|l| {
                    if !l.alt_lines.is_empty() {
                        let mut ids: Vec<&str> = l.alt_lines.iter().map(|a| a.line_id.as_str()).collect();
                        ids.sort();
                        ids.join("+")
                    } else {
                        l.line_id.clone().unwrap_or_default()
                    }
                })
                .collect::<Vec<_>>()
                .join(">");

            let fare = calculate_point_to_point_fare(
                false,
                &res.transit_route,
                Some(&res.first_mile),
                Some(&res.last_mile),
                res.total_high,
                period,
                use_integration,
            );
            let res_ojol_m = total_ojol_meters(Some(&res.first_mile), Some(&res.last_mile));
            let replace = match unique_map.get(&sig) {
                None => true,
                Some(ex) => {
                    let ex_ojol_m = total_ojol_meters(ex.first_mile.as_ref(), ex.last_mile.as_ref());
                    (fare.total_low, fare.total_high, res_ojol_m)
                        .cmp(&(ex.fare.total_low, ex.fare.total_high, ex_ojol_m))
                        .then_with(|| {
                            res.total_mid
                                .partial_cmp(&ex.total_mid)
                                .unwrap_or(Ordering::Equal)
                        })
                        .is_lt()
                }
            };
            if replace {
                unique_map.insert(
                    sig.clone(),
                    RouteOption {
                        signature: sig,
                        profile: prof.name.to_string(),
                        direct_walk_only: false,
                        direct_ojol_only: false,
                        direct_walk_m: None,
                        direct_walk_min: None,
                        first_mile: Some(res.first_mile),
                        transit_route: res.transit_route,
                        last_mile: Some(res.last_mile),
                        total_low: res.total_low,
                        total_high: res.total_high,
                        total_mid: res.total_mid,
                        has_estimated: res.has_estimated,
                        summary_text: res.summary_text,
                        tags: vec![],
                        fare,
                    },
                );
            }
        }
    }

    let direct_ojol_mid = (direct_ojol.time_low as f64 + direct_ojol.time_high as f64) / 2.0;
    let has_walkable_transit = unique_map
        .values()
        .any(|r| total_ojol_meters(r.first_mile.as_ref(), r.last_mile.as_ref()) == 0);
    let raw_pool: Vec<RouteOption> = unique_map
        .into_values()
        .filter(|r| {
            let ojol_access_m = total_ojol_meters(r.first_mile.as_ref(), r.last_mile.as_ref());
            if ojol_access_m == 0 {
                return true;
            }
            let excessive_ojol_ratio =
                direct_street_m > 0 && (ojol_access_m as f64) >= (direct_street_m as f64) * 0.70;
            let worse_than_direct_ojol = has_walkable_transit
                && r.fare.total_low >= direct_ojol.fare_low
                && r.total_mid >= direct_ojol_mid + 5.0;
            !(excessive_ojol_ratio || worse_than_direct_ojol)
        })
        .collect();
    if raw_pool.is_empty() {
        let fallback_routes = if direct_street_m <= 15_000 {
            vec![build_direct_ojol_option(&direct_ojol, direct_street_m)]
        } else {
            vec![]
        };
        return P2PAlternativesOutput {
            routes: fallback_routes,
            direct_ojol,
            direct_street_m,
            has_optional_short_walk: false,
        };
    }

    let all_stops: Vec<&Stop> = index.stops.iter().collect();
    let nearest_stop_dist =
        |pt: &GeoPointInput, road_dist: Option<&HashMap<String, u32>>| -> u32 {
            if pt.stop_id.as_deref().is_some_and(|s| !s.is_empty()) {
                return 0;
            }
            find_nearest_access_stops(&all_stops, pt.lat, pt.lon, 1, 2_000, road_dist)
                .first()
                .map_or(0, |m| m.walk_m)
        };
    let nearest_orig_m = nearest_stop_dist(origin, origin_road_dist);
    let nearest_dest_m = nearest_stop_dist(dest, dest_road_dist);
    let orig_ojol_cap = max_ojol_for_nearest_stop(nearest_orig_m);
    let dest_ojol_cap = max_ojol_for_nearest_stop(nearest_dest_m);
    let total_ojol_slack = if nearest_orig_m > 2_500 || nearest_dest_m > 2_500 {
        2_000
    } else {
        1_500
    };

    let min_pool_ojol_m = raw_pool
        .iter()
        .map(|r| total_ojol_meters(r.first_mile.as_ref(), r.last_mile.as_ref()))
        .min()
        .unwrap_or(0);
    let min_first_ojol_m = raw_pool
        .iter()
        .map(|r| ojol_meters_for_mile(r.first_mile.as_ref()))
        .min()
        .unwrap_or(0);
    let min_last_ojol_m = raw_pool
        .iter()
        .map(|r| ojol_meters_for_mile(r.last_mile.as_ref()))
        .min()
        .unwrap_or(0);

    let tier_a: Vec<RouteOption> = raw_pool
        .iter()
        .filter(|r| {
            let fo = ojol_meters_for_mile(r.first_mile.as_ref());
            let lo = ojol_meters_for_mile(r.last_mile.as_ref());
            fo <= orig_ojol_cap
                && lo <= dest_ojol_cap
                && (fo + lo) <= min_pool_ojol_m.saturating_add(total_ojol_slack)
        })
        .cloned()
        .collect();

    let ojol_filtered_pool: Vec<RouteOption> = if !tier_a.is_empty() {
        tier_a
    } else {
        let tier_b: Vec<RouteOption> = raw_pool
            .iter()
            .filter(|r| {
                let fo = ojol_meters_for_mile(r.first_mile.as_ref());
                let lo = ojol_meters_for_mile(r.last_mile.as_ref());
                fo <= min_first_ojol_m.saturating_add(1_200)
                    && lo <= min_last_ojol_m.saturating_add(1_200)
                    && (fo + lo) <= min_pool_ojol_m.saturating_add(total_ojol_slack)
            })
            .cloned()
            .collect();
        if !tier_b.is_empty() {
            tier_b
        } else {
            let tier_c: Vec<RouteOption> = raw_pool
                .iter()
                .filter(|r| {
                    let total = total_ojol_meters(r.first_mile.as_ref(), r.last_mile.as_ref());
                    total <= min_pool_ojol_m.saturating_add(total_ojol_slack)
                })
                .cloned()
                .collect();
            if !tier_c.is_empty() {
                tier_c
            } else {
                raw_pool
            }
        }
    };

    let min_mid = ojol_filtered_pool
        .iter()
        .map(|r| r.total_mid)
        .fold(f64::INFINITY, f64::min);
    let mut pool: Vec<RouteOption> = ojol_filtered_pool
        .into_iter()
        .filter(|r| r.total_mid <= min_mid * 1.6 + 25.0)
        .collect();

    if pool.is_empty() {
        return P2PAlternativesOutput {
            routes: vec![],
            direct_ojol,
            direct_street_m,
            has_optional_short_walk: false,
        };
    }

    // Pareto subset-dominance filter: buang rute feeder ekstra jika versi langsungnya
    // sudah lebih cepat/seimbang, tarifnya <=, dan jumlah pindahnya lebih sedikit.
    let line_sets: Vec<HashSet<&str>> = pool
        .iter()
        .map(|r| {
            r.transit_route
                .legs
                .iter()
                .filter(|l| l.kind == "ride")
                .filter_map(|l| l.line_id.as_deref())
                .collect()
        })
        .collect();
    let mut keep_flags = vec![true; pool.len()];
    for i in 0..pool.len() {
        for j in 0..pool.len() {
            if i == j || line_sets[j].is_empty() || line_sets[j].len() >= line_sets[i].len() {
                continue;
            }
            if line_sets[j].is_subset(&line_sets[i])
                && pool[j].total_mid <= pool[i].total_mid + 1.0
                && pool[j].fare.total_low <= pool[i].fare.total_low
                && pool[j].transit_route.transfers < pool[i].transit_route.transfers
            {
                keep_flags[i] = false;
                break;
            }
        }
    }
    let mut keep_iter = keep_flags.into_iter();
    pool.retain(|_| keep_iter.next().unwrap_or(true));

    let fastest_idx = (0..pool.len())
        .min_by(|&a, &b| {
            pool[a]
                .total_mid
                .partial_cmp(&pool[b].total_mid)
                .unwrap_or(Ordering::Equal)
                .then_with(|| cmp_cheapest_fastest(&pool[a], &pool[b]))
        })
        .unwrap();
    let cheapest_idx = (0..pool.len())
        .min_by(|&a, &b| cmp_cheapest_fastest(&pool[a], &pool[b]))
        .unwrap();
    let simplest_idx = (0..pool.len())
        .min_by(|&a, &b| {
            pool[a]
                .transit_route
                .transfers
                .cmp(&pool[b].transit_route.transfers)
                .then_with(|| cmp_cheapest_fastest(&pool[a], &pool[b]))
        })
        .unwrap();
    let rail_only_idx = (0..pool.len())
        .filter(|&i| !pool[i].has_estimated)
        .min_by(|&a, &b| {
            pool[a]
                .total_mid
                .partial_cmp(&pool[b].total_mid)
                .unwrap_or(Ordering::Equal)
                .then_with(|| cmp_cheapest_fastest(&pool[a], &pool[b]))
        });

    let fastest_sig = pool[fastest_idx].signature.clone();
    let fastest_transfers = pool[fastest_idx].transit_route.transfers;
    let cheapest_sig = pool[cheapest_idx].signature.clone();
    let simplest_sig = pool[simplest_idx].signature.clone();
    let rail_only_sig = rail_only_idx.map(|i| pool[i].signature.clone());

    let pool_dominated = compute_pareto_dominated_flags(&pool);
    let mut ordered_indices: Vec<usize> = (0..pool.len()).collect();
    ordered_indices.sort_by(|&a, &b| {
        pool_dominated[a]
            .cmp(&pool_dominated[b])
            .then_with(|| cmp_cheapest_fastest(&pool[a], &pool[b]))
    });

    let mut selected_indices = Vec::new();
    let mut used_sigs = HashSet::new();
    let mut try_push = |idx_opt: Option<usize>| {
        if let Some(i) = idx_opt {
            if selected_indices.len() < max_routes && used_sigs.insert(pool[i].signature.clone()) {
                selected_indices.push(i);
            }
        }
    };
    try_push(Some(cheapest_idx));
    try_push(Some(fastest_idx));
    try_push(Some(simplest_idx));
    try_push(rail_only_idx);
    for i in ordered_indices {
        try_push(Some(i));
    }

    let mut selected: Vec<RouteOption> = selected_indices
        .into_iter()
        .map(|i| {
            pool[i].clone()
        })
        .collect();
    pool.clear();

    for cand in &mut selected {
        attach_route_geometries(&mut cand.transit_route, index);
        let mut tags = Vec::new();
        if cand.signature == cheapest_sig {
            tags.push("Termurah".to_string());
        }
        if cand.signature == fastest_sig {
            tags.push("Tercepat".to_string());
        }
        if cand.signature == simplest_sig && cand.transit_route.transfers <= fastest_transfers {
            tags.push("Minim Pindah".to_string());
        }
        if !cand.has_estimated
            && rail_only_sig.as_deref() == Some(cand.signature.as_str())
        {
            tags.push("Full Rel".to_string());
        }
        if tags.is_empty() {
            tags.push(
                if cand.profile == "brt_focus" || cand.profile == "bus_only" {
                    "Alternatif Bus"
                } else {
                    "Alternatif"
                }
                .to_string(),
            );
        }
        cand.tags = tags;
    }

    let fastest_transit_mid = selected
        .iter()
        .map(|r| r.total_mid)
        .fold(f64::INFINITY, f64::min);
    let all_worse_than_direct_ojol = !selected.is_empty()
        && selected
            .iter()
            .all(|r| r.fare.total_low >= direct_ojol.fare_low && r.total_mid >= direct_ojol_mid + 5.0);
    if selected.len() < max_routes
        && direct_street_m <= 6_000
        && (fastest_transit_mid >= (direct_ojol.time_high as f64) * 1.5
            || all_worse_than_direct_ojol)
    {
        selected.push(build_direct_ojol_option(&direct_ojol, direct_street_m));
    }

    let has_optional_short_walk = has_optional_short_walk_access(&selected);
    if has_optional_short_walk && prefer_ojol_short_walk {
        apply_short_walk_ojol_option(&mut selected, period, use_integration);
    }

    let selected_dominated = compute_pareto_dominated_flags(&selected);
    let mut ranked: Vec<(bool, RouteOption)> = selected_dominated
        .into_iter()
        .zip(selected)
        .collect();
    ranked.sort_by(|(dom_a, a), (dom_b, b)| {
        dom_a
            .cmp(dom_b)
            .then_with(|| cmp_cheapest_fastest(a, b))
    });
    let selected: Vec<RouteOption> = ranked.into_iter().map(|(_, r)| r).collect();

    P2PAlternativesOutput {
        routes: selected,
        direct_ojol,
        direct_street_m,
        has_optional_short_walk,
    }
}

fn is_short_walk_mile(mile: Option<&AccessMile>) -> bool {
    mile.is_some_and(|m| {
        m.mode == "walk" && m.walk_m >= SHORT_OJOL_MIN_M && m.walk_m <= SHORT_OJOL_MAX_M
    })
}

pub fn has_optional_short_walk_access(routes: &[RouteOption]) -> bool {
    routes.iter().any(|r| {
        !r.direct_walk_only
            && !r.direct_ojol_only
            && (is_short_walk_mile(r.first_mile.as_ref()) || is_short_walk_mile(r.last_mile.as_ref()))
    })
}

pub fn apply_short_walk_ojol_option(
    routes: &mut [RouteOption],
    period: &str,
    use_integration: bool,
) {
    for r in routes.iter_mut() {
        if r.direct_walk_only || r.direct_ojol_only {
            continue;
        }
        let mut changed = false;
        let convert = |mile: &mut AccessMile, changed_flag: &mut bool| {
            if mile.mode == "walk"
                && mile.walk_m >= SHORT_OJOL_MIN_M
                && mile.walk_m <= SHORT_OJOL_MAX_M
            {
                mile.mode = "ojol".to_string();
                mile.tier = 3;
                mile.access_min = mile.ojol_min as f64;
                mile.converted_from_walk = true;
                *changed_flag = true;
            }
        };
        if let Some(ref mut fm) = r.first_mile {
            convert(fm, &mut changed);
        }
        if let Some(ref mut lm) = r.last_mile {
            convert(lm, &mut changed);
        }
        if !changed {
            continue;
        }

        let fm_min = r.first_mile.as_ref().map_or(0.0, |m| m.access_min);
        let lm_min = r.last_mile.as_ref().map_or(0.0, |m| m.access_min);
        r.total_low = ((fm_min + r.transit_route.total_low + lm_min) * 10.0).round() / 10.0;
        r.total_high = ((fm_min + r.transit_route.total_high + lm_min) * 10.0).round() / 10.0;
        r.total_mid = (((r.total_low + r.total_high) / 2.0) * 10.0).round() / 10.0;
        r.summary_text = build_p2p_summary_text(
            r.first_mile.as_ref(),
            &r.transit_route,
            r.last_mile.as_ref(),
            r.total_low,
            r.total_high,
            r.has_estimated,
        );
        r.fare = calculate_point_to_point_fare(
            false,
            &r.transit_route,
            r.first_mile.as_ref(),
            r.last_mile.as_ref(),
            r.total_high,
            period,
            use_integration,
        );
    }
}
