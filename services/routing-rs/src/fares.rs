use crate::models::{
    AccessMile, FareBreakdown, FareItem, OjolEstimate, RouteLeg, TransitRoute,
};
use crate::router::haversine_meters;
use std::collections::{HashMap, HashSet};

const MRT_ORDERED_KEYWORDS: [&str; 13] = [
    "lebak bulus",
    "fatmawati",
    "cipete raya",
    "haji nawi",
    "blok a",
    "blok m",
    "asean",
    "senayan",
    "istora",
    "bendungan hilir",
    "setiabudi",
    "dukuh atas",
    "bundaran hi",
];

const MRT_FARE_MATRIX_K: [[u32; 13]; 13] = [
    [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 14], // 0 Lebak Bulus
    [4, 3, 4, 5, 6, 7, 7, 9, 9, 10, 11, 12, 13],   // 1 Fatmawati
    [5, 4, 3, 3, 4, 5, 6, 7, 8, 9, 10, 10, 11],    // 2 Cipete Raya
    [6, 5, 3, 3, 3, 4, 5, 6, 7, 8, 9, 9, 10],      // 3 Haji Nawi
    [7, 6, 4, 3, 3, 3, 4, 5, 6, 7, 7, 8, 9],       // 4 Blok A
    [8, 7, 5, 4, 3, 3, 3, 4, 5, 6, 6, 7, 8],       // 5 Blok M
    [9, 7, 6, 5, 4, 3, 3, 3, 4, 5, 6, 7, 7],       // 6 ASEAN
    [10, 9, 7, 6, 5, 4, 3, 3, 3, 4, 5, 6, 7],      // 7 Senayan
    [11, 9, 8, 7, 6, 5, 4, 3, 3, 3, 4, 5, 6],      // 8 Istora
    [12, 10, 9, 8, 7, 6, 5, 4, 3, 3, 3, 4, 5],     // 9 Bendungan Hilir
    [13, 11, 10, 9, 7, 6, 6, 5, 4, 3, 3, 3, 4],    // 10 Setiabudi
    [14, 12, 10, 9, 8, 7, 7, 6, 5, 4, 3, 3, 3],    // 11 Dukuh Atas
    [14, 13, 11, 10, 9, 8, 7, 7, 6, 5, 4, 3, 3],   // 12 Bundaran HI
];

fn find_mrt_index(name: &str) -> Option<usize> {
    let nl = name.to_lowercase();
    MRT_ORDERED_KEYWORDS
        .iter()
        .position(|kw| nl.contains(kw))
}

fn leg_distance_km(leg: &RouteLeg, curvature: f64) -> f64 {
    if leg.coords.len() < 2 {
        return 0.0;
    }
    let mut meters = 0.0;
    for w in leg.coords.windows(2) {
        meters += haversine_meters(w[0][0], w[0][1], w[1][0], w[1][1]);
    }
    (meters / 1000.0) * curvature
}

pub fn format_rupiah(amount: u32) -> String {
    let s = amount.to_string();
    let bytes = s.as_bytes();
    let mut out = String::with_capacity(s.len() + 4);
    for (idx, &b) in bytes.iter().enumerate() {
        if idx > 0 && (bytes.len() - idx) % 3 == 0 {
            out.push('.');
        }
        out.push(b as char);
    }
    format!("Rp{out}")
}

/// Estimasi tarif ojol Zona II Jabodetabek (SK Kemenhub)
pub fn estimate_ojol_trip(street_meters: u32) -> OjolEstimate {
    let km = (street_meters as f64 / 1000.0).max(0.5);
    let base_low = if km <= 4.0 {
        13_000.0
    } else {
        (km * 2600.0).round()
    };
    let base_high = if km <= 4.0 {
        13_500.0
    } else {
        (km * 2700.0).round()
    };
    let fare_low = (((base_low + 2000.0) / 500.0).ceil() * 500.0) as u32;
    let fare_high = (((base_high * 1.2 + 3500.0) / 500.0).ceil() * 500.0) as u32;

    let time_low = (((km / 30.0) * 60.0 + 2.0).round() as u32).max(5);
    let time_high = (((km / 18.0) * 60.0 + 4.0).round() as u32).max(time_low + 2);

    OjolEstimate {
        dist_km: (km * 10.0).round() / 10.0,
        fare_low,
        fare_high,
        time_low,
        time_high,
        is_estimated: true,
    }
}

