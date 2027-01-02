use axum::body::Body;
use axum::http::{Request, StatusCode};
use routing_rs::ai::AiService;
use routing_rs::api::{build_app, build_app_with_ai_enabled, AppState};
use routing_rs::fares::calculate_transit_legs_fare;
use routing_rs::geocode::{search_local_places, GeocodeService};
use routing_rs::graph::TransitIndex;
use routing_rs::models::{
    GeoPointInput, LatLon, RecommendRequest, RouteLeg, StreetJobInput,
};
use routing_rs::recommend::compute_recommendations;
use routing_rs::reports::ReportService;
use routing_rs::router::{
    apply_short_walk_ojol_option, compute_point_to_point_alternatives,
    compute_point_to_point_alternatives_with_options, compute_shortest_paths_from,
    find_nearest_access_stops, has_optional_short_walk_access, is_line_operating_at,
    is_within_service_coverage, SearchOptions,
};
use routing_rs::street::StreetCacheService;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use tower::ServiceExt;

fn load_index() -> TransitIndex {
    let data_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("data")
        .join("build");
    TransitIndex::load_from_dir(&data_dir).expect("load data/build")
}

#[test]
fn test_kedaung_nearest_ojol_stop_smk_darussalam() {
    let index = load_index();
    // Kedaung (-6.3324, 106.7376) -> Monas (-6.1754, 106.8272)
    let kedaung_lat = -6.3324;
    let kedaung_lon = 106.7376;

    let mut smk_id = None;
    let mut baileys_id = None;
    for s in &index.stops {
        let nl = s.name.to_lowercase();
        if nl.contains("darussalam") && smk_id.is_none() {
            smk_id = Some(s.id.clone());
        }
        if nl.contains("baileys") && baileys_id.is_none() {
            baileys_id = Some(s.id.clone());
        }
    }
    let smk_id = smk_id.expect("SMK Darussalam stop must exist");
    let baileys_id = baileys_id.expect("Baileys Lagoon City stop must exist");

    // Simulate OSRM driving table where SMK Darussalam is shorter by road (e.g. 2100m vs 3400m)
    let mut road_dist = HashMap::new();
    road_dist.insert(smk_id.clone(), 2100u32);
    road_dist.insert(baileys_id.clone(), 3400u32);

    let out = compute_point_to_point_alternatives(
        &index,
        &GeoPointInput {
            label: Some("Kedaung".into()),
            lat: kedaung_lat,
            lon: kedaung_lon,
            stop_id: None,
        },
        &GeoPointInput {
            label: Some("Monas".into()),
            lat: -6.1754,
            lon: 106.8272,
            stop_id: None,
        },
        "offpeak",
        "10:00",
        "weekday",
        true,
        false,
        Some(&road_dist),
        None,
        3,
    );

    assert!(!out.routes.is_empty(), "Kedaung -> Monas must find routes");
    // On any TransJakarta option (e.g. S21/S22/D21), nearest ojol stop must be SMK Darussalam, never Baileys Lagoon City
    for r in &out.routes {
        let first_stop_name = r
            .first_mile
            .as_ref()
            .map(|fm| fm.stop.name.to_lowercase())
            .unwrap_or_default();
        assert!(
            !first_stop_name.contains("baileys"),
            "Route option must never pick Baileys Lagoon City when SMK Darussalam is closer by road, got: {first_stop_name}"
        );
    }
    let tj_option = out.routes.iter().find(|r| {
        r.transit_route
            .legs
            .iter()
            .any(|l| l.mode.as_deref() == Some("tj") || l.mode.as_deref() == Some("tj_non_brt"))
            && r.first_mile.as_ref().is_some_and(|fm| fm.stop.mode != "krl")
    });
    if let Some(tj_r) = tj_option {
        let fm_name = tj_r
            .first_mile
            .as_ref()
            .map(|fm| fm.stop.name.to_lowercase())
            .unwrap_or_default();
        assert!(
            fm_name.contains("darussalam"),
            "Expected SMK Darussalam for TJ boarding from Kedaung, got: {fm_name}"
        );
    }
}

#[test]
fn test_sawangan_and_short_walk_toggle() {
    let index = load_index();
    let out = compute_point_to_point_alternatives(
        &index,
        &GeoPointInput {
            label: Some("Sawangan".into()),
            lat: -6.3950,
            lon: 106.7620,
            stop_id: None,
        },
        &GeoPointInput {
            label: Some("Monas".into()),
            lat: -6.1754,
            lon: 106.8272,
            stop_id: None,
        },
        "offpeak",
        "10:00",
        "weekday",
        true,
        false,
        None,
        None,
        3,
    );
    assert!(!out.routes.is_empty(), "Sawangan -> Monas should return routes");

    // Blok M -> Monas has short walk legs (300m..1500m) for optional walk-vs-ojol toggle
    let mut blok_m_out = compute_point_to_point_alternatives(
        &index,
        &GeoPointInput {
            label: Some("Blok M".into()),
            lat: -6.2442,
            lon: 106.8012,
            stop_id: None,
        },
        &GeoPointInput {
            label: Some("Monas".into()),
            lat: -6.1754,
            lon: 106.8272,
            stop_id: None,
        },
        "offpeak",
        "10:00",
        "weekday",
        true,
        false,
        None,
        None,
        3,
    );
    assert!(
        has_optional_short_walk_access(&blok_m_out.routes),
        "Blok M -> Monas should expose optional 300m-1.5km walk vs ojol toggle"
    );
    let before_fare = blok_m_out.routes[0].fare.total_low;
    apply_short_walk_ojol_option(&mut blok_m_out.routes, "offpeak", true);
    let after_fare = blok_m_out.routes[0].fare.total_low;
    assert!(
        after_fare > before_fare,
        "Switching 300m-1.5km walk to ojol must increase totalLow fare ({before_fare} -> {after_fare})"
    );
}

#[test]
fn test_pamulang_to_univ_pancasila_straight_lebak_bulus() {
    let index = load_index();
    let mut road_dist = HashMap::new();
    road_dist.insert("tj_non_brt_B08052P".to_string(), 3980u32); // Pool BMP Ciputat
    road_dist.insert("tj_non_brt_B02945P".to_string(), 5024u32); // Pool PPD Ciputat
    road_dist.insert("tj_non_brt_B08053P".to_string(), 5067u32); // TIP TOP Ciputat
    road_dist.insert("tj_non_brt_B02919P".to_string(), 3845u32); // Pom Bensin Ciputat
    road_dist.insert("tj_non_brt_B05291P".to_string(), 3810u32); // SMK Darussalam

    let out = compute_point_to_point_alternatives(
        &index,
        &GeoPointInput {
            label: Some("Pamulang".into()),
            lat: -6.3426,
            lon: 106.7347,
            stop_id: None,
        },
        &GeoPointInput {
            label: Some("Universitas Pancasila".into()),
            lat: -6.3393,
            lon: 106.8323,
            stop_id: None,
        },
        "offpeak",
        "10:00",
        "weekday",
        true,
        false,
        Some(&road_dist),
        None,
        3,
    );
    assert!(!out.routes.is_empty());
    assert!(
        out.routes[0].tags.iter().any(|t| t == "Termurah"),
        "Expected routes[0] to carry 'Termurah' tag, got: {:?}",
        out.routes[0].tags
    );
    for r in &out.routes {
        let fm_name = r
            .first_mile
            .as_ref()
            .map(|m| m.stop.name.to_lowercase())
            .unwrap_or_default();
        assert!(
            !fm_name.contains("pom bensin ciputat")
                && !fm_name.contains("pool bmp")
                && !fm_name.contains("pool ppd")
                && !fm_name.contains("tip top"),
            "Pamulang route should not board/detour via Pom Bensin/Pool Ciputat, got: {fm_name}"
        );
        for leg in &r.transit_route.legs {
            let fn_l = leg.from_name.to_lowercase();
            let tn_l = leg.to_name.to_lowercase();
            assert!(
                !fn_l.contains("pool bmp")
                    && !fn_l.contains("pool ppd")
                    && !tn_l.contains("pool bmp")
                    && !tn_l.contains("pool ppd"),
                "Pamulang route should not loop south through Ciputat pools: {} -> {}",
                leg.from_name,
                leg.to_name
            );
        }
        if r.transit_route
            .lines_used
            .iter()
            .any(|l| l == "TJ_S21" || l == "TJ_S22")
        {
            assert!(
                fm_name.contains("darussalam"),
                "When using S21/S22 from Pamulang, must board heading north at SMK Darussalam, got: {fm_name}"
            );
        }
    }
}

#[test]
fn test_schedule_windows_cibubur_and_sunday_51st() {
    let index = load_index();

    // Direct schedule checks
    assert!(is_line_operating_at(index.get_line("TJ_7U"), Some(330), "weekday", 0)); // 05:30 weekday
    assert!(!is_line_operating_at(index.get_line("TJ_7U"), Some(600), "weekday", 0)); // 10:00 weekday
    assert!(!is_line_operating_at(index.get_line("TJ_7U"), Some(420), "sunday", 0)); // 07:00 sunday

    assert!(is_line_operating_at(index.get_line("TJ_7T"), Some(330), "weekday", 0)); // 05:30 weekday
    assert!(!is_line_operating_at(index.get_line("TJ_7T"), Some(600), "weekday", 0)); // 10:00 weekday

    assert!(!is_line_operating_at(index.get_line("TJ_51ST"), Some(600), "weekday", 0));
    assert!(is_line_operating_at(index.get_line("TJ_51ST"), Some(480), "sunday", 0));

    // Cibubur -> Kuningan at 10:00 weekday must never suggest 7U/7T
    let out_10 = compute_point_to_point_alternatives(
        &index,
        &GeoPointInput {
            label: Some("Cibubur".into()),
            lat: -6.3728,
            lon: 106.8935,
            stop_id: None,
        },
        &GeoPointInput {
            label: Some("Kuningan".into()),
            lat: -6.2248,
            lon: 106.8331,
            stop_id: None,
        },
        "offpeak",
        "10:00",
        "weekday",
        true,
        false,
        None,
        None,
        3,
    );
    for r in &out_10.routes {
        for leg in &r.transit_route.legs {
            assert_ne!(leg.line_id.as_deref(), Some("TJ_7U"));
            assert_ne!(leg.line_id.as_deref(), Some("TJ_7T"));
        }
    }

    // Weekday TJ 1 alt_lines must NEVER include Sunday-only TJ_51ST
    let blok_m_brt = index
        .stops
        .iter()
        .find(|s| s.name.eq_ignore_ascii_case("Blok M") && s.mode == "tj")
        .map(|s| s.id.clone())
        .expect("Blok M TJ BRT stop");
    let monas_brt = index
        .stops
        .iter()
        .find(|s| s.name.eq_ignore_ascii_case("Monumen Nasional") && s.mode == "tj")
        .or_else(|| index.stops.iter().find(|s| s.name.eq_ignore_ascii_case("Monas") && s.mode == "tj"))
        .map(|s| s.id.clone())
        .expect("Monas TJ BRT stop");
    let opts = SearchOptions {
        transfer_penalty: 5.0,
        depart_hhmm: Some("10:00"),
        day_type: "weekday",
        ..Default::default()
    };
    let routes = compute_shortest_paths_from(&index, &blok_m_brt, "offpeak", &opts);
    if let Some(tr) = routes.get(&monas_brt) {
        for leg in &tr.legs {
            assert!(
                leg.alt_lines.iter().all(|a| a.line_id != "TJ_51ST"),
                "Sunday-only TJ_51ST leaked into weekday alt_lines!"
            );
        }
    }
}

#[test]
fn test_no_same_line_uturn_loops_bekasi_pejuang() {
    let index = load_index();
    let out = compute_point_to_point_alternatives(
        &index,
        &GeoPointInput {
            label: Some("Pejuang Bekasi".into()),
            lat: -6.1975,
            lon: 106.9735,
            stop_id: None,
        },
        &GeoPointInput {
            label: Some("Monas".into()),
            lat: -6.1754,
            lon: 106.8272,
            stop_id: None,
        },
        "offpeak",
        "10:00",
        "weekday",
        true,
        false,
        None,
        None,
        3,
    );
    assert!(!out.routes.is_empty());
    for r in &out.routes {
        let mut seen = std::collections::HashSet::new();
        for leg in &r.transit_route.legs {
            if leg.kind == "ride" {
                let lid = leg.line_id.as_deref().unwrap_or("");
                assert!(
                    seen.insert(lid.to_string()),
                    "Same line {lid} boarded twice in one route!"
                );
            }
        }
    }
}

