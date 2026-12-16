use crate::fares::{calculate_transit_legs_fare, estimate_ojol_trip};
use crate::graph::TransitIndex;
use crate::models::{
    AccessMile, AccessStopSummary, ItineraryStep, PoiAccess, PoiAccessDto, PoiTags,
    RecommendRequest, RecommendResponse, RecommendationItem, ScoreBreakdown, TransitRoute,
};
use crate::router::{
    check_return_transit, compute_shortest_paths_from, find_nearest_access_stops,
    format_mode_label, format_route_description, infer_period_for_day, time_to_minutes,
    SearchOptions,
};
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

pub fn category_label(cat: &str) -> &str {
    match cat {
        "kafe" => "Kafe",
        "museum" => "Museum & Galeri",
        "taman" => "Taman",
        "wisata" => "Wisata & Monumen",
        "kuliner" => "Kuliner",
        "mal_belanja" => "Mal & Buku",
        "budaya" => "Perpustakaan & Teater",
        other => other,
    }
}

fn category_weight(cat: &str) -> f64 {
    match cat {
        "museum" | "wisata" => 24.0,
        "taman" | "budaya" => 22.0,
        "kafe" | "kuliner" => 20.0,
        "mal_belanja" => 18.0,
        _ => 18.0,
    }
}

fn tier_weight(tier: u8) -> f64 {
    match tier {
        1 => 35.0,
        2 => 15.0,
        _ => 0.0,
    }
}

fn parse_hhmm_to_min_strict(s: &str) -> Option<i32> {
    let trimmed = s.trim();
    let (h_str, m_str) = trimmed.split_once(':')?;
    if h_str.len() > 2 || m_str.len() != 2 {
        return None;
    }
    let h: i32 = h_str.parse().ok()?;
    let m: i32 = m_str.parse().ok()?;
    Some(h * 60 + m)
}

fn day_index(tok: &str) -> Option<u8> {
    match tok.trim() {
        "Su" => Some(0),
        "Mo" => Some(1),
        "Tu" => Some(2),
        "We" => Some(3),
        "Th" => Some(4),
        "Fr" => Some(5),
        "Sa" => Some(6),
        _ => None,
    }
}

fn day_in_spec(day_spec: &str, dow: u8) -> bool {
    for tok in day_spec.split(',').map(|s| s.trim()) {
        if let Some((a_str, b_str)) = tok.split_once('-') {
            if let (Some(a), Some(b)) = (day_index(a_str), day_index(b_str)) {
                let matched = if a <= b {
                    dow >= a && dow <= b
                } else {
                    dow >= a || dow <= b
                };
                if matched {
                    return true;
                }
            }
        } else if day_index(tok) == Some(dow) {
            return true;
        }
    }
    false
}

fn day_type_to_dow(day_type: &str) -> u8 {
    match day_type {
        "saturday" => 6,
        "sunday" => 0,
        _ => 3, // Wednesday representative weekday
    }
}

pub fn evaluate_opening_hours(oh_str: Option<&str>, arrival_hhmm: &str, day_type: &str) -> &'static str {
    let raw = match oh_str {
        Some(s) if !s.trim().is_empty() => s.trim(),
        _ => return "unknown",
    };
    if raw == "24/7" {
        return "open";
    }
    let arr_min = match parse_hhmm_to_min_strict(arrival_hhmm) {
        Some(m) => m,
        None => return "unknown",
    };
    let dow = day_type_to_dow(day_type);

    let mut matched_any_day = false;
    let mut open_match = false;
    let mut closed_explicit = false;

    let day_tokens = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
    for rule in raw.split(';').map(|r| r.trim()).filter(|r| !r.is_empty()) {
        let lower = rule.to_lowercase();
        let has_ph = lower.split(|c: char| !c.is_ascii_alphabetic()).any(|w| w == "ph");
        let has_day = day_tokens.iter().any(|d| rule.contains(d));
        if has_ph && !has_day {
            continue;
        }
        let is_off = lower.split(|c: char| !c.is_ascii_alphabetic()).any(|w| w == "off" || w == "closed");
        let cleaned = rule.replace("PH,", "").replace("PH", "").trim().to_string();

        let mut days_part: Option<&str> = None;
        let mut time_part = cleaned.as_str();
        if let Some((head, tail)) = cleaned.split_once(char::is_whitespace) {
            if day_tokens.iter().any(|d| head.contains(d))
                && head.chars().all(|c| c.is_ascii_alphabetic() || c == ',' || c == '-')
            {
                days_part = Some(head);
                time_part = tail.trim();
            }
        }

        if let Some(dp) = days_part {
            if !day_in_spec(dp, dow) {
                continue;
            }
        }
        matched_any_day = true;

        if is_off {
            closed_explicit = true;
            continue;
        }

        for tr in time_part.split(',').map(|t| t.trim()) {
            if let Some((s_str, e_str)) = tr.split_once('-') {
                if let (Some(start), Some(mut end)) = (
                    parse_hhmm_to_min_strict(s_str),
                    parse_hhmm_to_min_strict(e_str),
                ) {
                    if end <= start {
                        end += 1440;
                    }
                    let check_min = if arr_min < start && end > 1440 {
                        arr_min + 1440
                    } else {
                        arr_min
                    };
                    if check_min >= start && check_min <= end {
                        open_match = true;
                    }
                }
            }
        }
    }

    if open_match {
        "open"
    } else if closed_explicit || matched_any_day {
        "closed"
    } else {
        "unknown"
    }
}