fn infer_stop_type<'a>(leg: &'a RouteLeg, is_from: bool) -> &'a str {
    let explicit = if is_from {
        leg.from_stop_type.as_deref()
    } else {
        leg.to_stop_type.as_deref()
    };
    if let Some(st @ ("brt" | "non_brt" | "rail" | "mikrotrans")) = explicit {
        return st;
    }
    let sid = if is_from {
        leg.from_stop_id.as_str()
    } else {
        leg.to_stop_id.as_str()
    };
    if sid.starts_with("mikrotrans_") {
        return "mikrotrans";
    }
    if sid.starts_with("tj_non_brt_") {
        return "non_brt";
    }
    if sid.starts_with("tj_brt_") {
        return "brt";
    }
    if leg.mode.as_deref() == Some("tj") {
        "brt"
    } else {
        "non_brt"
    }
}

struct Session<'a> {
    mode: String,
    from_name: String,
    to_name: String,
    legs: Vec<&'a RouteLeg>,
    km: f64,
    re_tap_at_bus_stop: bool,
    re_tap_from_bus_stop_to_halte: bool,
}

pub fn calculate_transit_legs_fare(
    legs: &[RouteLeg],
    period: &str,
    use_integration: bool,
    total_duration_min: Option<f64>,
) -> FareBreakdown {
    if legs.is_empty() {
        return empty_fare_breakdown();
    }

    let mut sessions: Vec<Session> = Vec::new();
    let mut leg_duration_min = 0.0;

    for leg in legs {
        leg_duration_min += leg.ride_min + leg.walk_min + (leg.wait_low + leg.wait_high) / 2.0;
        if leg.kind != "ride" {
            continue;
        }
        let leg_mode = leg.mode.as_deref().unwrap_or("tj");
        let group_mode = if leg_mode == "tj" || leg_mode == "tj_non_brt" {
            "tj"
        } else {
            leg_mode
        };

        let mut can_merge = sessions.last().is_some_and(|p| p.mode == group_mode);
        let mut re_tap_at_bus_stop = false;
        let mut re_tap_from_bus_stop_to_halte = false;

        if can_merge && group_mode == "tj" {
            let prev = sessions.last().unwrap();
            let prev_last_leg = *prev.legs.last().unwrap();
            let prev_exit_type = infer_stop_type(prev_last_leg, false);
            let next_board_type = infer_stop_type(leg, true);
            if prev_exit_type != "brt" || next_board_type != "brt" {
                can_merge = false;
                re_tap_at_bus_stop = true;
                re_tap_from_bus_stop_to_halte = prev_exit_type != "brt" && next_board_type == "brt";
            }
        }

        if can_merge {
            let prev = sessions.last_mut().unwrap();
            prev.legs.push(leg);
            prev.to_name = leg.to_name.clone();
            prev.km += leg_distance_km(leg, 1.12);
        } else {
            sessions.push(Session {
                mode: group_mode.to_string(),
                from_name: leg.from_name.clone(),
                to_name: leg.to_name.clone(),
                legs: vec![leg],
                km: leg_distance_km(leg, 1.12),
                re_tap_at_bus_stop,
                re_tap_from_bus_stop_to_halte,
            });
        }
    }

    let mut items: Vec<FareItem> = Vec::new();
    let mut transit_total: u32 = 0;
    let mut jaklingko_part: u32 = 0;
    let mut jaklingko_km: f64 = 0.0;
    let mut has_non_brt_tap_out_tj = false;
    let mut jaklingko_modes_seen: HashSet<&'static str> = HashSet::new();
    let mut non_integrated_modes_seen: HashSet<&'static str> = HashSet::new();

    for ses in &sessions {
        let mut amount: u32 = 0;
        let mut label = String::new();

        match ses.mode.as_str() {
            "krl" => {
                let extra_blocks = if ses.km > 25.0 {
                    ((ses.km - 25.0) / 10.0).ceil() as u32
                } else {
                    0
                };
                amount = 3000 + extra_blocks * 1000;
                label = format!(
                    "KRL ({} → {}, ~{:.1} km)",
                    ses.from_name, ses.to_name, ses.km
                );
                non_integrated_modes_seen.insert("krl");
            }
            "mrt" => {
                if let (Some(i1), Some(i2)) = (
                    find_mrt_index(&ses.from_name),
                    find_mrt_index(&ses.to_name),
                ) {
                    amount = MRT_FARE_MATRIX_K[i1][i2] * 1000;
                } else {
                    let stops_count: u32 = ses.legs.iter().map(|l| l.stops_count).sum();
                    amount = (2000 + stops_count * 1000).clamp(3000, 14000);
                }
                label = format!("MRT ({} → {})", ses.from_name, ses.to_name);
                jaklingko_part += amount;
                jaklingko_km += ses.km;
                jaklingko_modes_seen.insert("mrt");
            }
            "lrt_jakarta" => {
                amount = 5000;
                label = "LRT Jakarta (flat)".to_string();
                jaklingko_part += amount;
                jaklingko_km += ses.km;
                jaklingko_modes_seen.insert("lrt_jakarta");
            }
            "lrt_jabodebek" => {
                let extra = if ses.km > 1.0 {
                    (ses.km - 1.0).ceil() * 700.0
                } else {
                    0.0
                };
                let raw = 5000.0 + extra;
                let cap = if period == "peak" { 20_000 } else { 10_000 };
                amount = (((raw / 100.0).round() * 100.0) as u32).min(cap);
                let p_lbl = if period == "peak" { "peak" } else { "off-peak" };
                label = format!("LRT Jabodebek ({p_lbl}, ~{:.1} km)", ses.km);
                non_integrated_modes_seen.insert("lrt_jabodebek");
            }
            "mikrotrans" => {
                amount = 0;
                label = "JakLingko Mikrotrans (gratis, tap kartu e-money)".to_string();
            }
            "tj" => {
                let mut special_fares: HashMap<String, u32> = HashMap::new();
                let mut special_order: Vec<String> = Vec::new();
                let mut has_regular_tj = false;
                let mut regular_tj_km = 0.0;
                let mut service_types: HashSet<&str> = HashSet::new();

                for l in &ses.legs {
                    let st = l.service_type.as_deref().unwrap_or_else(|| {
                        if l.mode.as_deref() == Some("tj") {
                            "brt"
                        } else {
                            "non_brt"
                        }
                    });
                    service_types.insert(st);
                    let f_idr = l.fare_idr.unwrap_or(3500);
                    if f_idr > 3500 {
                        if let Some(ref lid) = l.line_id {
                            if !special_fares.contains_key(lid) {
                                special_fares.insert(lid.clone(), f_idr);
                                special_order.push(lid.clone());
                            }
                        }
                    } else {
                        has_regular_tj = true;
                        regular_tj_km += leg_distance_km(l, 1.12);
                    }
                }

                let exit_stop_type = infer_stop_type(ses.legs.last().unwrap(), false);
                let eligible_for_jaklingko = exit_stop_type == "brt";

                if !special_fares.is_empty() {
                    let special_total: u32 = special_fares.values().sum();
                    amount = special_total + if has_regular_tj { 3500 } else { 0 };
                    if has_regular_tj {
                        if eligible_for_jaklingko {
                            jaklingko_part += 3500;
                            jaklingko_km += regular_tj_km;
                            jaklingko_modes_seen.insert("tj");
                        } else {
                            has_non_brt_tap_out_tj = true;
                            non_integrated_modes_seen.insert("tj_non_brt_tapout");
                        }
                    }
                    let codes = special_order
                        .iter()
                        .map(|k| k.strip_prefix("TJ_").unwrap_or(k))
                        .collect::<Vec<_>>()
                        .join(", ");
                    let base_label = if has_regular_tj {
                        format!("Transjabodetabek {codes} (Bandara) + TransJakarta")
                    } else {
                        format!("Transjabodetabek {codes} (Bandara)")
                    };
                    label = if ses.re_tap_at_bus_stop {
                        format!("{base_label} · tap ulang di Bus Stop")
                    } else {
                        base_label
                    };
                } else {
                    amount = 3500;
                    if ses.re_tap_at_bus_stop {
                        label = if ses.re_tap_from_bus_stop_to_halte {
                            "TransJakarta BRT (tap masuk Halte setelah turun di Bus Stop)".to_string()
                        } else if service_types.len() == 1 && service_types.contains("transjabodetabek") {
                            "Transjabodetabek (tap ulang di Bus Stop)".to_string()
                        } else if service_types.len() == 1 && service_types.contains("non_brt") {
                            "TransJakarta Non-BRT (tap ulang di Bus Stop)".to_string()
                        } else {
                            "TransJakarta (tap ulang di Bus Stop)".to_string()
                        };
                    } else if service_types.len() == 1 && service_types.contains("brt") {
                        label = "TransJakarta BRT (flat)".to_string();
                    } else if service_types.len() == 1 && service_types.contains("transjabodetabek") {
                        label = "Transjabodetabek (flat)".to_string();
                    } else if service_types.len() == 1 && service_types.contains("non_brt") {
                        label = "TransJakarta Non-BRT (flat)".to_string();
                    } else {
                        label = "TransJakarta BRT/Non-BRT (flat)".to_string();
                    }

                    if eligible_for_jaklingko {
                        jaklingko_part += amount;
                        jaklingko_km += regular_tj_km;
                        jaklingko_modes_seen.insert("tj");
                    } else {
                        has_non_brt_tap_out_tj = true;
                        non_integrated_modes_seen.insert("tj_non_brt_tapout");
                    }
                }
            }
            _ => {}
        }

        transit_total += amount;
        items.push(FareItem {
            mode: ses.mode.clone(),
            label,
            amount: Some(amount as i64),
            amount_low: None,
            amount_high: None,
            is_discount: false,
            is_estimated: false,
        });
    }

    // Tarif Integrasi JakLingko (Kepgub DKI Jakarta No. 733 Tahun 2022)
    let trip_duration_min = total_duration_min.unwrap_or(leg_duration_min);
    let has_two_modes = jaklingko_modes_seen.len() >= 2;
    let jaklingko_expired_180 = has_two_modes && trip_duration_min > 180.0;
    let jaklingko_blocked_non_brt_tap_out = !has_two_modes
        && has_non_brt_tap_out_tj
        && (jaklingko_modes_seen.contains("mrt") || jaklingko_modes_seen.contains("lrt_jakarta"));

    let rounded_km = (jaklingko_km * 10.0).round() / 10.0;
    let raw_integrated = 2500 + (jaklingko_km.ceil() as u32) * 250;
    let jaklingko_integrated_part = if has_two_modes {
        raw_integrated.min(10_000).min(jaklingko_part)
    } else {
        jaklingko_part
    };
    let jaklingko_savings = if has_two_modes && !jaklingko_expired_180 {
        jaklingko_part.saturating_sub(jaklingko_integrated_part)
    } else {
        0
    };
    let jaklingko_eligible = has_two_modes && !jaklingko_expired_180 && jaklingko_savings > 0;
    let jaklingko_applied = use_integration && jaklingko_eligible;

    let regular_transit_total = transit_total;
    let integrated_transit_total = if jaklingko_eligible {
        regular_transit_total.saturating_sub(jaklingko_savings)
    } else {
        regular_transit_total
    };
    let final_transit_total = if jaklingko_applied {
        integrated_transit_total
    } else {
        regular_transit_total
    };

    if jaklingko_applied {
        items.push(FareItem {
            mode: "jaklingko".to_string(),
            label: format!(
                "Potongan Tarif Integrasi JakLingko (Rp2.500 + Rp250/km, ~{:.1} km)",
                rounded_km
            ),
            amount: Some(-(jaklingko_savings as i64)),
            amount_low: None,
            amount_high: None,
            is_discount: true,
            is_estimated: false,
        });
    }

    fn integrated_labels(m: &str) -> &str {
        match m {
            "tj" => "TransJakarta",
            "mrt" => "MRT Jakarta",
            "lrt_jakarta" => "LRT Jakarta",
            other => other,
        }
    }
    fn separate_labels(m: &str) -> &str {
        match m {
            "krl" => "KRL",
            "lrt_jabodebek" => "LRT Jabodebek",
            "tj_non_brt_tapout" => "TransJakarta (Bus Stop Non-BRT)",
            other => other,
        }
    }

    let mut jaklingko_modes: Vec<String> = ["mrt", "lrt_jakarta", "tj"]
        .into_iter()
        .filter(|m| jaklingko_modes_seen.contains(m))
        .map(|m| integrated_labels(m).to_string())
        .collect();
    for m in &jaklingko_modes_seen {
        let lbl = integrated_labels(m).to_string();
        if !jaklingko_modes.contains(&lbl) {
            jaklingko_modes.push(lbl);
        }
    }

    let non_integrated_modes: Vec<String> = ["krl", "lrt_jabodebek", "tj_non_brt_tapout"]
        .into_iter()
        .filter(|m| non_integrated_modes_seen.contains(m))
        .map(|m| separate_labels(m).to_string())
        .collect();

    FareBreakdown {
        transit_total: final_transit_total,
        regular_transit_total,
        ojol_low: 0,
        ojol_high: 0,
        total_low: final_transit_total,
        total_high: final_transit_total,
        regular_total_low: regular_transit_total,
        regular_total_high: regular_transit_total,
        items,
        jaklingko_eligible,
        jaklingko_applied,
        jaklingko_expired_180,
        jaklingko_blocked_non_brt_tap_out,
        jaklingko_total: if jaklingko_eligible {
            Some(integrated_transit_total)
        } else {
            None
        },
        jaklingko_part,
        jaklingko_integrated_part,
        jaklingko_km: rounded_km,
        jaklingko_savings,
        jaklingko_modes,
        non_integrated_modes,
        has_estimated_fare: false,
    }
}

