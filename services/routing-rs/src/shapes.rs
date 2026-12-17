use crate::models::ShapesMap;

fn approx_meters(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
    let cos_lat = (((lat1 + lat2) / 2.0) * std::f64::consts::PI / 180.0).cos();
    let d_lat = (lat2 - lat1) * 111_320.0;
    let d_lon = (lon2 - lon1) * 111_320.0 * cos_lat;
    d_lat.hypot(d_lon)
}

fn polyline_length_meters(coords: &[[f64; 2]]) -> f64 {
    if coords.len() < 2 {
        return 0.0;
    }
    let mut total = 0.0;
    for w in coords.windows(2) {
        total += approx_meters(w[0][0], w[0][1], w[1][0], w[1][1]);
    }
    total
}

struct ProjResult {
    t: f64,
    dist: f64,
    proj: [f64; 2],
}

fn project_onto_segment(pt: [f64; 2], a: [f64; 2], b: [f64; 2], min_t: f64) -> ProjResult {
    let cos_lat = (pt[0] * std::f64::consts::PI / 180.0).cos();
    let meters_per_lat = 111_320.0;
    let meters_per_lon = 111_320.0 * cos_lat;

    let ax = (a[1] - pt[1]) * meters_per_lon;
    let ay = (a[0] - pt[0]) * meters_per_lat;
    let bx = (b[1] - pt[1]) * meters_per_lon;
    let by = (b[0] - pt[0]) * meters_per_lat;

    let dx = bx - ax;
    let dy = by - ay;
    let len_sq = dx * dx + dy * dy;

    let mut t = min_t;
    if len_sq > 1e-9 {
        let raw_t = -(ax * dx + ay * dy) / len_sq;
        t = raw_t.clamp(min_t, 1.0);
    }

    let px = ax + t * dx;
    let py = ay + t * dy;
    let dist = px.hypot(py);
    let proj = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
    ProjResult { t, dist, proj }
}

#[derive(Clone, Copy)]
struct ShapeMatch {
    pos: f64,
    dist: f64,
    proj: [f64; 2],
}

fn find_match_runs(shape: &[[f64; 2]], pt: [f64; 2], max_dist: f64) -> Vec<ShapeMatch> {
    let mut runs = Vec::new();
    let mut active_run: Option<ShapeMatch> = None;

    for k in 0..(shape.len() - 1) {
        let res = project_onto_segment(pt, shape[k], shape[k + 1], 0.0);
        let entry = ShapeMatch {
            pos: k as f64 + res.t,
            dist: res.dist,
            proj: res.proj,
        };
        if entry.dist <= max_dist {
            if active_run.map_or(true, |a| entry.dist < a.dist) {
                active_run = Some(entry);
            }
        } else if let Some(run) = active_run.take() {
            runs.push(run);
        }
    }
    if let Some(run) = active_run {
        runs.push(run);
    }
    runs
}