struct ScoredPoi {
    score: f64,
    total_low: f64,
    total_high: f64,
    total_mid: f64,
    last_mile_min: f64,
    open_status: String,
    arr_hhmm: String,
    breakdown: ScoreBreakdown,
}

fn score_poi_candidate(
    category: &str,
    tags: &PoiTags,
    route: &TransitRoute,
    acc: &PoiAccess,
    depart_hhmm: &str,
    day_type: &str,
) -> ScoredPoi {
    let last_mile_min = if acc.tier == 3 {
        ((acc.walk_m as f64 / 300.0).round() as u32).max(5) as f64
    } else {
        acc.walk_min
    };
    let total_low = ((route.total_low + last_mile_min) * 10.0).round() / 10.0;
    let total_high = ((route.total_high + last_mile_min) * 10.0).round() / 10.0;
    let total_mid = (total_low + total_high) / 2.0;

    let w_kat = category_weight(category);
    let w_akses = tier_weight(acc.tier);
    let p_waktu = (total_mid * 0.45 * 10.0).round() / 10.0;
    let p_transfer = (route.transfers * 8) as f64;
    let p_estimasi = if route.has_estimated { 5.0 } else { 0.0 };
    let bonus_data = (if tags.opening_hours.is_some() { 5.0 } else { 0.0 })
        + (if tags.website.is_some() { 4.0 } else { 0.0 });

    let score = ((w_kat + w_akses - p_waktu - p_transfer - p_estimasi + bonus_data) * 10.0)
        .round()
        / 10.0;

    let dep_min = time_to_minutes(depart_hhmm);
    let arr_min = (dep_min + total_mid.round() as i32).rem_euclid(1440);
    let arr_hhmm = format!("{:02}:{:02}", arr_min / 60, arr_min % 60);
    let open_status = evaluate_opening_hours(tags.opening_hours.as_deref(), &arr_hhmm, day_type).to_string();

    ScoredPoi {
        score,
        total_low,
        total_high,
        total_mid,
        last_mile_min,
        open_status,
        arr_hhmm,
        breakdown: ScoreBreakdown {
            bobot_kategori: w_kat,
            bobot_akses: w_akses,
            penalti_waktu: -p_waktu,
            penalti_transfer: -p_transfer,
            penalti_estimasi: -p_estimasi,
            bonus_data_lengkap: bonus_data,
        },
    }
}

