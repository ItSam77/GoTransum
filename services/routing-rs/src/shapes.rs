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

/// Exact port of `sliceShapeForLeg` from `web/src/map.js`.
/// Returns `[lat, lon]` slice coordinates.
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

    let start_stop = stop_coords[0];
    let next_stop = stop_coords[1];
    let end_stop = stop_coords[stop_coords.len() - 1];

    let mut start_cands: Vec<ShapeMatch> = Vec::new();
    let mut active_run: Option<ShapeMatch> = None;
    let mut global_best_start: Option<ShapeMatch> = None;

    for k in 0..(shape.len() - 1) {
        let res = project_onto_segment(start_stop, shape[k], shape[k + 1], 0.0);
        let entry = ShapeMatch {
            pos: k as f64 + res.t,
            dist: res.dist,
            proj: res.proj,
        };
        if global_best_start.map_or(true, |b| entry.dist < b.dist) {
            global_best_start = Some(entry);
        }
        if entry.dist <= 250.0 {
            if active_run.map_or(true, |a| entry.dist < a.dist) {
                active_run = Some(entry);
            }
        } else if let Some(run) = active_run.take() {
            start_cands.push(run);
        }
    }
    if let Some(run) = active_run.take() {
        start_cands.push(run);
    }

    let mut start_match = global_best_start;
    if start_cands.len() == 1 {
        start_match = Some(start_cands[0]);
    } else if start_cands.len() > 1 {
        let mut best_score = f64::INFINITY;
        for c in &start_cands {
            let mut best_within_next: Option<ShapeMatch> = None;
            let mut best_any_next: Option<ShapeMatch> = None;
            let start_seg = c.pos.floor() as usize;

            for k in start_seg..(shape.len() - 1) {
                let min_t = if k == start_seg { c.pos - k as f64 } else { 0.0 };
                let res = project_onto_segment(next_stop, shape[k], shape[k + 1], min_t);
                let cand_next = ShapeMatch {
                    pos: k as f64 + res.t,
                    dist: res.dist,
                    proj: res.proj,
                };
                if best_any_next.map_or(true, |b| cand_next.dist < b.dist) {
                    best_any_next = Some(cand_next);
                }
                if cand_next.dist <= 300.0 {
                    if best_within_next.map_or(true, |b| cand_next.dist < b.dist) {
                        best_within_next = Some(cand_next);
                    }
                } else if best_within_next.is_some() {
                    break;
                }
            }

            let chosen_next = best_within_next.or(best_any_next);
            let min_next_dist = chosen_next.map_or(f64::INFINITY, |n| n.dist);
            let best_next_pos = chosen_next.map_or(c.pos, |n| n.pos);
            let score = (if min_next_dist <= 300.0 { 0.0 } else { 10_000.0 })
                + (best_next_pos - c.pos)
                + c.dist * 0.1;
            if score < best_score {
                best_score = score;
                start_match = Some(*c);
            }
        }
    }

    let start_match = match start_match {
        Some(m) => m,
        None => return stop_coords.to_vec(),
    };

    let mut cursor_pos = start_match.pos;
    let mut end_match = start_match;
    for &pt in stop_coords.iter().skip(1) {
        let mut best_within: Option<ShapeMatch> = None;
        let mut best_any: Option<ShapeMatch> = None;
        let start_seg = cursor_pos.floor() as usize;

        for k in start_seg..(shape.len() - 1) {
            let min_t = if k == start_seg {
                cursor_pos - k as f64
            } else {
                0.0
            };
            let res = project_onto_segment(pt, shape[k], shape[k + 1], min_t);
            let cand = ShapeMatch {
                pos: k as f64 + res.t,
                dist: res.dist,
                proj: res.proj,
            };
            if best_any.map_or(true, |b| cand.dist < b.dist) {
                best_any = Some(cand);
            }
            if cand.dist <= 300.0 {
                if best_within.map_or(true, |b| cand.dist < b.dist) {
                    best_within = Some(cand);
                }
            } else if best_within.is_some() {
                break;
            }
        }

        if let Some(chosen) = best_within.or(best_any) {
            cursor_pos = chosen.pos;
            end_match = chosen;
        }
    }

    if end_match.pos <= start_match.pos + 1e-6 {
        return stop_coords.to_vec();
    }

    let mut sliced = vec![start_match.proj];
    let first_inner = start_match.pos.floor() as isize + 1;
    let last_inner = end_match.pos.ceil() as isize - 1;
    if first_inner <= last_inner {
        for idx in first_inner..=last_inner {
            if idx >= 0 && (idx as usize) < shape.len() {
                let prev = *sliced.last().unwrap();
                let pt = shape[idx as usize];
                if approx_meters(prev[0], prev[1], pt[0], pt[1]) > 1.0 {
                    sliced.push(pt);
                }
            }
        }
    }
    let last_inner_pt = *sliced.last().unwrap();
    if approx_meters(
        last_inner_pt[0],
        last_inner_pt[1],
        end_match.proj[0],
        end_match.proj[1],
    ) > 1.0
    {
        sliced.push(end_match.proj);
    }

    if approx_meters(start_stop[0], start_stop[1], sliced[0][0], sliced[0][1]) > 15.0 {
        sliced.insert(0, start_stop);
    }
    let last_pt = *sliced.last().unwrap();
    if approx_meters(end_stop[0], end_stop[1], last_pt[0], last_pt[1]) > 15.0 {
        sliced.push(end_stop);
    }

    let raw_len = polyline_length_meters(stop_coords);
    let sliced_len = polyline_length_meters(&sliced);
    if sliced.len() < 2 || sliced_len > raw_len * 2.5 + 800.0 {
        return stop_coords.to_vec();
    }
    sliced
}

/// Convert `[lat, lon]` slice to GeoJSON `[lon, lat]` coordinates for MapLibre GL.
pub fn to_geojson_coords(coords_lat_lon: &[[f64; 2]]) -> Vec<[f64; 2]> {
    coords_lat_lon.iter().map(|pt| [pt[1], pt[0]]).collect()
}

