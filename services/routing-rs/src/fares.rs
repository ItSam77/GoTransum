use crate::models::{
    AccessMile, FareBreakdown, FareItem, OjolEstimate, RouteLeg, TransitRoute,
};
use crate::router::haversine_meters;
use std::collections::HashSet;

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

const MIKROTRANS_FARE_IDR: u32 = 2_000;
const TJ_INTRAMODA_CAP_IDR: u32 = 5_000;
const TRANSJABODETABEK_FARE_IDR: u32 = 10_000;
const INTERMODA_CAP_IDR: u32 = 10_000;

fn effective_tj_family_fare(leg: &RouteLeg) -> u32 {
    if let Some(f) = leg.fare_idr {
        return f;
    }
    match (leg.mode.as_deref(), leg.service_type.as_deref()) {
        (Some("mikrotrans"), _) | (_, Some("mikrotrans")) => MIKROTRANS_FARE_IDR,
        (_, Some("transjabodetabek")) => TRANSJABODETABEK_FARE_IDR,
        _ => TJ_INTRAMODA_CAP_IDR,
    }
}

fn is_brt_endpoint(stop_type: Option<&str>, stop_id: &str) -> bool {
    match stop_type {
        Some("brt") => true,
        Some(_) => false,
        None => stop_id.starts_with("tj_brt_"),
    }
}

fn is_transjabo_leg(leg: &RouteLeg) -> bool {
    // Naik & turun di Halte BRT pada rute Transjabodetabek dikenai tarif BRT Rp5.000
    if is_brt_endpoint(leg.from_stop_type.as_deref(), &leg.from_stop_id)
        && is_brt_endpoint(leg.to_stop_type.as_deref(), &leg.to_stop_id)
    {
        return false;
    }
    let f = effective_tj_family_fare(leg);
    leg.service_type.as_deref() == Some("transjabodetabek") && f <= TRANSJABODETABEK_FARE_IDR
        || f == TRANSJABODETABEK_FARE_IDR
}

fn is_mikro_leg(leg: &RouteLeg) -> bool {
    leg.mode.as_deref() == Some("mikrotrans") || leg.service_type.as_deref() == Some("mikrotrans")
}

fn is_airport_tj_leg(leg: &RouteLeg) -> bool {
    let mode = leg.mode.as_deref().unwrap_or("");
    matches!(mode, "tj" | "tj_non_brt" | "mikrotrans")
        && effective_tj_family_fare(leg) > TRANSJABODETABEK_FARE_IDR
}

fn tj_family_label(
    has_transjabo: bool,
    has_regular_tj: bool,
    has_mikro: bool,
    service_types: &HashSet<&str>,
    expired: bool,
) -> String {
    let suffix = if expired { "" } else { " (maks 3 jam)" };
    if has_transjabo {
        if has_regular_tj || has_mikro {
            format!("Transjabodetabek + TransJakarta{suffix}")
        } else if expired {
            "Transjabodetabek (flat)".to_string()
        } else {
            "Transjabodetabek (maks 3 jam, termasuk integrasi)".to_string()
        }
    } else if has_regular_tj {
        if has_mikro {
            format!("TransJakarta & Mikrotrans (intramoda{suffix})")
        } else if service_types.len() == 1 && service_types.contains("brt") {
            format!("TransJakarta BRT{suffix}")
        } else if service_types.len() == 1 && service_types.contains("non_brt") {
            format!("TransJakarta Non-BRT{suffix}")
        } else {
            format!("TransJakarta BRT/Non-BRT{suffix}")
        }
    } else {
        format!("JakLingko Mikrotrans{suffix}")
    }
}