pub fn compute_recommendations(index: &TransitIndex, req: &RecommendRequest) -> RecommendResponse {
    let day_type = if req.day_type.is_empty() {
        "weekday"
    } else {
        req.day_type.as_str()
    };
    let period = if req.period.is_empty() || req.period == "auto" {
        infer_period_for_day(&req.depart_time, day_type)
    } else {
        req.period.as_str()
    };

    let entry_list: Vec<AccessMile> = if let Some(ref sid) = req.origin.stop_id {
        if let Some(s) = index.get_stop(sid) {
            vec![AccessMile {
                stop: AccessStopSummary {
                    id: s.id.clone(),
                    name: s.name.clone(),
                    mode: s.mode.clone(),
                    stop_type: s.stop_type.clone(),
                    lat: s.lat,
                    lon: s.lon,
                },
                stop_id: s.id.clone(),
                walk_m: 0,
                walk_min: 0.0,
                ojol_min: 0,
                access_min: 0.0,
                tier: 1,
                mode: "none".to_string(),
                converted_from_walk: false,
            }]
        } else {
            vec![]
        }
    } else {
        let all_stops: Vec<&crate::models::Stop> = index.stops.iter().collect();
        find_nearest_access_stops(&all_stops, req.origin.lat, req.origin.lon, 3, 1500, None)
    };

    let search_opts = SearchOptions {
        transfer_penalty: 5.0,
        mode_multipliers: None,
        exclude_modes: None,
        target_stop_ids: None,
        depart_hhmm: Some(&req.depart_time),
        day_type,
    };

    let routes_by_entry: Vec<(&AccessMile, HashMap<String, TransitRoute>)> = entry_list
        .iter()
        .map(|entry| {
            (
                entry,
                compute_shortest_paths_from(index, &entry.stop_id, period, &search_opts),
            )
        })
        .collect();

    let search_q = req.search.trim().to_lowercase();
    let mut ranked: Vec<RecommendationItem> = Vec::new();

    for parsed in &index.pois {
        let poi = &parsed.poi;
        if req.category != "all" && poi.category != req.category {
            continue;
        }
        if !search_q.is_empty() && !poi.name.to_lowercase().contains(&search_q) {
            continue;
        }
        let access_list = match index.poi_access_by_poi.get(&poi.id) {
            Some(l) => l,
            None => continue,
        };

        let mut best: Option<RecommendationItem> = None;
        for (entry, routes) in &routes_by_entry {
            for acc in access_list {
                if req.tier == "1" && acc.tier != 1 {
                    continue;
                }
                if req.tier == "1-2" && acc.tier > 2 {
                    continue;
                }
                let base_route = match routes.get(&acc.stop_id) {
                    Some(r) => r,
                    None => continue,
                };
                let mut combined_route = base_route.clone();
                combined_route.total_low =
                    ((base_route.total_low + entry.access_min) * 10.0).round() / 10.0;
                combined_route.total_high =
                    ((base_route.total_high + entry.access_min) * 10.0).round() / 10.0;
                combined_route.total_mid =
                    ((base_route.total_mid + entry.access_min) * 10.0).round() / 10.0;

                let scored = score_poi_candidate(
                    &poi.category,
                    &parsed.tags,
                    &combined_route,
                    acc,
                    &req.depart_time,
                    day_type,
                );
                let ret_check = check_return_transit(
                    &combined_route,
                    index,
                    &req.depart_time,
                    90,
                    day_type,
                );

                if req.hide_closed && (scored.open_status == "closed" || !ret_check.ok) {
                    continue;
                }

                if best.as_ref().is_none_or(|b| scored.score > b.score) {
                    let stop_obj = match index.get_stop(&acc.stop_id) {
                        Some(s) => s,
                        None => continue,
                    };
                    let mut fare = calculate_transit_legs_fare(
                        &combined_route.legs,
                        period,
                        req.use_integration,
                        Some(scored.total_high),
                    );
                    if entry.mode == "ojol" {
                        let oj1 = estimate_ojol_trip(entry.walk_m);
                        fare.ojol_low += oj1.fare_low;
                        fare.ojol_high += oj1.fare_high;
                    }
                    if acc.tier == 3 {
                        let oj2 = estimate_ojol_trip(acc.walk_m);
                        fare.ojol_low += oj2.fare_low;
                        fare.ojol_high += oj2.fare_high;
                    }
                    fare.total_low = fare.transit_total + fare.ojol_low;
                    fare.total_high = fare.transit_total + fare.ojol_high;
                    fare.regular_total_low = fare.regular_transit_total + fare.ojol_low;
                    fare.regular_total_high = fare.regular_transit_total + fare.ojol_high;
                    fare.has_estimated_fare = fare.ojol_high > 0;

                    let fm_prefix = if entry.mode == "walk" {
                        format!(
                            "Jalan {} mnt ke {} · ",
                            entry.walk_min.round() as i64,
                            entry.stop.name
                        )
                    } else if entry.mode == "ojol" {
                        format!("Ojol ~{} mnt ke {} · ", entry.ojol_min, entry.stop.name)
                    } else {
                        String::new()
                    };
                    let route_text = format!(
                        "{fm_prefix}{}",
                        format_route_description(
                            &combined_route,
                            &stop_obj.name,
                            acc.walk_m,
                            acc.walk_min,
                            acc.tier
                        )
                    );

                    best = Some(RecommendationItem {
                        poi: poi.clone(),
                        tags: parsed.tags.clone(),
                        category_label: category_label(&poi.category).to_string(),
                        access: PoiAccessDto {
                            stop_id: acc.stop_id.clone(),
                            stop_name: stop_obj.name.clone(),
                            stop_lat: stop_obj.lat,
                            stop_lon: stop_obj.lon,
                            walk_m: acc.walk_m,
                            walk_min: acc.walk_min,
                            tier: acc.tier,
                        },
                        entry_access: (*entry).clone(),
                        route: combined_route,
                        score: scored.score,
                        total_low: scored.total_low,
                        total_high: scored.total_high,
                        total_mid: scored.total_mid,
                        last_mile_min: scored.last_mile_min,
                        open_status: scored.open_status,
                        arr_hhmm: scored.arr_hhmm,
                        breakdown: scored.breakdown,
                        return_check: ret_check,
                        fare,
                        route_text,
                    });
                }
            }
        }

        if let Some(b) = best {
            ranked.push(b);
        }
    }

    ranked.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(Ordering::Equal));
    let total_matched = ranked.len();

    let itinerary = if req.include_itinerary {
        build_transit_itinerary(
            index,
            &ranked,
            period,
            req.itinerary_count,
            &req.depart_time,
            day_type,
            req.use_integration,
        )
    } else {
        vec![]
    };

    ranked.truncate(req.limit.clamp(1, 100));

    let _ = format_mode_label;
    RecommendResponse {
        period: period.to_string(),
        total_matched,
        latency_ms: 0.0,
        recommendations: ranked,
        itinerary,
    }
}