#[test]
fn test_sunter_12p_single_leg_and_jaklingko_fare_rules() {
    let index = load_index();

    // Test 12P merges consecutive ride edges into 1 leg when riding Sunter -> St. LRT Boulevard Utara
    let sunter_stop = index
        .stops
        .iter()
        .find(|s| s.name.contains("Danau Sunter Selatan 5"))
        .map(|s| s.id.clone());
    let lrt_prok = index
        .stops
        .iter()
        .find(|s| s.name == "Proklamasi" && s.mode == "lrt_jakarta")
        .map(|s| s.id.clone());
    if let (Some(u), Some(v)) = (sunter_stop, lrt_prok) {
        let opts = SearchOptions {
            transfer_penalty: 5.0,
            depart_hhmm: Some("10:00"),
            day_type: "weekday",
            ..Default::default()
        };
        let routes = compute_shortest_paths_from(&index, &u, "offpeak", &opts);
        if let Some(tr) = routes.get(&v) {
            let ride_12p_count = tr
                .legs
                .iter()
                .filter(|l| l.kind == "ride" && l.line_id.as_deref() == Some("TJ_12P"))
                .count();
            assert!(
                ride_12p_count <= 1,
                "12P must be merged into at most 1 ride leg, found {ride_12p_count}"
            );
        }
    }

    // Synthetic Tarif Integrasi Pergub DKI 31/2026 (efektif 2 Januari 2027) tests
    let make_leg = |line_id: &str, mode: &str, from_id: &str, from_name: &str, from_t: &str, to_id: &str, to_name: &str, to_t: &str| RouteLeg {
        kind: "ride".into(),
        line_id: Some(line_id.into()),
        dir: Some(0),
        line_name: Some(line_id.into()),
        display_line_name: Some(line_id.into()),
        direction_label: None,
        mode: Some(mode.into()),
        service_type: None,
        fare_idr: Some(5000),
        color: Some("#000000".into()),
        text_color: Some("#FFFFFF".into()),
        conf: Some("headway".into()),
        schedule_note: None,
        from_stop_id: from_id.into(),
        from_name: from_name.into(),
        from_stop_type: Some(from_t.into()),
        to_stop_id: to_id.into(),
        to_name: to_name.into(),
        to_stop_type: Some(to_t.into()),
        stops_count: 5,
        pass_stops: vec![],
        ride_min: 18.0,
        walk_min: 0.0,
        wait_low: 2.0,
        wait_high: 5.0,
        alt_lines: vec![],
        coords: vec![[-6.2442, 106.8012], [-6.2000, 106.8230]],
        geometry: vec![],
    };

    // Case A: MRT + TJ BRT tap-out -> eligible & <= Rp10.000
    let legs_mrt_brt = vec![
        make_leg("MRT_M", "mrt", "mrt_blok_m", "Blok M", "rail", "mrt_dukuh", "Dukuh Atas", "rail"),
        make_leg("TJ_1", "tj", "tj_brt_da", "Dukuh Atas", "brt", "tj_brt_monas", "Monas", "brt"),
    ];
    let fare_ok = calculate_transit_legs_fare(&legs_mrt_brt, "offpeak", true, Some(45.0));
    assert!(fare_ok.jaklingko_eligible && fare_ok.jaklingko_applied);
    assert!(fare_ok.transit_total <= 10_000);
    assert!(fare_ok.jaklingko_savings > 0);

    // Case B: MRT + TJ Non-BRT tap-out -> eligible under Pergub 31/2026 (no longer blocked)
    let legs_mrt_nonbrt = vec![
        make_leg("MRT_M", "mrt", "mrt_blok_m", "Blok M", "rail", "mrt_dukuh", "Dukuh Atas", "rail"),
        make_leg("TJ_1N", "tj_non_brt", "tj_non_brt_1", "Stop 1", "non_brt", "tj_non_brt_2", "Stop 2", "non_brt"),
    ];
    let fare_nonbrt = calculate_transit_legs_fare(&legs_mrt_nonbrt, "offpeak", true, Some(45.0));
    assert!(fare_nonbrt.jaklingko_eligible);
    assert!(!fare_nonbrt.jaklingko_blocked_non_brt_tap_out);
    assert!(fare_nonbrt.transit_total <= 10_000);

    // Case C: Two consecutive TJ legs transferring via Non-BRT Bus Stop within 180 min -> intramoda cap Rp5.000
    let legs_retap = vec![
        make_leg("TJ_1", "tj", "tj_brt_a", "Halte A", "brt", "tj_non_brt_b", "Bus Stop B", "non_brt"),
        make_leg("TJ_2", "tj_non_brt", "tj_non_brt_b", "Bus Stop B", "non_brt", "tj_brt_c", "Halte C", "brt"),
    ];
    let fare_retap = calculate_transit_legs_fare(&legs_retap, "offpeak", true, Some(40.0));
    assert_eq!(fare_retap.transit_total, 5000);

    // Case D: KRL + MRT -> not integrated
    let legs_krl_mrt = vec![
        make_leg("KRL_B", "krl", "krl_1", "Pasar Minggu", "rail", "krl_2", "Sudirman", "rail"),
        make_leg("MRT_M", "mrt", "mrt_dukuh", "Dukuh Atas", "rail", "mrt_hi", "Bundaran HI", "rail"),
    ];
    let fare_krl = calculate_transit_legs_fare(&legs_krl_mrt, "offpeak", true, Some(50.0));
    assert!(!fare_krl.jaklingko_eligible);

    // Case E: > 180 min -> expired
    let fare_exp = calculate_transit_legs_fare(&legs_mrt_brt, "offpeak", true, Some(195.0));
    assert!(!fare_exp.jaklingko_eligible);
    assert!(fare_exp.jaklingko_expired_180);

    // Case F: Transjabodetabek S21 alone = Rp10.000; S21 + MRT integrated within 180 min = Rp10.000
    let mut s21_leg = make_leg(
        "TJ_S21",
        "tj_non_brt",
        "tj_non_brt_s1",
        "Pool PPD Ciputat",
        "non_brt",
        "tj_non_brt_s2",
        "M Bloc",
        "non_brt",
    );
    s21_leg.service_type = Some("transjabodetabek".into());
    s21_leg.fare_idr = Some(10_000);
    let fare_s21 = calculate_transit_legs_fare(&[s21_leg.clone()], "offpeak", true, Some(55.0));
    assert_eq!(fare_s21.transit_total, 10_000);

    let fare_s21_mrt = calculate_transit_legs_fare(
        &[
            s21_leg,
            make_leg("MRT_NS", "mrt", "mrt_bm", "Blok M", "rail", "mrt_da", "Dukuh Atas", "rail"),
        ],
        "offpeak",
        true,
        Some(75.0),
    );
    assert!(fare_s21_mrt.jaklingko_eligible && fare_s21_mrt.jaklingko_applied);
    assert!(fare_s21_mrt.transit_total <= 10_000);
    assert_eq!(fare_s21_mrt.jaklingko_tap_deducted, 10_000);
    assert_eq!(fare_s21_mrt.jaklingko_cashback, 10_000 - fare_s21_mrt.transit_total);

    // Case G: Transjabodetabek T31 BRT -> BRT = Rp5.000; BRT -> Non-BRT = Rp10.000
    let mut t31_brt_to_brt = make_leg(
        "TJ_T31",
        "tj_non_brt",
        "tj_brt_H00036C",
        "Petamburan",
        "brt",
        "tj_brt_H00067P",
        "Senayan Bank Jakarta",
        "brt",
    );
    t31_brt_to_brt.service_type = Some("transjabodetabek".into());
    t31_brt_to_brt.fare_idr = Some(10_000);
    let fare_t31_brt = calculate_transit_legs_fare(&[t31_brt_to_brt], "offpeak", true, Some(15.0));
    assert_eq!(fare_t31_brt.transit_total, 5_000);

    let mut t31_brt_to_nonbrt = make_leg(
        "TJ_T31",
        "tj_non_brt",
        "tj_brt_H00036C",
        "Petamburan",
        "brt",
        "tj_non_brt_B08123P",
        "Shelter PIK 2",
        "non_brt",
    );
    t31_brt_to_nonbrt.service_type = Some("transjabodetabek".into());
    t31_brt_to_nonbrt.fare_idr = Some(10_000);
    let fare_t31_full = calculate_transit_legs_fare(&[t31_brt_to_nonbrt], "offpeak", true, Some(80.0));
    assert_eq!(fare_t31_full.transit_total, 10_000);

    // Case H: MRT alone -> regular 13-station matrix fare, NOT integrated
    let mrt_only_leg = make_leg(
        "MRT_NS",
        "mrt",
        "mrt_lb",
        "Lebak Bulus",
        "rail",
        "mrt_hi",
        "Bundaran HI",
        "rail",
    );
    let fare_mrt_only =
        calculate_transit_legs_fare(&[mrt_only_leg.clone()], "offpeak", true, Some(35.0));
    assert_eq!(fare_mrt_only.transit_total, 14_000);
    assert!(!fare_mrt_only.jaklingko_eligible);
    assert!(!fare_mrt_only.jaklingko_applied);

    // Case I: TJ Non-BRT -> MRT within 3 hours -> integration applies (<= Rp10.000)
    let mut tj_1q_leg = make_leg(
        "TJ_1Q",
        "tj_non_brt",
        "tj_non_brt_a",
        "Blok M",
        "non_brt",
        "tj_non_brt_b",
        "Lebak Bulus",
        "non_brt",
    );
    tj_1q_leg.service_type = Some("non_brt".into());
    tj_1q_leg.fare_idr = Some(5_000);
    let fare_nonbrt_then_mrt =
        calculate_transit_legs_fare(&[tj_1q_leg, mrt_only_leg], "offpeak", true, Some(65.0));
    assert!(fare_nonbrt_then_mrt.jaklingko_eligible && fare_nonbrt_then_mrt.jaklingko_applied);
    assert!(!fare_nonbrt_then_mrt.jaklingko_blocked_non_brt_tap_out);
    assert_eq!(fare_nonbrt_then_mrt.regular_transit_total, 19_000);
    assert!(fare_nonbrt_then_mrt.transit_total <= 10_000);
    assert!(fare_nonbrt_then_mrt.jaklingko_savings >= 9_000);

    // Case J: Official simulator example — S21 (6 km) -> JAK.32 (2 km) -> MRT (13 km) = 21 km
    // Integrated fare: Rp2.500 + 21 * Rp250 = Rp7.750; initial tap-out Rp10.000; cashback Rp2.250
    let mut s21_sim = make_leg(
        "TJ_S21",
        "tj_non_brt",
        "tj_non_brt_baileys",
        "Baileys Lagoon City",
        "non_brt",
        "tj_non_brt_rakartini",
        "RA Kartini",
        "non_brt",
    );
    s21_sim.service_type = Some("transjabodetabek".into());
    s21_sim.fare_idr = Some(10_000);
    s21_sim.coords = vec![[-6.3300, 106.7500], [-6.2830, 106.7500]]; // ~5.85 km curved

    let mut jak32_sim = make_leg(
        "TJ_JAK.32",
        "mikrotrans",
        "mikrotrans_rakartini",
        "RA Kartini",
        "mikrotrans",
        "mikrotrans_lb",
        "Lebak Bulus",
        "mikrotrans",
    );
    jak32_sim.service_type = Some("mikrotrans".into());
    jak32_sim.fare_idr = Some(2_000);
    jak32_sim.coords = vec![[-6.2830, 106.7500], [-6.2675, 106.7500]]; // ~1.93 km curved

    let mut mrt_sim = make_leg(
        "MRT_NS",
        "mrt",
        "mrt_lb",
        "Lebak Bulus",
        "rail",
        "mrt_sa",
        "Setiabudi Astra",
        "rail",
    );
    mrt_sim.coords = vec![[-6.2675, 106.7500], [-6.1645, 106.7500]]; // ~12.83 km curved

    let fare_sim = calculate_transit_legs_fare(
        &[s21_sim, jak32_sim, mrt_sim],
        "offpeak",
        true,
        Some(75.0),
    );
    assert!(fare_sim.jaklingko_eligible && fare_sim.jaklingko_applied);
    assert_eq!(fare_sim.transit_total, 7_750);
    assert_eq!(fare_sim.jaklingko_tap_deducted, 10_000);
    assert_eq!(fare_sim.jaklingko_cashback, 2_250);

    // Case K: MRT (Lebak Bulus -> Bundaran HI = Rp14.000) -> TJ Non-BRT (2 km)
    let mut mrt_first = make_leg(
        "MRT_NS",
        "mrt",
        "mrt_lb",
        "Lebak Bulus",
        "rail",
        "mrt_hi",
        "Bundaran HI",
        "rail",
    );
    mrt_first.coords = vec![[-6.2892, 106.7749], [-6.1918, 106.8230]]; // ~13.4 km curved
    let mut tj_after = make_leg(
        "TJ_1N",
        "tj_non_brt",
        "tj_non_brt_hi",
        "Bundaran HI",
        "non_brt",
        "tj_non_brt_next",
        "Sarinah",
        "non_brt",
    );
    tj_after.service_type = Some("non_brt".into());
    tj_after.fare_idr = Some(5_000);
    tj_after.coords = vec![[-6.1918, 106.8230], [-6.1763, 106.8230]]; // ~1.93 km curved

    let fare_mrt_then_tj =
        calculate_transit_legs_fare(&[mrt_first, tj_after], "offpeak", true, Some(60.0));
    assert!(fare_mrt_then_tj.jaklingko_eligible && fare_mrt_then_tj.jaklingko_applied);
    assert_eq!(fare_mrt_then_tj.jaklingko_tap_deducted, 14_000);
    assert_eq!(
        fare_mrt_then_tj.jaklingko_cashback,
        14_000 - fare_mrt_then_tj.transit_total
    );
    assert!(fare_mrt_then_tj.jaklingko_cashback > 0);
}