pub fn calculate_point_to_point_fare(
    direct_walk_only: bool,
    transit_route: &TransitRoute,
    first_mile: Option<&AccessMile>,
    last_mile: Option<&AccessMile>,
    total_high: f64,
    period: &str,
    use_integration: bool,
) -> FareBreakdown {
    if direct_walk_only {
        return FareBreakdown {
            items: vec![FareItem {
                mode: "walk".to_string(),
                label: "Jalan kaki langsung".to_string(),
                amount: Some(0),
                amount_low: None,
                amount_high: None,
                is_discount: false,
                is_estimated: false,
            }],
            ..empty_fare_breakdown()
        };
    }

    let mut base = calculate_transit_legs_fare(
        &transit_route.legs,
        period,
        use_integration,
        Some(total_high),
    );
    let mut ojol_low = 0u32;
    let mut ojol_high = 0u32;

    if let Some(fm) = first_mile.filter(|m| m.mode == "ojol") {
        let est = estimate_ojol_trip(fm.walk_m);
        ojol_low += est.fare_low;
        ojol_high += est.fare_high;
        base.items.insert(
            0,
            FareItem {
                mode: "ojol".to_string(),
                label: format!("Ojol awal ke {} (~{:.1} km, estimasi)", fm.stop.name, est.dist_km),
                amount: None,
                amount_low: Some(est.fare_low),
                amount_high: Some(est.fare_high),
                is_discount: false,
                is_estimated: true,
            },
        );
    }

    if let Some(lm) = last_mile.filter(|m| m.mode == "ojol") {
        let est = estimate_ojol_trip(lm.walk_m);
        ojol_low += est.fare_low;
        ojol_high += est.fare_high;
        base.items.push(FareItem {
            mode: "ojol".to_string(),
            label: format!("Ojol akhir dari {} (~{:.1} km, estimasi)", lm.stop.name, est.dist_km),
            amount: None,
            amount_low: Some(est.fare_low),
            amount_high: Some(est.fare_high),
            is_discount: false,
            is_estimated: true,
        });
    }

    FareBreakdown {
        transit_total: base.transit_total,
        regular_transit_total: base.regular_transit_total,
        ojol_low,
        ojol_high,
        total_low: base.transit_total + ojol_low,
        total_high: base.transit_total + ojol_high,
        regular_total_low: base.regular_transit_total + ojol_low,
        regular_total_high: base.regular_transit_total + ojol_high,
        items: base.items,
        jaklingko_eligible: base.jaklingko_eligible,
        jaklingko_applied: base.jaklingko_applied,
        jaklingko_expired_180: base.jaklingko_expired_180,
        jaklingko_blocked_non_brt_tap_out: base.jaklingko_blocked_non_brt_tap_out,
        jaklingko_total: base.jaklingko_total.map(|t| t + ojol_low),
        jaklingko_part: base.jaklingko_part,
        jaklingko_integrated_part: base.jaklingko_integrated_part,
        jaklingko_km: base.jaklingko_km,
        jaklingko_savings: base.jaklingko_savings,
        jaklingko_modes: base.jaklingko_modes,
        non_integrated_modes: base.non_integrated_modes,
        has_estimated_fare: ojol_high > 0,
    }
}

fn empty_fare_breakdown() -> FareBreakdown {
    FareBreakdown {
        transit_total: 0,
        regular_transit_total: 0,
        ojol_low: 0,
        ojol_high: 0,
        total_low: 0,
        total_high: 0,
        regular_total_low: 0,
        regular_total_high: 0,
        items: vec![],
        jaklingko_eligible: false,
        jaklingko_applied: false,
        jaklingko_expired_180: false,
        jaklingko_blocked_non_brt_tap_out: false,
        jaklingko_total: None,
        jaklingko_part: 0,
        jaklingko_integrated_part: 0,
        jaklingko_km: 0.0,
        jaklingko_savings: 0,
        jaklingko_modes: vec![],
        non_integrated_modes: vec![],
        has_estimated_fare: false,
    }
}