fn build_transit_itinerary(
    index: &TransitIndex,
    candidates: &[RecommendationItem],
    period: &str,
    count: usize,
    depart_hhmm: &str,
    day_type: &str,
    use_integration: bool,
) -> Vec<ItineraryStep> {
    if candidates.is_empty() {
        return vec![];
    }
    let target_count = count.clamp(3, 5).min(candidates.len());
    let pool: Vec<&RecommendationItem> = candidates.iter().take(60).collect();

    let first = pool[0];
    let mut used_ids: HashSet<String> = HashSet::from([first.poi.id.clone()]);
    let mut selected = vec![ItineraryStep {
        step: 1,
        item: (*first).clone(),
        leg_route: first.route.clone(),
        leg_access: first.access.clone(),
        leg_total_low: first.total_low,
        leg_total_high: first.total_high,
        leg_fare: calculate_transit_legs_fare(
            &first.route.legs,
            period,
            use_integration,
            Some(first.total_high),
        ),
        leg_description: first.route_text.clone(),
    }];

    while selected.len() < target_count {
        let prev_stop_id = &selected.last().unwrap().leg_access.stop_id;
        let search_opts = SearchOptions {
            transfer_penalty: 5.0,
            mode_multipliers: None,
            exclude_modes: None,
            target_stop_ids: None,
            depart_hhmm: Some(depart_hhmm),
            day_type,
        };
        let routes_from_prev =
            compute_shortest_paths_from(index, prev_stop_id, period, &search_opts);

        let mut best_next: Option<(&RecommendationItem, &TransitRoute, &PoiAccess, f64, f64, f64)> =
            None;
        for &cand in &pool {
            if used_ids.contains(&cand.poi.id) {
                continue;
            }
            let access_list = match index.poi_access_by_poi.get(&cand.poi.id) {
                Some(l) => l,
                None => continue,
            };
            for acc in access_list {
                let r = match routes_from_prev.get(&acc.stop_id) {
                    Some(r) => r,
                    None => continue,
                };
                let last_mile = if acc.tier == 3 {
                    ((acc.walk_m as f64 / 300.0).round() as u32).max(5) as f64
                } else {
                    acc.walk_min
                };
                let leg_low = ((r.total_low + last_mile) * 10.0).round() / 10.0;
                let leg_high = ((r.total_high + last_mile) * 10.0).round() / 10.0;
                let leg_mid = (leg_low + leg_high) / 2.0;

                if best_next.is_none_or(|bn| leg_mid < bn.5) {
                    best_next = Some((cand, r, acc, leg_low, leg_high, leg_mid));
                }
            }
        }

        let (cand, route, acc, leg_low, leg_high, _) = match best_next {
            Some(b) => b,
            None => break,
        };
        let stop_obj = match index.get_stop(&acc.stop_id) {
            Some(s) => s,
            None => break,
        };
        used_ids.insert(cand.poi.id.clone());
        let desc = format_route_description(
            route,
            &stop_obj.name,
            acc.walk_m,
            acc.walk_min,
            acc.tier,
        );
        let leg_fare = calculate_transit_legs_fare(
            &route.legs,
            period,
            use_integration,
            Some(leg_high),
        );

        selected.push(ItineraryStep {
            step: selected.len() + 1,
            item: cand.clone(),
            leg_route: route.clone(),
            leg_access: PoiAccessDto {
                stop_id: acc.stop_id.clone(),
                stop_name: stop_obj.name.clone(),
                stop_lat: stop_obj.lat,
                stop_lon: stop_obj.lon,
                walk_m: acc.walk_m,
                walk_min: acc.walk_min,
                tier: acc.tier,
            },
            leg_total_low: leg_low,
            leg_total_high: leg_high,
            leg_fare,
            leg_description: desc,
        });
    }

    selected
}