fn find_forward_match(
    shape: &[[f64; 2]],
    start_pos: f64,
    target: [f64; 2],
    max_dist: f64,
) -> Option<ShapeMatch> {
    if shape.len() < 2 {
        return None;
    }
    let start_seg = (start_pos.floor() as usize).min(shape.len() - 2);
    let mut best_within: Option<ShapeMatch> = None;

    for k in start_seg..(shape.len() - 1) {
        let min_t = if k == start_seg {
            (start_pos - k as f64).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let res = project_onto_segment(target, shape[k], shape[k + 1], min_t);
        let cand = ShapeMatch {
            pos: k as f64 + res.t,
            dist: res.dist,
            proj: res.proj,
        };
        if cand.pos > start_pos + 1e-6 && cand.dist <= max_dist {
            if best_within.map_or(true, |b| cand.dist < b.dist) {
                best_within = Some(cand);
            }
        } else if best_within.is_some() {
            break;
        }
    }

    best_within
}

fn extract_arc(shape: &[[f64; 2]], from: ShapeMatch, to: ShapeMatch) -> Vec<[f64; 2]> {
    if to.pos <= from.pos + 1e-6 {
        return Vec::new();
    }
    let mut arc = vec![from.proj];
    let first_inner = from.pos.floor() as isize + 1;
    let last_inner = to.pos.ceil() as isize - 1;
    if first_inner <= last_inner {
        for idx in first_inner..=last_inner {
            if idx >= 0 && (idx as usize) < shape.len() {
                let prev = *arc.last().unwrap();
                let pt = shape[idx as usize];
                if approx_meters(prev[0], prev[1], pt[0], pt[1]) > 1.0 {
                    arc.push(pt);
                }
            }
        }
    }
    let tail = *arc.last().unwrap();
    if approx_meters(tail[0], tail[1], to.proj[0], to.proj[1]) > 1.0 {
        arc.push(to.proj);
    }
    arc
}

fn push_dedup_points(out: &mut Vec<[f64; 2]>, pts: &[[f64; 2]]) {
    for &pt in pts {
        let should_push = match out.last() {
            Some(prev) => approx_meters(prev[0], prev[1], pt[0], pt[1]) > 1.0,
            None => true,
        };
        if should_push {
            out.push(pt);
        }
    }
}

/// Slice `[lat, lon]` track polyline along consecutive stops, supporting loop wrap-arounds.
pub fn slice_shape_coords(
    line_id: &str,
    dir: Option<i32>,
    stop_coords: &[[f64; 2]],
    shapes_map: &ShapesMap,
) -> Vec<[f64; 2]> {
    if stop_coords.len() < 2 {
        return stop_coords.to_vec();
    }
    let dir_val = dir.unwrap_or(0);
    let key_primary = format!("{line_id}|{dir_val}");
    let key_fallback = format!("{line_id}|0");
    let shape = match shapes_map
        .get(&key_primary)
        .or_else(|| shapes_map.get(&key_fallback))
    {
        Some(s) if s.len() >= 2 => s,
        _ => return stop_coords.to_vec(),
    };

    const MATCH_MAX_M: f64 = 300.0;
    let mut out: Vec<[f64; 2]> = Vec::new();
    let mut cursor_match: Option<ShapeMatch> = None;

    for pair in stop_coords.windows(2) {
        let a = pair[0];
        let b = pair[1];
        let direct_m = approx_meters(a[0], a[1], b[0], b[1]);
        let max_arc_m = (direct_m * 2.5 + 450.0).max(500.0);

        let mut chosen: Option<(ShapeMatch, Vec<[f64; 2]>)> = None;

        if let Some(cm) = cursor_match {
            if approx_meters(cm.proj[0], cm.proj[1], a[0], a[1]) <= MATCH_MAX_M {
                if let Some(end_m) = find_forward_match(shape, cm.pos, b, MATCH_MAX_M) {
                    let arc = extract_arc(shape, cm, end_m);
                    if arc.len() >= 2 && polyline_length_meters(&arc) <= max_arc_m {
                        chosen = Some((end_m, arc));
                    }
                }
            }
        }

        if chosen.is_none() {
            let start_runs = find_match_runs(shape, a, MATCH_MAX_M);
            let mut best_score = f64::INFINITY;
            for c in start_runs {
                if let Some(end_m) = find_forward_match(shape, c.pos, b, MATCH_MAX_M) {
                    let arc = extract_arc(shape, c, end_m);
                    if arc.len() < 2 {
                        continue;
                    }
                    let arc_len = polyline_length_meters(&arc);
                    if arc_len > max_arc_m {
                        continue;
                    }
                    let score = arc_len + c.dist * 0.5 + end_m.dist * 0.5;
                    if score < best_score {
                        best_score = score;
                        chosen = Some((end_m, arc));
                    }
                }
            }
        }

        if let Some((end_m, arc)) = chosen {
            push_dedup_points(&mut out, &arc);
            cursor_match = Some(end_m);
        } else {
            push_dedup_points(&mut out, &[a, b]);
            cursor_match = None;
        }
    }

    if out.len() < 2 {
        return stop_coords.to_vec();
    }

    let first_stop = stop_coords[0];
    let last_stop = stop_coords[stop_coords.len() - 1];
    let first_gap = approx_meters(first_stop[0], first_stop[1], out[0][0], out[0][1]);
    if first_gap > 15.0 && first_gap <= 350.0 {
        out.insert(0, first_stop);
    }
    let tail = *out.last().unwrap();
    let last_gap = approx_meters(last_stop[0], last_stop[1], tail[0], tail[1]);
    if last_gap > 15.0 && last_gap <= 350.0 {
        out.push(last_stop);
    }

    out
}

/// Convert `[lat, lon]` slice to GeoJSON `[lon, lat]` coordinates for MapLibre GL.
pub fn to_geojson_coords(coords_lat_lon: &[[f64; 2]]) -> Vec<[f64; 2]> {
    coords_lat_lon.iter().map(|pt| [pt[1], pt[0]]).collect()
}