#[tokio::test]
async fn test_curated_skybridge_and_http_endpoints() {
    let index = load_index();
    let sky_key = "krl_rail_node_4925555833|lrt_jabodebek_rail_node_8174072570";
    assert!(
        index.transfer_shapes.contains_key(sky_key),
        "Curated Dukuh Atas skybridge must exist in transfer_shapes.json"
    );

    // Local geocode + Indonesian abbreviation expansion tests
    assert_eq!(
        routing_rs::geocode::expand_indonesian_query("unpam"),
        "Universitas Pamulang"
    );
    let gbk_res = search_local_places("gbk", &index, 6);
    assert!(
        !gbk_res.is_empty(),
        "Abbreviation search 'gbk' must return local POI/stop hits"
    );
    let ui_res = search_local_places("ui", &index, 6);
    assert!(
        !ui_res.is_empty(),
        "Abbreviation search 'ui' must return Universitas Indonesia station"
    );

    // Build real Axum app state and test endpoints via oneshot
    let state = Arc::new(AppState {
        index,
        street: StreetCacheService::new(),
        geocode: GeocodeService::new(),
        ai: AiService::new_offline(),
        reports: ReportService::new(),
    });
    let app = build_app(state);

    // 1. /healthz
    let resp = app
        .clone()
        .oneshot(Request::builder().uri("/healthz").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // 2. /api/geocode?q=unpam&mode=local
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/geocode?q=unpam&mode=local")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // 3. /api/street/batch with curated skybridge
    let batch_body = serde_json::json!({
        "jobs": [
            StreetJobInput {
                slot: "transfer-0".into(),
                from: LatLon { lat: -6.20241, lon: 106.82345 },
                to: LatLon { lat: -6.20483, lon: 106.82553 },
                profile: "transfer".into(),
                transfer_key: Some(sky_key.into()),
            }
        ]
    });
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/street/batch")
                .header("content-type", "application/json")
                .body(Body::from(batch_body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
    let val: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(val["results"][0]["source"], "curated_skybridge");
    assert_eq!(val["results"][0]["connector_type"], "skybridge");
    assert_eq!(val["results"][0]["tap_out_required"], true);

    // 4. /api/route (Blok M -> Monas, skip_remote_table=true for deterministic offline test)
    let route_body = serde_json::json!({
        "origin": { "label": "Blok M", "lat": -6.2442, "lon": 106.8012 },
        "dest": { "label": "Monas", "lat": -6.1754, "lon": 106.8272 },
        "depart_time": "10:00",
        "day_type": "weekday",
        "period": "auto",
        "use_integration": true,
        "skip_remote_table": true
    });
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/route")
                .header("content-type", "application/json")
                .body(Body::from(route_body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let r1_bytes = axum::body::to_bytes(resp.into_body(), 2 * 1024 * 1024).await.unwrap();
    let r1_val: serde_json::Value = serde_json::from_slice(&r1_bytes).unwrap();

    let resp_cached = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/route")
                .header("content-type", "application/json")
                .body(Body::from(route_body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp_cached.status(), StatusCode::OK);
    let r2_bytes = axum::body::to_bytes(resp_cached.into_body(), 2 * 1024 * 1024).await.unwrap();
    let r2_val: serde_json::Value = serde_json::from_slice(&r2_bytes).unwrap();
    assert_eq!(
        r1_val["routes"].as_array().map(|a| a.len()),
        r2_val["routes"].as_array().map(|a| a.len())
    );
    assert_eq!(r1_val["routes"][0]["signature"], r2_val["routes"][0]["signature"]);

    let resp_stops_raw = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/stops-index")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp_stops_raw.status(), StatusCode::OK);
    let stops_bytes = axum::body::to_bytes(resp_stops_raw.into_body(), 4 * 1024 * 1024).await.unwrap();
    let stops_val: serde_json::Value = serde_json::from_slice(&stops_bytes).unwrap();
    assert_eq!(stops_val["v"], 2);
    assert!(stops_val["stops"].as_array().map(|a| a.len()).unwrap_or(0) >= 7000);
    assert_eq!(stops_val["stops"][0].as_array().map(|a| a.len()), Some(8));

    let resp_stops_gz = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/stops-index")
                .header("accept-encoding", "gzip")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp_stops_gz.status(), StatusCode::OK);
    assert_eq!(
        resp_stops_gz.headers().get("content-encoding").and_then(|v| v.to_str().ok()),
        Some("gzip")
    );

    let resp_stop_ok = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/stop?id=tj_brt_H00047P")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp_stop_ok.status(), StatusCode::OK);
    let stop_bytes = axum::body::to_bytes(resp_stop_ok.into_body(), 1024 * 1024).await.unwrap();
    let stop_val: serde_json::Value = serde_json::from_slice(&stop_bytes).unwrap();
    assert!(
        stop_val["lines"]
            .as_array()
            .is_some_and(|arr| arr.iter().any(|l| l["id"] == "TJ_1"))
    );
    assert!(
        stop_val["connections"].as_array().is_some_and(|arr| arr.iter().any(|c| {
            c["to_name"] == "Galunggung"
                && c["connector_type"] == "paid_jpo"
                && c["tap_out_required"] == false
        }))
    );

    let resp_stop_404 = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/stop?id=tidak_ada")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp_stop_404.status(), StatusCode::NOT_FOUND);

    let resp_line_ok = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/line?id=TJ_1")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp_line_ok.status(), StatusCode::OK);
    let line_bytes = axum::body::to_bytes(resp_line_ok.into_body(), 2 * 1024 * 1024).await.unwrap();
    let line_val: serde_json::Value = serde_json::from_slice(&line_bytes).unwrap();
    assert_eq!(line_val["code"], "1");
    assert!(
        line_val["paths"]
            .as_array()
            .is_some_and(|arr| !arr.is_empty()
                && arr.iter().all(|p| p.as_array().map(|pts| pts.len()).unwrap_or(0) >= 2))
    );
    assert!(line_val["stops"].as_array().map(|a| a.len()).unwrap_or(0) >= 10);

    let resp_line_404 = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/line?id=tidak_ada")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp_line_404.status(), StatusCode::NOT_FOUND);

    // 5. /api/network?layer=rail
    let resp = app
        .oneshot(
            Request::builder()
                .uri("/api/network?layer=rail")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // 6. Direct recommendations & itinerary smoke check
    let idx = load_index();
    let rec_req = RecommendRequest {
        origin: GeoPointInput {
            label: Some("Bundaran HI".into()),
            lat: -6.1918,
            lon: 106.8230,
            stop_id: None,
        },
        category: "all".into(),
        tier: "all".into(),
        search: String::new(),
        hide_closed: true,
        depart_time: "10:00".into(),
        day_type: "weekday".into(),
        period: "auto".into(),
        use_integration: true,
        include_itinerary: true,
        itinerary_count: 4,
        limit: 20,
    };
    let recs = compute_recommendations(&idx, &rec_req);
    assert!(!recs.recommendations.is_empty());
    assert!(recs.itinerary.len() >= 3);
    let _ = find_nearest_access_stops;
}

#[tokio::test]
async fn test_jaklingko_mikrotrans_routing_and_fares() {
    let index = load_index();
    let mikro_lines = index.lines.iter().filter(|l| l.mode == "mikrotrans").count();
    let mikro_stops = index.stops.iter().filter(|s| s.mode == "mikrotrans").count();
    assert!(mikro_lines >= 90, "Expected >= 90 mikrotrans lines, got {mikro_lines}");
    assert!(mikro_stops > 1000, "Expected > 1000 mikrotrans stops, got {mikro_stops}");

    // 1. /api/network?layer=mikrotrans
    let state = Arc::new(AppState {
        index,
        street: StreetCacheService::new(),
        geocode: GeocodeService::new(),
        ai: AiService::new_offline(),
        reports: ReportService::new(),
    });
    let app = build_app(state);
    let resp = app
        .oneshot(
            Request::builder()
                .uri("/api/network?layer=mikrotrans")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), 16 * 1024 * 1024).await.unwrap();
    let fc: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert!(
        fc["features"].as_array().is_some_and(|a| !a.is_empty()),
        "Mikrotrans GeoJSON layer must have features"
    );

    // 2. Fare rules for Mikrotrans under Pergub 31/2026: Rp2.000 single, Rp5.000 intramoda cap with TJ
    let make_leg = |line_id: &str, mode: &str, from_id: &str, from_name: &str, from_t: &str, to_id: &str, to_name: &str, to_t: &str| RouteLeg {
        kind: "ride".into(),
        line_id: Some(line_id.into()),
        dir: Some(0),
        line_name: Some(line_id.into()),
        display_line_name: Some(line_id.into()),
        direction_label: None,
        mode: Some(mode.into()),
        service_type: if mode == "mikrotrans" { Some("mikrotrans".into()) } else { None },
        fare_idr: Some(if mode == "mikrotrans" { 2000 } else { 5000 }),
        color: Some("#00609C".into()),
        text_color: Some("#FFFFFF".into()),
        conf: Some("estimated".into()),
        schedule_note: None,
        from_stop_id: from_id.into(),
        from_name: from_name.into(),
        from_stop_type: Some(from_t.into()),
        to_stop_id: to_id.into(),
        to_name: to_name.into(),
        to_stop_type: Some(to_t.into()),
        stops_count: 6,
        pass_stops: vec![],
        ride_min: 14.0,
        walk_min: 0.0,
        wait_low: 3.0,
        wait_high: 6.0,
        alt_lines: vec![],
        coords: vec![[-6.30, 106.80], [-6.24, 106.80]],
        geometry: vec![],
    };

    let pure_mikro = calculate_transit_legs_fare(
        &[make_leg("TJ_JAK.03", "mikrotrans", "mikrotrans_1", "Andara", "mikrotrans", "tj_brt_lb", "Lebak Bulus", "brt")],
        "offpeak",
        true,
        Some(20.0),
    );
    assert_eq!(pure_mikro.transit_total, 2000);
    assert!(!pure_mikro.jaklingko_blocked_non_brt_tap_out);

    let mikro_plus_tj = calculate_transit_legs_fare(
        &[
            make_leg("TJ_JAK.03", "mikrotrans", "mikrotrans_1", "Andara", "mikrotrans", "tj_brt_lb", "Lebak Bulus", "brt"),
            make_leg("TJ_8", "tj", "tj_brt_lb", "Lebak Bulus", "brt", "tj_brt_pi", "Pondok Indah", "brt"),
        ],
        "offpeak",
        true,
        Some(35.0),
    );
    assert_eq!(mikro_plus_tj.transit_total, 5000);

    let mikro_plus_mrt = calculate_transit_legs_fare(
        &[
            make_leg("TJ_JAK.102", "mikrotrans", "mikrotrans_1", "Halte A", "mikrotrans", "mrt_lb", "Lebak Bulus", "rail"),
            make_leg("MRT_NS", "mrt", "mrt_lb", "Lebak Bulus", "rail", "mrt_bm", "Blok M", "rail"),
        ],
        "offpeak",
        true,
        Some(35.0),
    );
    assert!(!mikro_plus_mrt.jaklingko_blocked_non_brt_tap_out);
    assert_eq!(mikro_plus_mrt.items[0].amount, Some(2000));

    let mikro_mrt_brt = calculate_transit_legs_fare(
        &[
            make_leg("TJ_JAK.102", "mikrotrans", "mikrotrans_1", "Halte A", "mikrotrans", "mrt_lb", "Lebak Bulus", "rail"),
            make_leg("MRT_NS", "mrt", "mrt_lb", "Lebak Bulus", "rail", "mrt_da", "Dukuh Atas", "rail"),
            make_leg("TJ_1", "tj", "tj_brt_da", "Dukuh Atas", "brt", "tj_brt_monas", "Monas", "brt"),
        ],
        "offpeak",
        true,
        Some(55.0),
    );
    assert!(mikro_mrt_brt.jaklingko_applied);
    assert!(mikro_mrt_brt.transit_total <= 10_000);

    // 3. Real routing query in JakLingko-served area (Andara -> Blok M)
    let idx = load_index();
    let out = compute_point_to_point_alternatives(
        &idx,
        &GeoPointInput {
            label: Some("Andara".into()),
            lat: -6.3105,
            lon: 106.8035,
            stop_id: None,
        },
        &GeoPointInput {
            label: Some("Blok M".into()),
            lat: -6.2442,
            lon: 106.8012,
            stop_id: None,
        },
        "offpeak",
        "10:00",
        "weekday",
        true,
        false,
        None,
        None,
        3,
    );
    assert!(!out.routes.is_empty(), "Andara -> Blok M must return routes");
    for r in &out.routes {
        for leg in &r.transit_route.legs {
            if leg.kind == "ride" {
                assert!(leg.geometry.len() >= 2, "Ride leg geometry must not be empty");
            }
        }
    }
}

#[test]
fn test_lebak_bulus_no_underpass_boomerang_or_backwards_rail() {
    let index = load_index();
    let origin = GeoPointInput {
        label: Some("Kementerian PU Lebak Bulus".into()),
        lat: -6.2864,
        lon: 106.7736,
        stop_id: None,
    };

    for (dest_name, dlat, dlon) in [
        ("Ciputat", -6.3118, 106.7475),
        ("Pamulang", -6.3426, 106.7347),
    ] {
        let out = compute_point_to_point_alternatives(
            &index,
            &origin,
            &GeoPointInput {
                label: Some(dest_name.into()),
                lat: dlat,
                lon: dlon,
                stop_id: None,
            },
            "offpeak",
            "10:00",
            "weekday",
            true,
            false,
            None,
            None,
            3,
        );
        assert!(
            !out.routes.is_empty(),
            "Kementerian PU -> {dest_name} must return routes"
        );

        let mut has_direct_s21_or_s22 = false;
        for r in &out.routes {
            for leg in &r.transit_route.legs {
                assert!(
                    !leg.from_name.contains("Underpass Lebak Bulus")
                        && !leg.to_name.contains("Underpass Lebak Bulus"),
                    "Route to {dest_name} must not boomerang via Underpass Lebak Bulus"
                );
                assert_ne!(
                    leg.line_id.as_deref(),
                    Some("TJ_8"),
                    "Route to {dest_name} must not take TJ_8 to Underpass Lebak Bulus"
                );
                if leg.line_id.as_deref() == Some("MRT_NS")
                    && leg.from_name.contains("Fatmawati")
                    && leg.to_name.contains("Lebak Bulus")
                {
                    panic!(
                        "Route to {dest_name} must not take backwards ojol Fatmawati -> MRT Lebak Bulus"
                    );
                }
            }
            if r.transit_route.transfers == 0
                && r.transit_route.legs.iter().any(|l| {
                    matches!(l.line_id.as_deref(), Some("TJ_S21") | Some("TJ_S22"))
                })
            {
                has_direct_s21_or_s22 = true;
            }
            let has_jak102_s22 = r
                .transit_route
                .legs
                .iter()
                .any(|l| l.line_id.as_deref() == Some("TJ_JAK.102"))
                && r.transit_route
                    .legs
                    .iter()
                    .any(|l| matches!(l.line_id.as_deref(), Some("TJ_S21") | Some("TJ_S22")));
            assert!(
                !has_jak102_s22,
                "Redundant JAK.102 + S21/S22 detour to {dest_name} should be filtered out"
            );
        }
        assert!(
            has_direct_s21_or_s22,
            "Expected direct 0-transfer TJ_S21/TJ_S22 option for Kementerian PU -> {dest_name}"
        );
    }
}

#[tokio::test]
async fn test_major_skybridge_and_jpo_connectors() {
    let index = load_index();
    let find_id = |name: &str, mode: &str| -> String {
        index
            .stops
            .iter()
            .find(|s| s.mode == mode && s.name.eq_ignore_ascii_case(name))
            .map(|s| s.id.clone())
            .unwrap_or_else(|| panic!("Stop {mode}:{name} must exist"))
    };

    let pairs = vec![
        (find_id("Jaga Jakarta", "tj"), find_id("Senen TOYOTA Rangga", "tj"), "Senen JPO", "paid_jpo", false),
        (find_id("Matraman", "tj"), find_id("Flyover Pramuka", "tj"), "Matraman JPO", "paid_jpo", false),
        (find_id("Bendungan Hilir", "tj"), find_id("Semanggi", "tj"), "Benhil-Semanggi JPO", "paid_jpo", false),
        (find_id("Grogol", "tj"), find_id("Grogol Reformasi", "tj"), "Grogol JPO", "paid_jpo", false),
        (find_id("ASEAN Headquarters", "mrt"), find_id("CSW 1", "tj"), "MRT ASEAN-CSW 1", "skybridge", true),
        (find_id("Juanda", "krl"), find_id("Juanda", "tj"), "KRL-TJ Juanda", "jpo", true),
        (find_id("Sudirman", "krl"), find_id("Dukuh Atas BNI", "mrt"), "Terowongan Kendal", "tunnel", true),
        (find_id("Bundaran HI Bank Jakarta", "mrt"), find_id("Bundaran HI Astra", "tj"), "MRT-TJ Bundaran HI", "underground", true),
        (find_id("Velodrome", "lrt_jakarta"), find_id("Pemuda Rawamangun", "tj"), "LRTJ Velodrome-Pemuda", "skybridge", true),
        (find_id("Cawang", "lrt_jabodebek"), find_id("Cawang", "tj"), "LRTJB-TJ Cawang", "skybridge", true),
    ];

    for (u, v, label, _, _) in &pairs {
        let key = format!("{u}|{v}");
        assert!(
            index.transfer_shapes.contains_key(&key),
            "Missing transfer shape for {label} ({key})"
        );
    }

    let tm_id = find_id("Tegal Mampang", "tj");
    let tp_timur_id = find_id("Tegal Parang Arah Timur", "tj");
    let tp_barat_id = find_id("Tegal Parang Arah Barat", "tj");
    for (u, v, label) in [
        (tm_id.clone(), tp_timur_id.clone(), "Tegal Mampang -> Tegal Parang Arah Timur"),
        (tp_timur_id, tm_id.clone(), "Tegal Parang Arah Timur -> Tegal Mampang"),
        (tm_id.clone(), tp_barat_id.clone(), "Tegal Mampang -> Tegal Parang Arah Barat"),
        (tp_barat_id, tm_id, "Tegal Parang Arah Barat -> Tegal Mampang"),
        (find_id("Sudirman", "krl"), find_id("Dukuh Atas", "tj"), "KRL Sudirman -> TJ Dukuh Atas"),
        (find_id("Cililitan", "tj"), find_id("PGC", "tj"), "TJ Cililitan -> TJ PGC"),
        (find_id("Blok M BCA", "mrt"), find_id("Blok M", "tj"), "MRT Blok M BCA -> TJ Blok M"),
        (find_id("Pulomas", "lrt_jakarta"), find_id("Pulo Mas", "tj"), "LRTJ Pulomas -> TJ Pulo Mas"),
        (find_id("Lebak Bulus Bank Syariah Indonesia", "mrt"), find_id("Lebak Bulus", "tj"), "MRT Lebak Bulus -> TJ Lebak Bulus"),
    ] {
        let key = format!("{u}|{v}");
        assert!(
            !index.transfer_shapes.contains_key(&key),
            "Non-integrated transfer must NOT be labeled as curated JPO/skybridge: {label} ({key})"
        );
    }

    for (u, v, label, _, _) in &pairs[0..4] {
        let edge = index
            .adj
            .get(u)
            .and_then(|es| es.iter().find(|e| e.kind == "transfer" && &e.v == v))
            .unwrap_or_else(|| panic!("Missing transfer edge for {label}"));
        assert!(
            edge.min <= 8.0,
            "Transfer edge walk_min for {label} should be <= 8.0m (got {}m)",
            edge.min
        );
    }

    let jobs: Vec<StreetJobInput> = pairs
        .iter()
        .enumerate()
        .map(|(idx, (u, v, _, _, _))| {
            let su = index.get_stop(u).unwrap();
            let sv = index.get_stop(v).unwrap();
            StreetJobInput {
                slot: format!("transfer-{idx}"),
                from: LatLon { lat: su.lat, lon: su.lon },
                to: LatLon { lat: sv.lat, lon: sv.lon },
                profile: "transfer".into(),
                transfer_key: Some(format!("{u}|{v}")),
            }
        })
        .collect();

    let state = Arc::new(AppState {
        index,
        street: StreetCacheService::new(),
        geocode: GeocodeService::new(),
        ai: AiService::new_offline(),
        reports: ReportService::new(),
    });
    let app = build_app(state);
    let resp = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/street/batch")
                .header("content-type", "application/json")
                .body(Body::from(serde_json::json!({ "jobs": jobs }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
    let val: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    for (idx, (_, _, label, expected_type, expected_tap_out)) in pairs.iter().enumerate() {
        assert_eq!(
            val["results"][idx]["source"], "curated_skybridge",
            "Expected curated_skybridge for {label}"
        );
        assert_eq!(
            val["results"][idx]["connector_type"], *expected_type,
            "Expected connector_type={expected_type} for {label}"
        );
        assert_eq!(
            val["results"][idx]["tap_out_required"], *expected_tap_out,
            "Expected tap_out_required={expected_tap_out} for {label}"
        );
    }
}

#[test]
fn test_koridor_12_short_turn_and_rare_full_variant() {
    let index = load_index();
    let l12 = index.get_line("TJ_12").expect("TJ_12 must exist");
    let l12f = index.get_line("TJ_12_FULL").expect("TJ_12_FULL must exist");
    assert!(
        l12.name.contains("Sunter Boulevard Barat") && l12.name.contains("Penjaringan"),
        "TJ_12 name must reflect Sunter Boulevard Barat - Penjaringan, got: {}",
        l12.name
    );
    assert!(
        l12f.name.contains("Tanjung Priok") && l12f.name.contains("Pluit"),
        "TJ_12_FULL name must reflect Tanjung Priok - Pluit, got: {}",
        l12f.name
    );
    assert!(
        l12f.schedule_note
            .as_deref()
            .is_some_and(|n| n.contains("60 mnt")),
        "TJ_12_FULL must have 60 mnt schedule_note"
    );

    let hw_peak = index
        .headway_map
        .get("TJ_12_FULL|peak")
        .expect("TJ_12_FULL|peak headway");
    assert_eq!(hw_peak.headway_min_low, 55.0);
    assert_eq!(hw_peak.headway_min_high, 65.0);

    for k in ["TJ_12|0", "TJ_12|1", "TJ_12_FULL|0", "TJ_12_FULL|1"] {
        assert!(
            index.shapes_map.contains_key(k),
            "Missing shape key {k} in shapes.json"
        );
    }

    let sunter_karya = index
        .stops
        .iter()
        .find(|s| s.mode == "tj" && s.name == "Sunter Karya")
        .map(|s| s.id.clone())
        .expect("Sunter Karya stop");
    let kota = index
        .stops
        .iter()
        .find(|s| s.mode == "tj" && s.name == "Kota")
        .map(|s| s.id.clone())
        .expect("Kota TJ stop");

    let opts = SearchOptions {
        transfer_penalty: 5.0,
        depart_hhmm: Some("10:00"),
        day_type: "weekday",
        ..Default::default()
    };
    let paths = compute_shortest_paths_from(&index, &kota, "offpeak", &opts);
    let tr = paths.get(&sunter_karya).expect("Route Kota -> Sunter Karya");
    let leg12 = tr
        .legs
        .iter()
        .find(|l| l.kind == "ride" && l.line_id.as_deref() == Some("TJ_12"))
        .expect("Must ride TJ_12 between Kota and Sunter Karya");
    assert!(leg12.wait_high < 15.0, "TJ_12 wait must stay frequent");
    assert!(
        leg12.alt_lines.iter().all(|a| a.line_id != "TJ_12_FULL"),
        "TJ_12_FULL must not clutter TJ_12 core alt_lines"
    );

    // Tanjung Priok -> Kota should remain routable cleanly and any TJ_12_FULL leg carries ~30m wait + warning note
    let priok = index
        .stops
        .iter()
        .find(|s| s.mode == "tj" && s.name == "Tanjung Priok")
        .unwrap();
    let kota_s = index.get_stop(&kota).unwrap();
    let out = compute_point_to_point_alternatives(
        &index,
        &GeoPointInput {
            label: Some("Tanjung Priok".into()),
            lat: priok.lat,
            lon: priok.lon,
            stop_id: Some(priok.id.clone()),
        },
        &GeoPointInput {
            label: Some("Kota".into()),
            lat: kota_s.lat,
            lon: kota_s.lon,
            stop_id: Some(kota.clone()),
        },
        "offpeak",
        "10:00",
        "weekday",
        true,
        false,
        None,
        None,
        3,
    );
    assert!(!out.routes.is_empty(), "Tanjung Priok -> Kota must find routes");
    for r in &out.routes {
        for leg in &r.transit_route.legs {
            if leg.line_id.as_deref() == Some("TJ_12_FULL") {
                assert!(leg.wait_low >= 25.0);
                assert!(leg.schedule_note.is_some());
            }
        }
    }
}

#[test]
fn test_cipedak_to_stasiun_up_no_ui_ojol_detour() {
    let idx = load_index();
    let out = compute_point_to_point_alternatives(
        &idx,
        &GeoPointInput {
            label: Some("Cipedak".into()),
            lat: -6.3525,
            lon: 106.8090,
            stop_id: None,
        },
        &GeoPointInput {
            label: Some("Stasiun Universitas Pancasila".into()),
            lat: -6.3393,
            lon: 106.8323,
            stop_id: None,
        },
        "offpeak",
        "10:00",
        "weekday",
        true,
        false,
        None,
        None,
        3,
    );

    assert!(
        !out.routes.is_empty(),
        "Cipedak -> Stasiun UP must return route options"
    );

    for r in &out.routes {
        if let Some(fm) = &r.first_mile {
            assert!(
                !(fm.mode == "ojol" && fm.stop.name.contains("Universitas Indonesia")),
                "Must not detour via ojol to Stasiun UI: {:?}",
                r.signature
            );
        }
        assert!(
            !r.transit_route.lines_used.iter().any(|l| l == "KRL_B"),
            "Must not suggest KRL_B back-track from UI to UP: {:?}",
            r.transit_route.lines_used
        );
    }

    let has_walkable_transit = out.routes.iter().any(|r| {
        !r.direct_ojol_only
            && r.transit_route
                .lines_used
                .iter()
                .any(|l| l == "TJ_JAK.64" || l == "TJ_9H")
    });
    assert!(
        has_walkable_transit,
        "Expected walkable transit (JAK.64 / 9H) to remain available"
    );

    assert!(
        out.routes.iter().any(|r| r.direct_ojol_only && r.tags.iter().any(|t| t == "Ojol Langsung")),
        "Expected direct_ojol_only option (Ojol Langsung) to be included"
    );
}

#[test]
fn test_benda_baru_boards_smk_darussalam_not_pusdiklat_kemenag() {
    let idx = load_index();
    let origin = GeoPointInput {
        label: Some("Benda Baru".into()),
        lat: -6.3420,
        lon: 106.7160,
        stop_id: None,
    };
    let dest = GeoPointInput {
        label: Some("Lebak Bulus".into()),
        lat: -6.2894,
        lon: 106.7749,
        stop_id: None,
    };

    let mut road_dist = HashMap::new();
    road_dist.insert("tj_non_brt_B08052P".to_string(), 5953u32); // Pool BMP Ciputat
    road_dist.insert("tj_non_brt_B02945P".to_string(), 6997u32); // Pool PPD Ciputat
    road_dist.insert("tj_non_brt_B08053P".to_string(), 7040u32); // TIP TOP Ciputat
    road_dist.insert("tj_non_brt_B02919P".to_string(), 5818u32); // Pom Bensin Ciputat
    road_dist.insert("tj_non_brt_B05291P".to_string(), 5782u32); // SMK Darussalam
    road_dist.insert("tj_non_brt_B02600P".to_string(), 10993u32); // Ps. Ciputat
    road_dist.insert("tj_non_brt_B00098P".to_string(), 6287u32); // Baileys Lagoon City
    road_dist.insert("tj_non_brt_B03032P".to_string(), 7280u32); // Pusdiklat Kemenag 1
    road_dist.insert("tj_non_brt_B02903P".to_string(), 7660u32); // Polsek Ciputat 1

    for road_map in [Some(&road_dist), None] {
        let out = compute_point_to_point_alternatives(
            &idx,
            &origin,
            &dest,
            "offpeak",
            "10:00",
            "weekday",
            true,
            false,
            road_map,
            None,
            3,
        );
        assert!(!out.routes.is_empty(), "Benda Baru -> Lebak Bulus must find routes");

        let tj_routes: Vec<_> = out
            .routes
            .iter()
            .filter(|r| {
                r.transit_route
                    .lines_used
                    .iter()
                    .any(|l| l == "TJ_S21" || l == "TJ_S22")
            })
            .collect();
        assert!(
            !tj_routes.is_empty(),
            "Expected TJ S21/S22 route option for Benda Baru -> Lebak Bulus"
        );
        for r in tj_routes {
            let fm_name = r
                .first_mile
                .as_ref()
                .map(|m| m.stop.name.to_lowercase())
                .unwrap_or_default();
            assert!(
                !fm_name.contains("pusdiklat") && !fm_name.contains("baileys"),
                "Must not overshoot past SMK Darussalam to Pusdiklat Kemenag/Baileys, got: {fm_name}"
            );
            assert!(
                fm_name.contains("darussalam"),
                "Expected SMK Darussalam as first boarding stop on S21/S22, got: {fm_name}"
            );
        }
    }
}

#[test]
fn test_routes_prioritize_cheapest_first() {
    let idx = load_index();
    let out = compute_point_to_point_alternatives(
        &idx,
        &GeoPointInput {
            label: Some("Benda Baru".into()),
            lat: -6.3420,
            lon: 106.7160,
            stop_id: None,
        },
        &GeoPointInput {
            label: Some("Blok M".into()),
            lat: -6.2442,
            lon: 106.8012,
            stop_id: None,
        },
        "offpeak",
        "10:00",
        "weekday",
        true,
        false,
        None,
        None,
        3,
    );
    assert!(out.routes.len() >= 2, "Expected >= 2 routes");
    assert!(
        out.routes[0].tags.iter().any(|t| t == "Termurah"),
        "Expected routes[0] to carry 'Termurah' tag, got: {:?}",
        out.routes[0].tags
    );
    let summary: Vec<_> = out
        .routes
        .iter()
        .map(|r| (&r.signature, r.fare.total_low, r.fare.total_high, r.total_mid, &r.tags))
        .collect();
    for r in out.routes.iter().skip(1) {
        assert!(
            out.routes[0].fare.total_low <= r.fare.total_low,
            "routes[0] must be cheapest overall: {summary:?}"
        );
    }
    // Check that non-dominated (Pareto-optimal) routes are sorted cheapest-first ahead of dominated routes
    let is_dom = |i: usize| {
        out.routes.iter().enumerate().any(|(j, b)| {
            let a = &out.routes[i];
            i != j
                && b.fare.total_low <= a.fare.total_low
                && b.fare.total_high <= a.fare.total_high
                && b.total_mid <= a.total_mid
                && (b.fare.total_low < a.fare.total_low
                    || b.fare.total_high < a.fare.total_high
                    || b.total_mid < a.total_mid
                    || b.transit_route.transfers < a.transit_route.transfers)
        })
    };
    let dom_flags: Vec<bool> = (0..out.routes.len()).map(is_dom).collect();
    for w in 0..out.routes.len().saturating_sub(1) {
        assert!(
            !dom_flags[w] || dom_flags[w + 1],
            "Non-dominated routes must precede dominated routes: {dom_flags:?} {summary:?}"
        );
        if dom_flags[w] == dom_flags[w + 1] {
            assert!(
                out.routes[w].fare.total_low <= out.routes[w + 1].fare.total_low,
                "Same-tier routes must be sorted cheapest-first: {summary:?}"
            );
        }
    }
}

#[test]
fn test_routes_prioritize_cheapest_and_fastest_before_slower_alternatives() {
    let idx = load_index();

    // 1. Dukuh Atas -> Blok M: Termurah (TJ_1) first, Tercepat (MRT_NS) second before slower TJ_1P
    let da_bm = compute_point_to_point_alternatives(
        &idx,
        &GeoPointInput {
            label: Some("Dukuh Atas".into()),
            lat: -6.2008,
            lon: 106.8228,
            stop_id: None,
        },
        &GeoPointInput {
            label: Some("Blok M".into()),
            lat: -6.2442,
            lon: 106.8012,
            stop_id: None,
        },
        "offpeak",
        "10:00",
        "weekday",
        false,
        false,
        None,
        None,
        3,
    );
    assert!(da_bm.routes.len() >= 2, "Expected >= 2 routes for Dukuh Atas -> Blok M");
    assert!(
        da_bm.routes[0].tags.iter().any(|t| t == "Termurah"),
        "Expected routes[0] to carry 'Termurah', got {:?}",
        da_bm.routes[0].tags
    );
    assert!(
        da_bm.routes[1].total_mid < da_bm.routes[0].total_mid,
        "Expected routes[1] ({}) to be strictly faster than routes[0] ({})",
        da_bm.routes[1].total_mid,
        da_bm.routes[0].total_mid
    );
    assert!(
        da_bm.routes[1].tags.iter().any(|t| t == "Tercepat"),
        "Expected routes[1] to carry 'Tercepat', got {:?}",
        da_bm.routes[1].tags
    );

    // 2. Bekasi -> SCBD: Termurah first, strictly faster Pareto option second before slower same-fare duplicate
    let bekasi_scbd = compute_point_to_point_alternatives(
        &idx,
        &GeoPointInput {
            label: Some("Bekasi".into()),
            lat: -6.2360,
            lon: 106.9990,
            stop_id: None,
        },
        &GeoPointInput {
            label: Some("SCBD".into()),
            lat: -6.2255,
            lon: 106.8087,
            stop_id: None,
        },
        "offpeak",
        "10:00",
        "weekday",
        false,
        false,
        None,
        None,
        3,
    );
    assert!(bekasi_scbd.routes.len() >= 2, "Expected >= 2 routes for Bekasi -> SCBD");
    assert!(
        bekasi_scbd.routes[0].tags.iter().any(|t| t == "Termurah"),
        "Expected routes[0] to carry 'Termurah', got {:?}",
        bekasi_scbd.routes[0].tags
    );
    let bekasi_has_faster_alt = bekasi_scbd
        .routes
        .iter()
        .skip(1)
        .any(|r| r.total_mid < bekasi_scbd.routes[0].total_mid);
    if bekasi_has_faster_alt {
        assert!(
            bekasi_scbd.routes[1].total_mid < bekasi_scbd.routes[0].total_mid,
            "Expected routes[1] ({}) to be strictly faster than routes[0] ({})",
            bekasi_scbd.routes[1].total_mid,
            bekasi_scbd.routes[0].total_mid
        );
    } else {
        assert!(
            bekasi_scbd.routes[0].tags.iter().any(|t| t == "Tercepat"),
            "Expected routes[0] to carry 'Tercepat' when no faster alternative exists, got {:?}",
            bekasi_scbd.routes[0].tags
        );
    }

    // 3. Ciputat -> Kuningan: tie-break Tercepat to cheapest when total_mid ties
    let ciputat_kun = compute_point_to_point_alternatives(
        &idx,
        &GeoPointInput {
            label: Some("Ciputat".into()),
            lat: -6.3118,
            lon: 106.7475,
            stop_id: None,
        },
        &GeoPointInput {
            label: Some("Kuningan".into()),
            lat: -6.2248,
            lon: 106.8331,
            stop_id: None,
        },
        "offpeak",
        "10:00",
        "weekday",
        false,
        false,
        None,
        None,
        3,
    );
    assert!(!ciputat_kun.routes.is_empty(), "Expected routes for Ciputat -> Kuningan");
    assert!(
        ciputat_kun.routes[0].tags.iter().any(|t| t == "Termurah"),
        "Expected routes[0] to carry 'Termurah', got {:?}",
        ciputat_kun.routes[0].tags
    );
    for r in ciputat_kun.routes.iter().skip(1) {
        if r.total_mid == ciputat_kun.routes[0].total_mid
            && r.fare.total_low > ciputat_kun.routes[0].fare.total_low
        {
            assert!(
                !r.tags.iter().any(|t| t == "Tercepat"),
                "More expensive route ({}) with same total_mid ({}) must not steal 'Tercepat' from cheapest route ({})",
                r.signature,
                r.total_mid,
                ciputat_kun.routes[0].signature
            );
        }
    }
}

#[test]
fn test_mrt_setiabudi_to_palmerah_uses_mrt_not_long_walk() {
    let idx = load_index();
    let out = compute_point_to_point_alternatives(
        &idx,
        &GeoPointInput {
            label: Some("Stasiun MRT Setiabudi".into()),
            lat: -6.2088,
            lon: 106.8216,
            stop_id: None,
        },
        &GeoPointInput {
            label: Some("Stasiun Palmerah".into()),
            lat: -6.2073,
            lon: 106.7975,
            stop_id: None,
        },
        "offpeak",
        "10:00",
        "weekday",
        true,
        false,
        None,
        None,
        3,
    );
    assert!(!out.routes.is_empty(), "MRT Setiabudi -> Palmerah must return routes");
    for r in &out.routes {
        if let Some(fm) = &r.first_mile {
            assert!(
                !(fm.mode == "walk" && fm.walk_m > 750),
                "Must never tell user to walk > 750m to access transit: walk {}m to {}",
                fm.walk_m,
                fm.stop.name
            );
        }
    }
    let has_mrt_rail = out.routes.iter().any(|r| {
        r.transit_route.lines_used.iter().any(|l| l == "MRT_NS")
            && r.transit_route.lines_used.iter().any(|l| l == "KRL_R")
    });
    assert!(
        has_mrt_rail,
        "Expected MRT_NS + KRL_R rail option from MRT Setiabudi -> Stasiun Palmerah, got: {:?}",
        out.routes.iter().map(|r| &r.signature).collect::<Vec<_>>()
    );
}

#[tokio::test]
async fn test_service_coverage_boundaries_krl_ends_vs_karawang() {
    let index = load_index();

    // Ujung-ujung KRL & wilayah Jabodetabek harus masuk jangkauan
    for (name, lat, lon) in [
        ("Rangkasbitung", -6.3530, 106.2500),
        ("Tangerang", -6.1783, 106.6319),
        ("Bogor", -6.5976, 106.7996),
        ("Nambo", -6.4470, 106.9120),
        ("Cikarang Jababeka", -6.2850, 107.1500),
        ("Cikarang Pusat", -6.3650, 107.1750),
    ] {
        assert!(
            is_within_service_coverage(&index, lat, lon),
            "{name} ({lat}, {lon}) should be within service coverage"
        );
    }

    // Di luar jangkauan (Karawang, Serang, Puncak, Cikampek) harus ditolak
    for (name, lat, lon) in [
        ("Karawang Barat", -6.3050, 107.2950),
        ("Karawang Kota", -6.3227, 107.3376),
        ("Puncak Cisarua", -6.6750, 106.9250),
        ("Serang", -6.1200, 106.1500),
        ("Cikampek", -6.4180, 107.4560),
    ] {
        assert!(
            !is_within_service_coverage(&index, lat, lon),
            "{name} ({lat}, {lon}) must be rejected outside service coverage"
        );
    }

    let state = Arc::new(AppState {
        index,
        street: StreetCacheService::new(),
        geocode: GeocodeService::new(),
        ai: AiService::new_offline(),
        reports: ReportService::new(),
    });
    let app = build_app(state);

    let route_req_body = serde_json::json!({
        "origin": { "label": "Karawang", "lat": -6.3227, "lon": 107.3376 },
        "dest": { "label": "Monas", "lat": -6.1754, "lon": 106.8272 },
        "depart_time": "10:00",
        "day_type": "weekday"
    });
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/route")
                .header("content-type", "application/json")
                .body(Body::from(route_req_body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let body_bytes = axum::body::to_bytes(resp.into_body(), 1024 * 64).await.unwrap();
    let body_json: serde_json::Value = serde_json::from_slice(&body_bytes).unwrap();
    let err_msg = body_json["error"].as_str().unwrap_or("");
    assert!(
        err_msg.contains("luar jangkauan layanan GoTransum"),
        "Expected Indonesian boundary error, got: {err_msg}"
    );

    let rev_resp = app
        .oneshot(
            Request::builder()
                .uri("/api/reverse?lat=-6.3227&lon=107.3376")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(rev_resp.status(), StatusCode::BAD_REQUEST);
}

#[test]
fn test_ciputat_stops_at_nearby_halte_not_long_ojol_to_mrt_lebak_bulus() {
    let idx = load_index();

    // Case 1: Ciputat/Cipayung (-6.3220, 106.7470) -> Selong/Blok M (-6.2380, 106.8030)
    // Must pick nearby Ciputat bus/JakLingko stop, NOT a long ojol jump all the way to MRT Lebak Bulus.
    let out_ciputat = compute_point_to_point_alternatives(
        &idx,
        &GeoPointInput {
            label: Some("Cipayung Ciputat".into()),
            lat: -6.3220,
            lon: 106.7470,
            stop_id: None,
        },
        &GeoPointInput {
            label: Some("Selong".into()),
            lat: -6.2380,
            lon: 106.8030,
            stop_id: None,
        },
        "offpeak",
        "10:00",
        "weekday",
        true,
        false,
        None,
        None,
        3,
    );
    assert!(
        !out_ciputat.routes.is_empty(),
        "Cipayung Ciputat -> Selong must return route options"
    );
    for r in &out_ciputat.routes {
        if let Some(fm) = &r.first_mile {
            assert!(
                !(fm.mode == "ojol" && fm.stop.name.to_lowercase().contains("lebak bulus")),
                "Must not bypass nearby Ciputat halte with long ojol to Lebak Bulus: {} ({}m)",
                fm.stop.name,
                fm.walk_m
            );
            if fm.mode == "ojol" {
                assert!(
                    fm.walk_m <= 2_800,
                    "Expected short ojol <= 2800m from Ciputat, got {}m to {}",
                    fm.walk_m,
                    fm.stop.name
                );
            }
        }
    }

    // Case 2: Remote location without nearby walkable stop (Sawangan -> Blok M) keeps ojol access working.
    let out_sawangan = compute_point_to_point_alternatives(
        &idx,
        &GeoPointInput {
            label: Some("Sawangan".into()),
            lat: -6.3950,
            lon: 106.7620,
            stop_id: None,
        },
        &GeoPointInput {
            label: Some("Blok M".into()),
            lat: -6.2442,
            lon: 106.8012,
            stop_id: None,
        },
        "offpeak",
        "10:00",
        "weekday",
        true,
        false,
        None,
        None,
        3,
    );
    assert!(
        !out_sawangan.routes.is_empty(),
        "Sawangan -> Blok M must still find routes using ojol access"
    );
    assert!(
        out_sawangan
            .routes
            .iter()
            .any(|r| r.first_mile.as_ref().is_some_and(|fm| fm.mode == "ojol")),
        "Remote location without nearby walkable stops should still allow ojol access"
    );
}

#[tokio::test]
async fn test_deep_places_fts_index_search() {
    let idx = load_index();
    let data_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("data")
        .join("build");
    let svc = GeocodeService::new_with_data_dir(&data_dir);
    assert!(
        svc.places_count() > 20_000,
        "Expected deep SQLite FTS5 index with > 20,000 places, got {}",
        svc.places_count()
    );

    for q in ["jalan", "pamulang", "bintaro"] {
        let (res, _) = svc.search_places(q, &idx, true).await;
        assert!(
            !res.is_empty(),
            "Local FTS5 search for '{q}' must return deep results"
        );
        assert!(
            res.iter().any(|r| r.source != "stop"),
            "Local FTS5 search for '{q}' must include non-stop places/streets, got: {:?}",
            res.iter().map(|r| &r.source).collect::<Vec<_>>()
        );
        for item in &res {
            assert!(
                is_within_service_coverage(&idx, item.lat, item.lon),
                "Result '{}' ({}, {}) must stay within service coverage",
                item.label,
                item.lat,
                item.lon
            );
        }
    }
}

#[test]
fn test_infer_period_for_day_rules() {
    use routing_rs::router::infer_period_for_day;

    // Weekday peak hours: 06:00-09:30 and 16:30-20:00
    assert_eq!(infer_period_for_day("07:30", "weekday"), "peak");
    assert_eq!(infer_period_for_day("17:30", "weekday"), "peak");

    // Weekday daytime offpeak
    assert_eq!(infer_period_for_day("11:00", "weekday"), "offpeak");
    assert_eq!(infer_period_for_day("20:15", "weekday"), "offpeak");

    // Weekend daytime stays offpeak even during weekday rush hours
    assert_eq!(infer_period_for_day("08:00", "saturday"), "offpeak");
    assert_eq!(infer_period_for_day("18:00", "sunday"), "offpeak");

    // Night window: 21:30-04:59 every day
    assert_eq!(infer_period_for_day("21:58", "weekday"), "night");
    assert_eq!(infer_period_for_day("04:30", "sunday"), "night");
}

#[test]
fn test_cawang_sentral_to_depok_baru_includes_d11() {
    let idx = load_index();
    let out = compute_point_to_point_alternatives(
        &idx,
        &GeoPointInput {
            label: Some("Cawang Sentral".into()),
            lat: -6.250309,
            lon: 106.8736,
            stop_id: Some("tj_brt_H00030P".into()),
        },
        &GeoPointInput {
            label: Some("Term. Depok Baru".into()),
            lat: -6.391068,
            lon: 106.82251,
            stop_id: Some("tj_non_brt_B05703P".into()),
        },
        "offpeak",
        "10:00",
        "weekday",
        true,
        false,
        None,
        None,
        3,
    );

    assert!(
        !out.routes.is_empty(),
        "Cawang Sentral -> Term. Depok Baru must return routes"
    );
    let d11 = out
        .routes
        .iter()
        .find(|r| r.transit_route.lines_used.iter().any(|l| l == "TJ_D11"))
        .expect("Expected direct TJ_D11 option for Cawang Sentral -> Term. Depok Baru");
    assert_eq!(d11.fare.total_low, 10_000);
    assert_eq!(d11.transit_route.transfers, 0);
    assert!(
        d11.total_high <= 95.0,
        "Expected realistic highway speed total_high <= 95m for D11, got {}",
        d11.total_high
    );
}

#[test]
fn test_krl_cikarang_loop_wrap_geometry_no_straight_chord() {
    let idx = load_index();
    let station_names = [
        "Kramat",
        "Pondok Jati",
        "Jatinegara",
        "Matraman",
        "Manggarai",
        "Sudirman",
        "BNI City",
        "Tanah Abang",
    ];
    let stop_coords: Vec<[f64; 2]> = station_names
        .iter()
        .map(|name| {
            let s = idx
                .stops
                .iter()
                .find(|s| s.mode == "krl" && s.name.eq_ignore_ascii_case(name))
                .unwrap_or_else(|| panic!("Missing KRL station {name}"));
            [s.lat, s.lon]
        })
        .collect();

    let sliced = routing_rs::shapes::slice_shape_coords("KRL_C", Some(1), &stop_coords, &idx.shapes_map);
    assert!(
        sliced.len() > stop_coords.len(),
        "Expected detailed track geometry for KRL_C loop slice, got {} points",
        sliced.len()
    );

    let approx_m = |a: [f64; 2], b: [f64; 2]| -> f64 {
        let cos_lat = (((a[0] + b[0]) / 2.0) * std::f64::consts::PI / 180.0).cos();
        let dlat = (b[0] - a[0]) * 111_320.0;
        let dlon = (b[1] - a[1]) * 111_320.0 * cos_lat;
        dlat.hypot(dlon)
    };

    for w in sliced.windows(2) {
        let jump = approx_m(w[0], w[1]);
        assert!(
            jump <= 2000.0,
            "Unexpected straight chord jump of {jump:.1}m between {:?} and {:?}",
            w[0],
            w[1]
        );
    }
}

#[test]
fn test_krl_kramat_to_tanah_abang_goes_via_kampung_bandan_not_jatinegara_teleport() {
    let idx = load_index();
    let kramat = idx
        .stops
        .iter()
        .find(|s| s.mode == "krl" && s.name.eq_ignore_ascii_case("Kramat"))
        .expect("Missing KRL Kramat");
    let thb = idx
        .stops
        .iter()
        .find(|s| s.mode == "krl" && s.name.eq_ignore_ascii_case("Tanah Abang"))
        .expect("Missing KRL Tanah Abang");

    let out = compute_point_to_point_alternatives(
        &idx,
        &GeoPointInput {
            label: Some("Kramat".into()),
            lat: kramat.lat,
            lon: kramat.lon,
            stop_id: Some(kramat.id.clone()),
        },
        &GeoPointInput {
            label: Some("Tanah Abang".into()),
            lat: thb.lat,
            lon: thb.lon,
            stop_id: Some(thb.id.clone()),
        },
        "offpeak",
        "10:00",
        "weekday",
        true,
        false,
        None,
        None,
        3,
    );

    let direct_krl = out
        .routes
        .iter()
        .find(|r| {
            r.transit_route.transfers == 0
                && r.transit_route.lines_used == vec!["KRL_C".to_string()]
        })
        .expect("Expected direct KRL_C route from Kramat to Tanah Abang via Kampung Bandan");

    let leg = direct_krl
        .transit_route
        .legs
        .iter()
        .find(|l| l.kind == "ride")
        .expect("Expected ride leg");
    assert_eq!(
        leg.dir,
        Some(0),
        "Direct Kramat -> Tanah Abang must use KRL_C dir 0 (north loop via Kampung Bandan), not dir 1 teleport"
    );
    assert_eq!(
        leg.stops_count, 8,
        "Expected 8 segments (Kramat -> Gang Sentiong -> Pasar Senen -> Kemayoran -> Rajawali -> Kampung Bandan -> Angke -> Duri -> Tanah Abang)"
    );
    assert!(
        leg.coords.iter().any(|c| c[0] > -6.15),
        "Expected KRL_C dir 0 stops to pass north through Kampung Bandan (lat > -6.15)"
    );
}

#[test]
fn test_osm_verified_place_outranks_and_suppresses_misplaced_overture_pin() {
    use routing_rs::geocode::merge_place_results;
    use routing_rs::models::PlaceSuggestion;

    let remote_verified = vec![PlaceSuggestion {
        label: "Ramayana Ciputat, Nomor 1".into(),
        sublabel: "Jalan Dewi Sartika, Tangerang Selatan (Alamat OSM)".into(),
        lat: -6.3148492,
        lon: 106.7471005,
        source: "osm_address".into(),
        stop_id: None,
    }];
    let local_noisy = vec![PlaceSuggestion {
        label: "Ramayana Ciputat".into(),
        sublabel: "Kafe / Resto · Jalan Dewi Sartika, Tangerang Selatan".into(),
        lat: -6.293744,
        lon: 106.722115,
        source: "overture_place".into(),
        stop_id: None,
    }];

    let merged = merge_place_results(remote_verified, local_noisy, 12);
    assert_eq!(merged.len(), 1, "Misplaced duplicate Overture pin should be suppressed");
    assert_eq!(merged[0].source, "osm_address");
    assert!((merged[0].lat - (-6.3148492)).abs() < 1e-5);

    // Identical (label, sublabel) pairs must also be deduplicated even when coordinates differ
    let dup_label_a = PlaceSuggestion {
        label: "Contoh Mall".into(),
        sublabel: "Area Contoh, Jakarta Selatan".into(),
        lat: -6.3061,
        lon: 106.8403,
        source: "osm_building".into(),
        stop_id: None,
    };
    let dup_label_b = PlaceSuggestion {
        label: "Contoh Mall".into(),
        sublabel: "Area Contoh, Jakarta Selatan".into(),
        lat: -6.2476,
        lon: 106.9158,
        source: "overture_address".into(),
        stop_id: None,
    };
    let deduped = merge_place_results(vec![dup_label_a, dup_label_b], vec![], 12);
    assert_eq!(deduped.len(), 1, "Identical (label, sublabel) pairs must be deduplicated");

    // Unicode ligatures/diacritics such as ÆON Mall must match ASCII query "aeon tanjung barat"
    let aeon_osm = PlaceSuggestion {
        label: "ÆON Mall".into(),
        sublabel: "Jalan Lenteng Agung Raya, Tanjung Barat, Jagakarsa, Jakarta Selatan (Alamat OSM)".into(),
        lat: -6.3061495,
        lon: 106.8403831,
        source: "photon".into(),
        stop_id: None,
    };
    assert!(
        routing_rs::geocode::is_relevant_photon_result(&aeon_osm, "aeon tanjung barat"),
        "Photon OSM result 'ÆON Mall' must match ASCII query 'aeon tanjung barat'"
    );

    let idx = load_index();
    let data_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("data")
        .join("build");
    let svc = GeocodeService::new_with_data_dir(&data_dir);
    let hits = svc.search_places_db("ramayana ciputat", &idx, 12);
    assert!(
        !hits.iter().any(|h| h.lat > -6.305 && h.lon < 106.730),
        "Low-confidence misplaced Ramayana Ciputat in Jombang must not appear, got: {:?}",
        hits
    );

    let aeon_hits = svc.search_places_db("hyundai aeon tanjung", &idx, 12);
    assert!(
        !aeon_hits.iter().any(|h| h.sublabel.contains("Jakarta Timur")),
        "Misplaced Overture 'Hyundai AEON Tanjung Barat' in Jakarta Timur must not appear, got: {:?}",
        aeon_hits
    );
}

#[tokio::test]
async fn test_instant_stop_intent_search_skips_random_addresses() {
    use routing_rs::geocode::{is_stop_intent_query, SearchMode};

    assert!(is_stop_intent_query("halte blok m"));
    assert!(is_stop_intent_query("stasiun sudirman"));
    assert!(is_stop_intent_query("st sudirman"));
    assert!(is_stop_intent_query("mrt lebak bulus"));
    assert!(is_stop_intent_query("tj cawang"));
    assert!(!is_stop_intent_query("aeon tj barat"));
    assert!(!is_stop_intent_query("tj priok"));
    assert!(!is_stop_intent_query("rs st carolus"));
    assert!(!is_stop_intent_query("jalan sudirman"));

    let idx = load_index();
    let data_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("data")
        .join("build");
    let svc = GeocodeService::new_with_data_dir(&data_dir);

    let (halte_hits, _) = svc.search_places("halte blok m", &idx, false).await;
    assert!(!halte_hits.is_empty());
    assert!(
        halte_hits.iter().all(|h| h.source == "stop"),
        "Stop-intent query 'halte blok m' must return stops only, got: {:?}",
        halte_hits
    );
    assert!(halte_hits
        .iter()
        .any(|h| h.label.to_lowercase().contains("blok m")));

    let (st_hits, _) = svc.search_places("stasiun sudirman", &idx, false).await;
    assert!(!st_hits.is_empty());
    assert!(st_hits.iter().all(|h| h.source == "stop"));
    assert!(st_hits
        .iter()
        .any(|h| h.label.to_lowercase().contains("sudirman")));

    let (mrt_hits, _) = svc.search_places("mrt lebak bulus", &idx, false).await;
    assert!(!mrt_hits.is_empty());
    assert!(mrt_hits.iter().all(|h| h.source == "stop"));
    assert!(mrt_hits
        .iter()
        .any(|h| h.sublabel.contains("MRT") && h.label.to_lowercase().contains("lebak bulus")));

    let (bare_halte, _) = svc.search_places("halte", &idx, true).await;
    assert!(!bare_halte.is_empty());
    assert!(bare_halte.iter().all(|h| h.source == "stop"));

    let (lebak_stops, _) = svc
        .search_places_with_mode("lebak bulus", &idx, SearchMode::Stops)
        .await;
    assert!(!lebak_stops.is_empty());
    assert!(lebak_stops.iter().all(|h| h.source == "stop"));
    assert!(
        lebak_stops.iter().any(|h| h.sublabel.contains("MRT"))
            && lebak_stops.iter().any(|h| h.sublabel.contains("TJ BRT")),
        "SearchMode::Stops for 'lebak bulus' must keep both MRT and TJ BRT stops distinct, got: {:?}",
        lebak_stops
    );
}

#[tokio::test]
async fn geocode_rejects_overlong_query() {
    let idx = load_index();
    let state = Arc::new(AppState {
        index: idx,
        street: StreetCacheService::new(),
        geocode: GeocodeService::new(),
        ai: AiService::new_offline(),
        reports: ReportService::new(),
    });
    let app = build_app(state);
    let long_q = "a".repeat(125);
    let req = Request::builder()
        .method("GET")
        .uri(format!("/api/geocode?mode=local&q={long_q}"))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn network_serves_pregzipped_and_raw_geojson() {
    use flate2::read::GzDecoder;
    use std::io::Read;

    let idx = load_index();
    let state = Arc::new(AppState {
        index: idx,
        street: StreetCacheService::new(),
        geocode: GeocodeService::new(),
        ai: AiService::new_offline(),
        reports: ReportService::new(),
    });
    let app = build_app(state);

    let gz_req = Request::builder()
        .method("GET")
        .uri("/api/network?layer=rail")
        .header("accept-encoding", "gzip, deflate")
        .body(Body::empty())
        .unwrap();
    let gz_resp = app.clone().oneshot(gz_req).await.unwrap();
    assert_eq!(gz_resp.status(), StatusCode::OK);
    assert_eq!(
        gz_resp
            .headers()
            .get(axum::http::header::CONTENT_ENCODING)
            .and_then(|v| v.to_str().ok()),
        Some("gzip")
    );
    let gz_bytes = axum::body::to_bytes(gz_resp.into_body(), 16 * 1024 * 1024)
        .await
        .unwrap();
    let mut decoder = GzDecoder::new(&gz_bytes[..]);
    let mut decoded = String::new();
    decoder.read_to_string(&mut decoded).unwrap();
    let parsed_gz: serde_json::Value = serde_json::from_str(&decoded).unwrap();
    assert_eq!(parsed_gz["type"], "FeatureCollection");

    let raw_req = Request::builder()
        .method("GET")
        .uri("/api/network?layer=rail")
        .body(Body::empty())
        .unwrap();
    let raw_resp = app.oneshot(raw_req).await.unwrap();
    assert_eq!(raw_resp.status(), StatusCode::OK);
    assert!(raw_resp
        .headers()
        .get(axum::http::header::CONTENT_ENCODING)
        .is_none());
    let raw_bytes = axum::body::to_bytes(raw_resp.into_body(), 16 * 1024 * 1024)
        .await
        .unwrap();
    let parsed_raw: serde_json::Value = serde_json::from_slice(&raw_bytes).unwrap();
    assert_eq!(parsed_raw["type"], "FeatureCollection");
}

#[tokio::test]
async fn test_ai_plan_and_explain_endpoints_offline_fallback() {
    let idx = load_index();
    let state = Arc::new(AppState {
        index: idx,
        street: StreetCacheService::new(),
        geocode: GeocodeService::new(),
        ai: AiService::new_offline(),
        reports: ReportService::new(),
    });
    let app_disabled = build_app_with_ai_enabled(state.clone(), false);
    for uri in ["/api/ai/plan", "/api/ai/explain-route"] {
        let resp = app_disabled
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(uri)
                    .header("content-type", "application/json")
                    .body(Body::from(r#"{"prompt":"halo"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            resp.status(),
            StatusCode::NOT_FOUND,
            "AI endpoint {uri} must return 404 when disabled"
        );
    }

    let app = build_app_with_ai_enabled(state, true);

    // 1. Overlong prompt rejected with 400
    let long_prompt = "a".repeat(250);
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/ai/plan")
                .header("content-type", "application/json")
                .body(Body::from(serde_json::json!({ "prompt": long_prompt }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    // 2. Route intent: "Dari Blok M ke Monas jam 9 pagi"
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/ai/plan")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "prompt": "Dari Blok M ke Monas jam 9 pagi",
                        "depart_time": "10:00",
                        "day_type": "weekday"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
    let val: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(val["mode"], "route");
    assert!(val["routes"].as_array().is_some_and(|a| !a.is_empty()));
    assert!(val["summary"].as_str().is_some_and(|s| !s.is_empty()));

    // 3. Explore intent: "Dari Blok M cari kafe dekat MRT budget 20 ribu"
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/ai/plan")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "prompt": "Dari Blok M cari kafe dekat MRT budget 20 ribu",
                        "depart_time": "14:00",
                        "day_type": "weekday"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
    let val: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(val["mode"], "explore");
    assert!(val["recommendations"].as_array().is_some_and(|a| !a.is_empty()));

    // 3b. All-rounder QA intent: cards question
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/ai/plan")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "prompt": "Kartu apa yang bisa dipakai di KRL, MRT, dan TJ?",
                        "depart_time": "10:00",
                        "day_type": "weekday"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
    let val: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(val["mode"], "answer");
    assert!(val["suggested_links"]
        .as_array()
        .is_some_and(|arr| arr.iter().any(|l| l["href"] == "/kartu")));

    // 3c. Explore intent without explicit origin falls back to central Jakarta
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/ai/plan")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "prompt": "Cari kafe dekat MRT",
                        "depart_time": "14:00",
                        "day_type": "weekday"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
    let val: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(val["mode"], "explore");
    assert!(val["origin"].is_object());
    assert!(val["recommendations"].as_array().is_some_and(|a| !a.is_empty()));

    // 3d. Nearby brand search: "starbucks terdekat mrt setiabudi astra"
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/ai/plan")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "prompt": "starbucks terdekat mrt setiabudi astra",
                        "depart_time": "13:45",
                        "day_type": "weekday"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
    let val: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(val["mode"], "explore");
    assert!(
        val["origin"]["label"]
            .as_str()
            .unwrap_or("")
            .to_lowercase()
            .contains("setiabudi"),
        "Expected origin near Setiabudi Astra, got: {}",
        val["origin"]
    );
    let near = val["nearby_places"].as_array().cloned().unwrap_or_default();
    assert!(!near.is_empty(), "Expected nearby Starbucks hits near MRT Setiabudi Astra");
    assert!(
        near[0]["name"].as_str().unwrap_or("").to_lowercase().contains("starbucks"),
        "Expected first nearby hit to be Starbucks, got: {}",
        near[0]
    );
    assert!(
        near[0]["distance_m"].as_u64().unwrap_or(u64::MAX) <= 1_500,
        "Expected closest Starbucks within 1500m of MRT Setiabudi Astra, got: {}",
        near[0]
    );

    // 4. Explain route endpoint
    let resp = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/ai/explain-route")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "origin_label": "Dukuh Atas",
                        "dest_label": "Blok M",
                        "period": "peak",
                        "depart_time": "08:00",
                        "routes": [
                            { "signature": "TJ_1", "total_low": 40.0, "total_high": 43.0, "fare_low": 3500, "fare_high": 3500, "transfers": 0, "modes": ["tj"], "tags": ["Termurah"] },
                            { "signature": "MRT_NS", "total_low": 26.0, "total_high": 27.0, "fare_low": 7000, "fare_high": 7000, "transfers": 0, "modes": ["mrt"], "tags": ["Tercepat"] }
                        ]
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), 64 * 1024).await.unwrap();
    let val: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    let sum = val["summary"].as_str().unwrap_or("");
    assert!(sum.contains("Opsi 1") && sum.contains("Opsi 2"));
}

#[tokio::test]
async fn test_geocode_typo_fallback_and_community_report_consensus() {
    use axum::extract::ConnectInfo;
    use std::net::SocketAddr;

    let idx = load_index();
    let state = Arc::new(AppState {
        index: idx,
        street: StreetCacheService::new(),
        geocode: GeocodeService::new(),
        ai: AiService::new_offline(),
        reports: ReportService::new(),
    });
    let app = build_app(state);

    // 1. Typo query "stasiun mgri" triggers rewrite fallback to Manggarai
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/geocode?q=stasiun+mgri&mode=full")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(resp.into_body(), 256 * 1024).await.unwrap();
    let val: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    let results = val["results"].as_array().cloned().unwrap_or_default();
    assert!(
        results
            .iter()
            .any(|r| r["label"].as_str().unwrap_or("").to_lowercase().contains("manggarai")),
        "Expected Manggarai via typo fallback for 'stasiun mgri', got: {results:?}"
    );

    // 2. Spam report rejected with 422
    let spam_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/reports")
                .header("content-type", "application/json")
                .extension(ConnectInfo("10.1.0.99:1234".parse::<SocketAddr>().unwrap()))
                .body(Body::from(
                    serde_json::json!({ "text": "slot gacor promo murah https://spam.example" })
                        .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(spam_resp.status(), StatusCode::UNPROCESSABLE_ENTITY);

    // 3. Consensus requires 3 unique reporters
    for ip in ["10.1.0.1:1234", "10.1.0.2:1234", "10.1.0.3:1234"] {
        let rep_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/reports")
                    .header("content-type", "application/json")
                    .extension(ConnectInfo(ip.parse::<SocketAddr>().unwrap()))
                    .body(Body::from(
                        serde_json::json!({
                            "text": "Koridor 1 arah Kota macet di sekitar Harmoni",
                            "line_id_hint": "TJ_1"
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(rep_resp.status(), StatusCode::OK);
    }

    let active_resp = app
        .oneshot(
            Request::builder()
                .uri("/api/reports/active")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(active_resp.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(active_resp.into_body(), 64 * 1024).await.unwrap();
    let val: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    let alerts = val["alerts"].as_array().cloned().unwrap_or_default();
    assert!(
        alerts
            .iter()
            .any(|a| a["line_id"] == "TJ_1" && a["report_count"] == 3),
        "Expected active consensus alert for TJ_1 with 3 reports, got: {alerts:?}"
    );
}

#[test]
fn test_rempoa_jalan_flamboyan_to_jalan_praja_includes_tj_1q() {
    let idx = load_index();
    for (dest_label, dlat, dlon) in [
        ("Kantor Camat Kebayoran Lama", -6.2494979, 106.7785206),
        ("Jalan Praja, Kebayoran Lama Selatan", -6.2470, 106.7795),
    ] {
        let out = compute_point_to_point_alternatives(
            &idx,
            &GeoPointInput {
                label: Some("Jalan Flamboyan Cantik".into()),
                lat: -6.284726,
                lon: 106.7580792,
                stop_id: None,
            },
            &GeoPointInput {
                label: Some(dest_label.into()),
                lat: dlat,
                lon: dlon,
                stop_id: None,
            },
            "offpeak",
            "11:53",
            "weekday",
            false,
            false,
            None,
            None,
            3,
        );
        let has_direct_1q = out.routes.iter().any(|r| {
            !r.direct_ojol_only
                && r.transit_route.transfers == 0
                && r.transit_route.lines_used.iter().any(|l| l == "TJ_1Q")
        });
        assert!(
            has_direct_1q,
            "Expected direct TJ_1Q option for Jalan Flamboyan Cantik -> {dest_label}, got: {:?}",
            out.routes
                .iter()
                .map(|r| (
                    &r.signature,
                    r.fare.total_low,
                    r.total_low,
                    r.total_high,
                    &r.tags
                ))
                .collect::<Vec<_>>()
        );
    }
}

#[test]
fn test_cisauk_to_shelter_pik2_includes_tj_9e_alternative() {
    let idx = load_index();
    let out = compute_point_to_point_alternatives(
        &idx,
        &GeoPointInput {
            label: Some("Cisauk".into()),
            lat: -6.324445,
            lon: 106.641626,
            stop_id: Some("krl_rail_node_7249140957".into()),
        },
        &GeoPointInput {
            label: Some("Shelter PIK 2".into()),
            lat: -6.039902,
            lon: 106.696259,
            stop_id: Some("tj_non_brt_B08123P".into()),
        },
        "offpeak",
        "15:22",
        "weekday",
        false,
        false,
        None,
        None,
        3,
    );
    let debug_routes: Vec<_> = out
        .routes
        .iter()
        .map(|r| {
            (
                &r.signature,
                r.fare.total_low,
                r.total_low,
                r.total_high,
                &r.tags,
            )
        })
        .collect();

    let has_9e_t31 = out.routes.iter().any(|r| {
        r.transit_route.lines_used.iter().any(|l| l == "KRL_R")
            && r.transit_route.lines_used.iter().any(|l| l == "TJ_9E")
            && r.transit_route.lines_used.iter().any(|l| l == "TJ_T31")
    });
    let has_jak11_t31 = out.routes.iter().any(|r| {
        r.transit_route.lines_used.iter().any(|l| l == "KRL_R")
            && r.transit_route.lines_used.iter().any(|l| l == "TJ_JAK.11")
            && r.transit_route.lines_used.iter().any(|l| l == "TJ_T31")
    });

    assert!(
        has_9e_t31,
        "Expected Cisauk -> Shelter PIK 2 to include KRL_R + TJ_9E + TJ_T31 alternative, got: {debug_routes:?}"
    );
    assert!(
        has_jak11_t31,
        "Expected Cisauk -> Shelter PIK 2 to keep cheaper KRL_R + TJ_JAK.11 + TJ_T31 option, got: {debug_routes:?}"
    );
}

#[test]
fn test_lebak_bulus_to_pondok_indah_prefers_5k_tj_over_10k_s21() {
    let idx = load_index();
    let out = compute_point_to_point_alternatives(
        &idx,
        &GeoPointInput {
            label: Some("Lebak Bulus".into()),
            lat: -6.2895,
            lon: 106.7745,
            stop_id: None,
        },
        &GeoPointInput {
            label: Some("Pondok Indah".into()),
            lat: -6.2654,
            lon: 106.7838,
            stop_id: None,
        },
        "offpeak",
        "10:00",
        "weekday",
        false,
        false,
        None,
        None,
        3,
    );
    assert!(!out.routes.is_empty(), "Lebak Bulus -> Pondok Indah must return routes");
    assert!(
        out.routes[0].fare.total_low <= 5_000,
        "Expected cheapest option <= Rp5.000 (not Rp10.000 S21), got {:?} (Rp{})",
        out.routes[0].signature,
        out.routes[0].fare.total_low
    );
    // Ensure Rp5.000 TJ legs are NEVER merged with Rp10.000 Transjabodetabek TJ_S21 in alt_lines
    for r in &out.routes {
        for leg in &r.transit_route.legs {
            if leg.kind != "ride" {
                continue;
            }
            let leg_fare = leg.fare_idr.unwrap_or(5_000);
            if leg_fare <= 5_000 {
                assert!(
                    !leg.alt_lines.iter().any(|a| a.line_id == "TJ_S21"),
                    "Rp5.000 leg {} must not merge with Rp10.000 TJ_S21 in alt_lines",
                    leg.line_id.as_deref().unwrap_or("")
                );
            }
        }
    }
}

#[test]
fn test_cilandak_jaha_to_mrt_uses_tj_7a_at_fatmawati() {
    let idx = load_index();
    for depart_time in ["10:00", "21:38"] {
        let period = routing_rs::router::infer_period_for_day(depart_time, "weekday");
        let out = compute_point_to_point_alternatives(
            &idx,
            &GeoPointInput {
                label: Some("Jaha / Cilandak Sports Center".into()),
                lat: -6.2925,
                lon: 106.8124,
                stop_id: None,
            },
            &GeoPointInput {
                label: Some("Bundaran HI".into()),
                lat: -6.1918,
                lon: 106.8230,
                stop_id: None,
            },
            period,
            depart_time,
            "weekday",
            true,
            false,
            None,
            None,
            3,
        );
        assert!(
            !out.routes.is_empty(),
            "Jaha -> Bundaran HI at {depart_time} must return routes"
        );
        assert!(
            out.routes[0].fare.total_low <= 10_000,
            "Expected cheapest option <= Rp10.000 at {depart_time}, got {:?} (Rp{})",
            out.routes[0].signature,
            out.routes[0].fare.total_low
        );
        let has_7a_to_mrt_fatmawati = out.routes.iter().any(|r| {
            let no_ojol_first_mile = r
                .first_mile
                .as_ref()
                .is_none_or(|fm| fm.mode != "ojol");
            let has_tj_7a = r
                .transit_route
                .legs
                .iter()
                .any(|l| l.kind == "ride" && l.line_id.as_deref() == Some("TJ_7A"));
            let has_mrt_from_fatmawati = r.transit_route.legs.iter().any(|l| {
                l.kind == "ride"
                    && l.line_id.as_deref() == Some("MRT_NS")
                    && l.from_name.contains("Fatmawati")
            });
            no_ojol_first_mile && has_tj_7a && has_mrt_from_fatmawati
        });
        assert!(
            has_7a_to_mrt_fatmawati,
            "Expected TJ_7A -> MRT_NS at Fatmawati (without ojol first mile) at {depart_time}, got: {:?}",
            out.routes
                .iter()
                .map(|r| (
                    &r.signature,
                    r.first_mile.as_ref().map(|m| m.mode.as_str()),
                    r.fare.total_low,
                    r.transit_route
                        .legs
                        .iter()
                        .filter(|l| l.kind == "ride")
                        .map(|l| (l.line_id.as_deref(), l.from_name.as_str(), l.to_name.as_str()))
                        .collect::<Vec<_>>()
                ))
                .collect::<Vec<_>>()
        );
    }
}

#[test]
fn test_jaklingko_mikrotrans_amari_midnight() {
    let idx = load_index();

    // 1. Official 4 Mikrotrans AMARI 24h lines must operate at 01:30 WIB (90 min)
    for lid in ["TJ_JAK.36", "TJ_JAK.47", "TJ_JAK.52", "TJ_JAK.75"] {
        assert!(
            is_line_operating_at(idx.get_line(lid), Some(90), "weekday", 0),
            "{lid} must operate at 01:30 WIB (AMARI 24 jam)"
        );
        assert!(
            idx.headway_map.contains_key(&format!("{lid}|night")),
            "{lid} must have a night headway entry"
        );
    }
    assert!(
        !is_line_operating_at(idx.get_line("TJ_JAK.01"), Some(90), "weekday", 0),
        "Non-AMARI TJ_JAK.01 must NOT operate at 01:30 WIB"
    );

    // 2. Routing query at 01:30 WIB along JAK.75 must return JAK.75 for Rp2.000
    let out = compute_point_to_point_alternatives(
        &idx,
        &GeoPointInput {
            label: Some("Kolam Renang Halim".into()),
            lat: -6.25815,
            lon: 106.88412,
            stop_id: None,
        },
        &GeoPointInput {
            label: Some("Cawang Sentral".into()),
            lat: -6.25066,
            lon: 106.87375,
            stop_id: None,
        },
        "night",
        "01:30",
        "weekday",
        true,
        false,
        None,
        None,
        3,
    );
    let has_jak75 = out.routes.iter().any(|r| {
        r.fare.total_low == 2_000
            && r.transit_route
                .legs
                .iter()
                .any(|l| l.kind == "ride" && l.line_id.as_deref() == Some("TJ_JAK.75"))
    });
    assert!(
        has_jak75,
        "Expected TJ_JAK.75 (Rp2.000) option at 01:30 WIB, got: {:?}",
        out.routes
            .iter()
            .map(|r| (&r.signature, r.fare.total_low, &r.transit_route.lines_used))
            .collect::<Vec<_>>()
    );

    // 3. Midnight-crossing intramoda & intermoda 3-hour fare caps
    let make_amari_leg = |line_id: &str, mode: &str, st: &str, fare: u32, fn_: &str, tn: &str| RouteLeg {
        kind: "ride".into(),
        line_id: Some(line_id.into()),
        dir: Some(0),
        line_name: Some(line_id.into()),
        display_line_name: Some(line_id.into()),
        direction_label: None,
        mode: Some(mode.into()),
        service_type: Some(st.into()),
        fare_idr: Some(fare),
        color: Some("#00609C".into()),
        text_color: Some("#FFFFFF".into()),
        conf: Some("estimated".into()),
        schedule_note: None,
        from_stop_id: format!("{line_id}_a"),
        from_name: fn_.into(),
        from_stop_type: Some(st.into()),
        to_stop_id: format!("{line_id}_b"),
        to_name: tn.into(),
        to_stop_type: Some(st.into()),
        stops_count: 5,
        pass_stops: vec![],
        ride_min: 18.0,
        walk_min: 0.0,
        wait_low: 7.0,
        wait_high: 15.0,
        alt_lines: vec![],
        coords: vec![[-6.25815, 106.88412], [-6.2442, 106.8012]],
        geometry: vec![],
    };

    let amari_intra = calculate_transit_legs_fare(
        &[
            make_amari_leg("TJ_1", "tj", "brt", 5_000, "Blok M", "Dukuh Atas"),
            make_amari_leg("TJ_JAK.75", "mikrotrans", "mikrotrans", 2_000, "Cawang", "Halim"),
        ],
        "night",
        true,
        Some(55.0),
    );
    assert_eq!(amari_intra.transit_total, 5_000);

    let amari_inter = calculate_transit_legs_fare(
        &[
            make_amari_leg("MRT_NS", "mrt", "rail", 14_000, "Lebak Bulus", "Bundaran HI"),
            make_amari_leg("TJ_1", "tj", "brt", 5_000, "Bundaran HI", "Kota"),
        ],
        "night",
        true,
        Some(50.0),
    );
    assert!(amari_inter.jaklingko_applied);
    assert!(amari_inter.transit_total <= 10_000);
}

#[test]
fn test_exclude_mikrotrans_returns_no_mikrotrans_legs() {
    let index = load_index();
    let origin = GeoPointInput {
        label: Some("Cisauk".into()),
        lat: -6.324445,
        lon: 106.641626,
        stop_id: Some("krl_rail_node_7249140957".into()),
    };
    let dest = GeoPointInput {
        label: Some("Shelter PIK 2".into()),
        lat: -6.039902,
        lon: 106.696259,
        stop_id: Some("tj_non_brt_B08123P".into()),
    };
    let out = compute_point_to_point_alternatives_with_options(
        &index,
        &origin,
        &dest,
        "offpeak",
        "15:22",
        "weekday",
        true,
        false,
        None,
        None,
        3,
        true,
    );
    assert!(!out.routes.is_empty(), "Expected at least one route without JakLingko");
    for opt in &out.routes {
        for leg in &opt.transit_route.legs {
            assert_ne!(
                leg.mode.as_deref(),
                Some("mikrotrans"),
                "Found forbidden mikrotrans leg in route {}",
                opt.signature
            );
            for alt in &leg.alt_lines {
                assert_ne!(
                    alt.mode, "mikrotrans",
                    "Found forbidden mikrotrans alt_line in route {}",
                    opt.signature
                );
            }
        }
    }
}

#[test]
fn test_leg_direction_label_shows_true_travel_direction() {
    let index = load_index();
    let chain = index
        .line_dir_chain
        .get("TJ_13B|0")
        .expect("TJ_13B|0 chain must exist");
    let stop_name = |sid: &str| index.get_stop(sid).unwrap().name.as_str();

    let csw_out_idx = chain
        .iter()
        .position(|sid| stop_name(sid) == "CSW 1")
        .expect("CSW 1 outbound");
    let pancoran_timur_idx = chain
        .iter()
        .position(|sid| stop_name(sid) == "Pancoran Arah Timur")
        .expect("Pancoran Arah Timur");
    assert!(csw_out_idx < pancoran_timur_idx);

    let make_13b_leg = |from_i: usize, to_i: usize| RouteLeg {
        kind: "ride".into(),
        line_id: Some("TJ_13B".into()),
        dir: Some(0),
        line_name: Some("TJ 13B: Puri Beta - Pancoran".into()),
        display_line_name: Some("TJ 13B".into()),
        direction_label: None,
        mode: Some("tj".into()),
        service_type: Some("brt".into()),
        fare_idr: Some(5000),
        color: Some("#8A2F7A".into()),
        text_color: Some("#FFFFFF".into()),
        conf: Some("headway".into()),
        schedule_note: None,
        from_stop_id: chain[from_i].clone(),
        from_name: stop_name(&chain[from_i]).to_string(),
        from_stop_type: Some("brt".into()),
        to_stop_id: chain[to_i].clone(),
        to_name: stop_name(&chain[to_i]).to_string(),
        to_stop_type: Some("brt".into()),
        stops_count: (to_i - from_i) as u32,
        pass_stops: vec![],
        ride_min: 10.0,
        walk_min: 0.0,
        wait_low: 5.0,
        wait_high: 10.0,
        alt_lines: vec![],
        coords: vec![],
        geometry: vec![],
    };

    let leg_out = make_13b_leg(csw_out_idx, pancoran_timur_idx);
    assert_eq!(
        routing_rs::router::compute_leg_direction_label(&leg_out, &index).as_deref(),
        Some("Puri Beta → Pancoran")
    );

    let pancoran_barat_idx = chain
        .iter()
        .position(|sid| stop_name(sid) == "Pancoran Arah Barat")
        .expect("Pancoran Arah Barat");
    let csw_back_idx = chain
        .iter()
        .enumerate()
        .skip(pancoran_barat_idx + 1)
        .find(|(_, sid)| stop_name(sid) == "CSW 1")
        .map(|(i, _)| i)
        .expect("CSW 1 return");

    let leg_back = make_13b_leg(pancoran_barat_idx, csw_back_idx);
    assert_eq!(
        routing_rs::router::compute_leg_direction_label(&leg_back, &index).as_deref(),
        Some("Pancoran → Puri Beta")
    );

    let mrt_d0 = index.line_dir_chain.get("MRT_NS|0").expect("MRT_NS|0");
    let mrt_d1 = index.line_dir_chain.get("MRT_NS|1").expect("MRT_NS|1");
    let mut mrt_leg = make_13b_leg(0, 1);
    mrt_leg.line_id = Some("MRT_NS".into());
    mrt_leg.mode = Some("mrt".into());
    mrt_leg.line_name = Some("MRT Jakarta Lin Utara-Selatan".into());
    mrt_leg.dir = Some(0);
    mrt_leg.from_stop_id = mrt_d0[0].clone();
    mrt_leg.to_stop_id = mrt_d0[1].clone();
    mrt_leg.stops_count = 1;
    assert_eq!(
        routing_rs::router::compute_leg_direction_label(&mrt_leg, &index).as_deref(),
        Some("Lebak Bulus → Bundaran HI")
    );

    mrt_leg.dir = Some(1);
    mrt_leg.from_stop_id = mrt_d1[0].clone();
    mrt_leg.to_stop_id = mrt_d1[1].clone();
    assert_eq!(
        routing_rs::router::compute_leg_direction_label(&mrt_leg, &index).as_deref(),
        Some("Bundaran HI → Lebak Bulus")
    );
}

#[test]
fn test_ride_leg_populates_ordered_pass_stops() {
    let index = load_index();
    let origin = GeoPointInput {
        label: Some("Blok M".into()),
        lat: -6.2442,
        lon: 106.8012,
        stop_id: None,
    };
    let dest = GeoPointInput {
        label: Some("Monas".into()),
        lat: -6.1754,
        lon: 106.8272,
        stop_id: None,
    };
    let out = compute_point_to_point_alternatives_with_options(
        &index,
        &origin,
        &dest,
        "offpeak",
        "14:00",
        "weekday",
        true,
        false,
        None,
        None,
        3,
        false,
    );
    assert!(!out.routes.is_empty(), "Expected routes for Blok M -> Monas");
    let mut saw_multi_stop = false;
    for opt in &out.routes {
        for leg in &opt.transit_route.legs {
            if leg.kind == "ride" {
                assert_eq!(
                    leg.pass_stops.len() + 1,
                    leg.stops_count as usize,
                    "pass_stops len + 1 must equal stops_count on {:?}",
                    leg.line_id
                );
                assert_eq!(
                    leg.pass_stops.len() + 2,
                    leg.coords.len(),
                    "pass_stops len + 2 must equal coords len on {:?}",
                    leg.line_id
                );
                if leg.stops_count >= 2 {
                    assert!(
                        !leg.pass_stops.is_empty(),
                        "Expected non-empty pass_stops for multi-stop leg {:?}",
                        leg.line_id
                    );
                    for name in &leg.pass_stops {
                        assert!(!name.trim().is_empty(), "Empty stop name in pass_stops");
                    }
                }
                if leg.stops_count >= 3 {
                    saw_multi_stop = true;
                }
            } else {
                assert!(
                    leg.pass_stops.is_empty(),
                    "Transfer leg must have empty pass_stops"
                );
            }
        }
    }
    assert!(saw_multi_stop, "Expected at least one ride leg with stops_count >= 3");
}