struct Session<'a> {
    mode: String,
    from_name: String,
    to_name: String,
    legs: Vec<&'a RouteLeg>,
    km: f64,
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

    let leg_duration_min: f64 = legs
        .iter()
        .map(|leg| leg.ride_min + leg.walk_min + (leg.wait_low + leg.wait_high) / 2.0)
        .sum();
    let trip_duration_min = total_duration_min.unwrap_or(leg_duration_min);
    let within_3h = trip_duration_min <= 180.0;

    let mut sessions: Vec<Session> = Vec::new();
    let mut airport_lines_seen: HashSet<String> = HashSet::new();
    let mut airport_items: Vec<FareItem> = Vec::new();
    let mut transit_total: u32 = 0;

    // Consolidated TJ-family intramoda tracking (used when within_3h == true)
    let mut tj_has_transjabo = false;
    let mut tj_has_regular = false;
    let mut tj_has_mikro = false;
    let mut tj_km = 0.0f64;
    let mut tj_service_types: HashSet<&str> = HashSet::new();
    let mut tj_item_slot: Option<usize> = None;

    for leg in legs {
        if leg.kind != "ride" {
            continue;
        }
        let leg_mode = leg.mode.as_deref().unwrap_or("tj");

        if is_airport_tj_leg(leg) {
            let f_idr = effective_tj_family_fare(leg);
            let lid = leg.line_id.clone().unwrap_or_else(|| "TJ_SH2".to_string());
            if airport_lines_seen.insert(lid.clone()) {
                let code = lid.strip_prefix("TJ_").unwrap_or(&lid);
                airport_items.push(FareItem {
                    mode: "tj".to_string(),
                    label: format!("Transbandara {code} (Bandara)"),
                    amount: Some(f_idr as i64),
                    amount_low: None,
                    amount_high: None,
                    is_discount: false,
                    is_estimated: false,
                });
                transit_total += f_idr;
            }
            continue;
        }

        let is_tj_family = matches!(leg_mode, "tj" | "tj_non_brt" | "mikrotrans");
        let group_mode = if is_tj_family { "tj" } else { leg_mode };

        if within_3h && is_tj_family {
            let st = leg.service_type.as_deref().unwrap_or_else(|| match leg_mode {
                "mikrotrans" => "mikrotrans",
                "tj" => "brt",
                _ => "non_brt",
            });
            tj_service_types.insert(st);
            if is_transjabo_leg(leg) {
                tj_has_transjabo = true;
            } else if is_mikro_leg(leg) {
                tj_has_mikro = true;
            } else {
                tj_has_regular = true;
            }
            tj_km += leg_distance_km(leg, 1.12);

            if tj_item_slot.is_none() {
                tj_item_slot = Some(sessions.len());
                sessions.push(Session {
                    mode: "tj_consolidated".to_string(),
                    from_name: leg.from_name.clone(),
                    to_name: leg.to_name.clone(),
                    legs: vec![leg],
                    km: 0.0,
                });
            } else if let Some(slot) = tj_item_slot {
                sessions[slot].legs.push(leg);
                sessions[slot].to_name = leg.to_name.clone();
            }
            continue;
        }

        let can_merge = sessions.last().is_some_and(|p| p.mode == group_mode);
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
            });
        }
    }

    let mut items: Vec<FareItem> = Vec::new();
    let mut jaklingko_part: u32 = 0;
    let mut jaklingko_km: f64 = 0.0;
    let mut jaklingko_modes_seen: HashSet<&'static str> = HashSet::new();
    let mut non_integrated_modes_seen: HashSet<&'static str> = HashSet::new();

    for ses in &sessions {
        let mut amount: u32 = 0;
        let mut label = String::new();
        let mut item_mode = ses.mode.clone();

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
            "tj_consolidated" => {
                let is_mikro_only = tj_has_mikro && !tj_has_regular && !tj_has_transjabo;
                item_mode = if is_mikro_only {
                    "mikrotrans".to_string()
                } else {
                    "tj".to_string()
                };
                amount = if tj_has_transjabo {
                    TRANSJABODETABEK_FARE_IDR
                } else if tj_has_regular {
                    TJ_INTRAMODA_CAP_IDR
                } else {
                    MIKROTRANS_FARE_IDR
                };
                label = tj_family_label(
                    tj_has_transjabo,
                    tj_has_regular,
                    tj_has_mikro,
                    &tj_service_types,
                    false,
                );
                jaklingko_part += amount;
                jaklingko_km += tj_km;
                jaklingko_modes_seen.insert("tj");
            }
            "tj" => {
                // Only reached when trip_duration_min > 180.0 (expired 3-hour window)
                let mut s_transjabo = false;
                let mut s_regular = false;
                let mut s_mikro = false;
                let mut s_types: HashSet<&str> = HashSet::new();
                for l in &ses.legs {
                    let st = l.service_type.as_deref().unwrap_or_else(|| {
                        match l.mode.as_deref() {
                            Some("mikrotrans") => "mikrotrans",
                            Some("tj") => "brt",
                            _ => "non_brt",
                        }
                    });
                    s_types.insert(st);
                    if is_transjabo_leg(l) {
                        s_transjabo = true;
                        tj_has_transjabo = true;
                    } else if is_mikro_leg(l) {
                        s_mikro = true;
                    } else {
                        s_regular = true;
                    }
                }
                let is_mikro_only = s_mikro && !s_regular && !s_transjabo;
                item_mode = if is_mikro_only {
                    "mikrotrans".to_string()
                } else {
                    "tj".to_string()
                };
                amount = if s_transjabo {
                    TRANSJABODETABEK_FARE_IDR
                } else if s_regular {
                    TJ_INTRAMODA_CAP_IDR
                } else {
                    MIKROTRANS_FARE_IDR
                };
                label = tj_family_label(s_transjabo, s_regular, s_mikro, &s_types, true);
                jaklingko_part += amount;
                jaklingko_km += ses.km;
                jaklingko_modes_seen.insert("tj");
            }
            _ => {}
        }

        transit_total += amount;
        items.push(FareItem {
            mode: item_mode,
            label,
            amount: Some(amount as i64),
            amount_low: None,
            amount_high: None,
            is_discount: false,
            is_estimated: false,
        });
    }

    items.extend(airport_items);

    // Tarif Integrasi Antarmoda (Pergub DKI Jakarta No. 31 Tahun 2026)
    let has_two_modes = jaklingko_modes_seen.len() >= 2;
    let jaklingko_expired_180 = has_two_modes && !within_3h;
    let jaklingko_blocked_non_brt_tap_out = false;

    let rounded_km = (jaklingko_km * 10.0).round() / 10.0;
    let jaklingko_integrated_part = if has_two_modes {
        let raw_integrated = 2500 + (jaklingko_km.ceil() as u32) * 250;
        raw_integrated.min(INTERMODA_CAP_IDR).min(jaklingko_part)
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

    // Compute what gets deducted from the card during the initial integrated mode phase
    // (before transferring to a second integrated mode, where subsequent tap-outs are Rp0).
    let mut first_group: Option<&'static str> = None;
    let mut init_transjabo = false;
    let mut init_regular = false;
    let mut init_mikro = false;
    let mut init_mrt_from: Option<&str> = None;
    let mut init_mrt_to: Option<&str> = None;
    let mut init_mrt_stops: u32 = 0;

    for leg in legs {
        if leg.kind != "ride" {
            continue;
        }
        let leg_mode = leg.mode.as_deref().unwrap_or("tj");
        if is_airport_tj_leg(leg) {
            continue;
        }
        let group = match leg_mode {
            "tj" | "tj_non_brt" | "mikrotrans" => "tj",
            "mrt" => "mrt",
            "lrt_jakarta" => "lrt_jakarta",
            _ => continue,
        };
        match first_group {
            None => first_group = Some(group),
            Some(fg) if fg != group => break,
            _ => {}
        }
        match group {
            "tj" => {
                if is_transjabo_leg(leg) {
                    init_transjabo = true;
                } else if is_mikro_leg(leg) {
                    init_mikro = true;
                } else {
                    init_regular = true;
                }
            }
            "mrt" => {
                if init_mrt_from.is_none() {
                    init_mrt_from = Some(leg.from_name.as_str());
                }
                init_mrt_to = Some(leg.to_name.as_str());
                init_mrt_stops += leg.stops_count;
            }
            _ => {}
        }
    }

    let first_mode_deducted: u32 = match first_group {
        Some("tj") => {
            if init_transjabo {
                TRANSJABODETABEK_FARE_IDR
            } else if init_regular {
                TJ_INTRAMODA_CAP_IDR
            } else if init_mikro {
                MIKROTRANS_FARE_IDR
            } else {
                jaklingko_part
            }
        }
        Some("mrt") => match (init_mrt_from.and_then(find_mrt_index), init_mrt_to.and_then(find_mrt_index)) {
            (Some(i1), Some(i2)) => MRT_FARE_MATRIX_K[i1][i2] * 1000,
            _ => (2000 + init_mrt_stops * 1000).clamp(3000, 14000),
        },
        Some("lrt_jakarta") => 5_000,
        _ => jaklingko_part,
    };

    let (jaklingko_tap_deducted, jaklingko_cashback) = if jaklingko_applied {
        let tap = first_mode_deducted.max(jaklingko_integrated_part);
        (tap, tap.saturating_sub(jaklingko_integrated_part))
    } else {
        (jaklingko_part, 0)
    };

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
        let discount_label = format!(
            "Potongan Tarif Integrasi (Rp2.500 + Rp250/km, maks Rp10.000, ~{:.1} km)",
            rounded_km
        );
        items.push(FareItem {
            mode: "jaklingko".to_string(),
            label: discount_label,
            amount: Some(-(jaklingko_savings as i64)),
            amount_low: None,
            amount_high: None,
            is_discount: true,
            is_estimated: false,
        });
    }

    fn integrated_labels(m: &str) -> &str {
        match m {
            "tj" => "TransJakarta / Mikrotrans",
            "mrt" => "MRT Jakarta",
            "lrt_jakarta" => "LRT Jakarta",
            other => other,
        }
    }
    fn separate_labels(m: &str) -> &str {
        match m {
            "krl" => "KRL",
            "lrt_jabodebek" => "LRT Jabodebek",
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

    let non_integrated_modes: Vec<String> = ["krl", "lrt_jabodebek"]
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
        jaklingko_tap_deducted,
        jaklingko_cashback,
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
        jaklingko_tap_deducted: base.jaklingko_tap_deducted,
        jaklingko_cashback: base.jaklingko_cashback,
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
        jaklingko_tap_deducted: 0,
        jaklingko_cashback: 0,
        jaklingko_modes: vec![],
        non_integrated_modes: vec![],
        has_estimated_fare: false,
    }
}
