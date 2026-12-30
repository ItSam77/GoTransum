use crate::models::{
    Edge, GraphFile, Headway, Line, Poi, PoiAccess, PoiTags, ShapesMap, Stop, TransferShape,
};
use bytes::Bytes;
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::BufReader;
use std::path::Path;

#[derive(Debug, Clone, Copy)]
pub struct LineStopPos {
    pub idx: usize,
    pub cum_min: f64,
}

#[derive(Debug, Clone)]
pub struct ParsedPoi {
    pub poi: Poi,
    pub tags: PoiTags,
}

#[derive(Clone)]
pub struct PrecompressedLayer {
    pub raw: Bytes,
    pub gzip: Bytes,
}

impl PrecompressedLayer {
    pub fn from_string(raw_str: String) -> Self {
        use flate2::write::GzEncoder;
        use flate2::Compression;
        use std::io::Write;

        let mut encoder =
            GzEncoder::new(Vec::with_capacity(raw_str.len() / 4), Compression::default());
        let _ = encoder.write_all(raw_str.as_bytes());
        let gz = encoder.finish().unwrap_or_default();
        Self {
            raw: Bytes::from(raw_str),
            gzip: Bytes::from(gz),
        }
    }
}

pub struct NetworkGeoJsonCache {
    pub rail: PrecompressedLayer,
    pub brt: PrecompressedLayer,
    pub non_brt: PrecompressedLayer,
    pub mikrotrans: PrecompressedLayer,
    pub stops: PrecompressedLayer,
    pub pois: PrecompressedLayer,
}

#[derive(Debug, Clone)]
pub struct CompactEdge {
    pub v_idx: usize,
    pub orig_edge_idx: u32,
    pub line_idx: Option<usize>,
    pub dir: i32,
    pub seq: u16,
    pub is_transfer: bool,
    pub is_estimated: bool,
    pub min: f64,
    pub mode_code: u8,
}

pub fn compact_line_code(line: &Line) -> String {
    if line.mode == "tj" || line.mode == "tj_non_brt" || line.mode == "mikrotrans" {
        if line.id == "TJ_12_FULL" {
            return "12 Penuh".to_string();
        }
        return line.id.strip_prefix("TJ_").unwrap_or(&line.id).to_string();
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
    if line.mode == "mrt" {
        return "MRT NS".to_string();
    }
    if line.mode == "lrt_jakarta" {
        return "LRT JKT".to_string();
    }
    if line.mode == "lrt_jabodebek" {
        return match line.id.as_str() {
            "LRTJB_CB" => "Cibubur",
            "LRTJB_BK" => "Bekasi",
            _ => "LRT JB",
        }
        .to_string();
    }
    line.name.clone()
}

pub fn natural_code_cmp(a: &str, b: &str) -> std::cmp::Ordering {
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
            let na = a[ia..ja].parse::<u64>().unwrap_or(0);
            let nb = b[ib..jb].parse::<u64>().unwrap_or(0);
            if na != nb {
                return na.cmp(&nb);
            }
            ia = ja;
            ib = jb;
            continue;
        }
        let ca = ba[ia].to_ascii_lowercase();
        let cb = bb[ib].to_ascii_lowercase();
        if ca != cb {
            return ca.cmp(&cb);
        }
        ia += 1;
        ib += 1;
    }
    ba.len().cmp(&bb.len())
}

fn collect_serving_lines<'a>(
    stop_id: &str,
    stop_lines: &[String],
    stop_to_line_dirs: &HashMap<String, HashSet<String>>,
    lines: &'a [Line],
    line_by_id: &HashMap<String, usize>,
) -> Vec<&'a Line> {
    let mut unique_ids: HashSet<&str> = HashSet::new();
    if let Some(ld_set) = stop_to_line_dirs.get(stop_id) {
        for ld in ld_set {
            let lid = ld.split('|').next().unwrap_or(ld.as_str());
            if !lid.is_empty() {
                unique_ids.insert(lid);
            }
        }
    }
    if unique_ids.is_empty() {
        for lid in stop_lines {
            if !lid.is_empty() {
                unique_ids.insert(lid.as_str());
            }
        }
    }
    let mut out: Vec<&'a Line> = unique_ids
        .into_iter()
        .filter_map(|lid| line_by_id.get(lid).map(|&idx| &lines[idx]))
        .collect();
    out.sort_by(|l, r| {
        mode_to_code(&l.mode)
            .cmp(&mode_to_code(&r.mode))
            .then_with(|| natural_code_cmp(&compact_line_code(l), &compact_line_code(r)))
    });
    out
}

fn format_serving_codes_summary(serving: &[&Line], max_codes: usize) -> String {
    let mut codes: Vec<String> = Vec::with_capacity(serving.len());
    let mut seen: HashSet<String> = HashSet::new();
    for line in serving {
        let code = compact_line_code(line);
        if !code.is_empty() && seen.insert(code.to_ascii_lowercase()) {
            codes.push(code);
        }
    }
    if codes.is_empty() {
        return String::new();
    }
    if codes.len() <= max_codes {
        return codes.join(", ");
    }
    let head = codes[..max_codes].join(", ");
    let extra = codes.len() - max_codes;
    format!("{head} +{extra}")
}

pub fn mode_to_code(mode: &str) -> u8 {
    match mode {
        "krl" => 0,
        "mrt" => 1,
        "lrt_jakarta" => 2,
        "lrt_jabodebek" => 3,
        "tj" => 4,
        "tj_non_brt" => 5,
        "mikrotrans" => 6,
        _ => 7,
    }
}

pub struct TransitIndex {
    pub stops: Vec<Stop>,
    pub stop_norm_names: Vec<String>,
    pub stop_by_id: HashMap<String, usize>,
    pub lines: Vec<Line>,
    pub line_by_id: HashMap<String, usize>,
    pub headway_map: HashMap<String, Headway>,
    pub headway_by_line_period: Vec<[Option<(f64, f64)>; 3]>,
    pub all_edges: Vec<Edge>,
    pub compact_adj: Vec<Vec<CompactEdge>>,
    pub adj: HashMap<String, Vec<Edge>>,
    pub line_dir_stops: HashMap<String, HashMap<String, Vec<LineStopPos>>>,
    pub line_dir_chain: HashMap<String, Vec<String>>,
    pub stop_to_line_dirs: HashMap<String, HashSet<String>>,
    pub shapes_map: ShapesMap,
    pub transfer_shapes: HashMap<String, TransferShape>,
    pub pois: Vec<ParsedPoi>,
    pub poi_norm_names: Vec<String>,
    pub poi_access_by_poi: HashMap<String, Vec<PoiAccess>>,
    pub network_geojson: NetworkGeoJsonCache,
    pub stops_index: PrecompressedLayer,
}

impl TransitIndex {
    pub fn load_from_dir(data_dir: &Path) -> Result<Self, String> {
        let graph_path = data_dir.join("graph.json");
        let graph_file: GraphFile = read_json_file(&graph_path)?;

        let shapes_map: ShapesMap = read_json_optional(&data_dir.join("shapes.json")).unwrap_or_default();
        let transfer_shapes: HashMap<String, TransferShape> =
            read_json_optional(&data_dir.join("transfer_shapes.json")).unwrap_or_default();
        let raw_pois: Vec<Poi> =
            read_json_optional(&data_dir.join("pois.json")).unwrap_or_default();
        let raw_poi_access: Vec<PoiAccess> =
            read_json_optional(&data_dir.join("poi_access.json")).unwrap_or_default();

        let mut stop_by_id = HashMap::with_capacity(graph_file.stops.len());
        let mut adj: HashMap<String, Vec<Edge>> = HashMap::with_capacity(graph_file.stops.len());
        for (i, s) in graph_file.stops.iter().enumerate() {
            stop_by_id.insert(s.id.clone(), i);
            adj.entry(s.id.clone()).or_default();
        }

        let mut line_by_id = HashMap::with_capacity(graph_file.lines.len());
        for (i, l) in graph_file.lines.iter().enumerate() {
            line_by_id.insert(l.id.clone(), i);
        }

        let mut headway_map = HashMap::with_capacity(graph_file.headways.len());
        let mut headway_by_line_period: Vec<[Option<(f64, f64)>; 3]> =
            vec![[None, None, None]; graph_file.lines.len()];
        for h in graph_file.headways {
            if let Some(&l_idx) = line_by_id.get(&h.line_id) {
                let p_idx = match h.period.as_str() {
                    "peak" => Some(0),
                    "offpeak" => Some(1),
                    "night" => Some(2),
                    _ => None,
                };
                if let Some(pi) = p_idx {
                    headway_by_line_period[l_idx][pi] = Some((h.headway_min_low, h.headway_min_high));
                }
            }
            headway_map.insert(format!("{}|{}", h.line_id, h.period), h);
        }

        let mut all_edges: Vec<Edge> = Vec::with_capacity(graph_file.edges.len());
        let mut compact_adj: Vec<Vec<CompactEdge>> = vec![Vec::new(); graph_file.stops.len()];
        let mut ride_by_line_dir: HashMap<String, Vec<Edge>> = HashMap::new();
        let mut seq_by_ld: HashMap<String, u16> = HashMap::new();
        for e in graph_file.edges {
            adj.entry(e.u.clone()).or_default().push(e.clone());
            let edge_seq = if e.kind == "ride" {
                if let Some(ref lid) = e.line_id {
                    let ld_key = format!("{}|{}", lid, e.dir.unwrap_or(0));
                    ride_by_line_dir.entry(ld_key.clone()).or_default().push(e.clone());
                    let seq_ref = seq_by_ld.entry(ld_key).or_insert(0);
                    let cur_seq = *seq_ref;
                    *seq_ref = cur_seq.saturating_add(1);
                    cur_seq
                } else {
                    u16::MAX
                }
            } else {
                u16::MAX
            };
            if let (Some(&u_idx), Some(&v_idx)) = (stop_by_id.get(&e.u), stop_by_id.get(&e.v)) {
                let orig_edge_idx = all_edges.len() as u32;
                let line_idx = e.line_id.as_deref().and_then(|lid| line_by_id.get(lid).copied());
                let ce = CompactEdge {
                    v_idx,
                    orig_edge_idx,
                    line_idx,
                    dir: e.dir.unwrap_or(0),
                    seq: edge_seq,
                    is_transfer: e.kind == "transfer",
                    is_estimated: e.conf == "estimated",
                    min: e.min,
                    mode_code: mode_to_code(&e.mode),
                };
                compact_adj[u_idx].push(ce);
                all_edges.push(e);
            }
        }

        let mut line_dir_stops: HashMap<String, HashMap<String, Vec<LineStopPos>>> =
            HashMap::new();
        let mut line_dir_chain: HashMap<String, Vec<String>> = HashMap::new();
        let mut stop_to_line_dirs: HashMap<String, HashSet<String>> = HashMap::new();

        for (ld_key, edges) in &ride_by_line_dir {
            let mut pos_map: HashMap<String, Vec<LineStopPos>> = HashMap::new();
            let mut chain: Vec<String> = Vec::with_capacity(edges.len() + 1);
            let mut idx = 0usize;
            let mut cum_min = 0.0f64;
            let mut prev_end: Option<&str> = None;

            for e in edges {
                if prev_end != Some(e.u.as_str()) {
                    pos_map
                        .entry(e.u.clone())
                        .or_default()
                        .push(LineStopPos { idx, cum_min });
                    chain.push(e.u.clone());
                    idx += 1;
                    stop_to_line_dirs
                        .entry(e.u.clone())
                        .or_default()
                        .insert(ld_key.clone());
                }
                cum_min += e.min;
                pos_map
                    .entry(e.v.clone())
                    .or_default()
                    .push(LineStopPos { idx, cum_min });
                chain.push(e.v.clone());
                idx += 1;
                stop_to_line_dirs
                    .entry(e.v.clone())
                    .or_default()
                    .insert(ld_key.clone());
                prev_end = Some(e.v.as_str());
            }
            line_dir_stops.insert(ld_key.clone(), pos_map);
            line_dir_chain.insert(ld_key.clone(), chain);
        }

        let pois: Vec<ParsedPoi> = raw_pois
            .into_iter()
            .map(|p| {
                let tags: PoiTags = if p.tags_json.is_empty() {
                    PoiTags::default()
                } else {
                    serde_json::from_str(&p.tags_json).unwrap_or_default()
                };
                ParsedPoi { poi: p, tags }
            })
            .collect();

        let mut poi_access_by_poi: HashMap<String, Vec<PoiAccess>> = HashMap::new();
        for row in raw_poi_access {
            poi_access_by_poi
                .entry(row.poi_id.clone())
                .or_default()
                .push(row);
        }

        let network_geojson = build_network_geojson(
            &graph_file.stops,
            &stop_by_id,
            &graph_file.lines,
            &line_by_id,
            &ride_by_line_dir,
            &shapes_map,
            &pois,
        );

        let stops_index = build_stops_index_cache(
            &graph_file.stops,
            &stop_to_line_dirs,
            &graph_file.lines,
            &line_by_id,
        );

        let stop_norm_names: Vec<String> = graph_file
            .stops
            .iter()
            .map(|s| crate::geocode::norm_text(&s.name))
            .collect();
        let poi_norm_names: Vec<String> = pois
            .iter()
            .map(|p| crate::geocode::norm_text(&p.poi.name))
            .collect();

        Ok(Self {
            stops: graph_file.stops,
            stop_norm_names,
            stop_by_id,
            lines: graph_file.lines,
            line_by_id,
            headway_map,
            headway_by_line_period,
            all_edges,
            compact_adj,
            adj,
            line_dir_stops,
            line_dir_chain,
            stop_to_line_dirs,
            shapes_map,
            transfer_shapes,
            pois,
            poi_norm_names,
            poi_access_by_poi,
            network_geojson,
            stops_index,
        })
    }

    pub fn get_stop(&self, stop_id: &str) -> Option<&Stop> {
        self.stop_by_id.get(stop_id).map(|&idx| &self.stops[idx])
    }

    pub fn get_line(&self, line_id: &str) -> Option<&Line> {
        self.line_by_id.get(line_id).map(|&idx| &self.lines[idx])
    }

    pub fn serving_lines_for_stop(&self, stop_id: &str) -> Vec<&Line> {
        let stop_lines = self
            .get_stop(stop_id)
            .map(|s| s.lines.as_slice())
            .unwrap_or(&[]);
        collect_serving_lines(
            stop_id,
            stop_lines,
            &self.stop_to_line_dirs,
            &self.lines,
            &self.line_by_id,
        )
    }

    pub fn serving_codes_summary(&self, stop_id: &str, max_codes: usize) -> String {
        let serving = self.serving_lines_for_stop(stop_id);
        format_serving_codes_summary(&serving, max_codes)
    }
}

fn build_stops_index_cache(
    stops: &[Stop],
    stop_to_line_dirs: &HashMap<String, HashSet<String>>,
    lines: &[Line],
    line_by_id: &HashMap<String, usize>,
) -> PrecompressedLayer {
    let rows: Vec<serde_json::Value> = stops
        .iter()
        .map(|s| {
            let stop_type = s.stop_type.as_deref().unwrap_or("brt");
            let lat = (s.lat * 100_000.0).round() / 100_000.0;
            let lon = (s.lon * 100_000.0).round() / 100_000.0;
            let hub_weight = stop_to_line_dirs
                .get(&s.id)
                .map(|set| set.len().min(8))
                .unwrap_or(0);
            let serving =
                collect_serving_lines(&s.id, &s.lines, stop_to_line_dirs, lines, line_by_id);
            let lines_summary = format_serving_codes_summary(&serving, 6);
            json!([s.id, s.name, s.mode, stop_type, lat, lon, hub_weight, lines_summary])
        })
        .collect();
    let payload = json!({
        "v": 2,
        "stops": rows,
    })
    .to_string();
    PrecompressedLayer::from_string(payload)
}

fn read_json_file<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, String> {
    let file = File::open(path)
        .map_err(|e| format!("Gagal membuka {}: {}", path.display(), e))?;
    let reader = BufReader::new(file);
    serde_json::from_reader(reader)
        .map_err(|e| format!("Gagal parsing {}: {}", path.display(), e))
}

fn read_json_optional<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    let file = File::open(path).ok()?;
    let reader = BufReader::new(file);
    serde_json::from_reader(reader).ok()
}

fn is_light_hex_color(hex: &str) -> bool {
    let cleaned = hex.trim().trim_start_matches('#');
    if cleaned.len() != 6 {
        return false;
    }
    let r = u8::from_str_radix(&cleaned[0..2], 16).ok();
    let g = u8::from_str_radix(&cleaned[2..4], 16).ok();
    let b = u8::from_str_radix(&cleaned[4..6], 16).ok();
    match (r, g, b) {
        (Some(r), Some(g), Some(b)) => {
            (0.299 * r as f64 + 0.587 * g as f64 + 0.114 * b as f64) / 255.0 > 0.62
        }
        _ => false,
    }
}

fn build_network_geojson(
    stops: &[Stop],
    stop_by_id: &HashMap<String, usize>,
    lines: &[Line],
    line_by_id: &HashMap<String, usize>,
    ride_by_line_dir: &HashMap<String, Vec<Edge>>,
    shapes_map: &ShapesMap,
    pois: &[ParsedPoi],
) -> NetworkGeoJsonCache {
    let mut rail_features = Vec::new();
    let mut brt_features = Vec::new();
    let mut non_brt_features = Vec::new();
    let mut mikrotrans_features = Vec::new();

    let mut keys: Vec<&String> = ride_by_line_dir.keys().collect();
    keys.sort();
    let mut drawn_lines: HashSet<String> = HashSet::new();

    for k in keys {
        let mut split = k.split('|');
        let lid = split.next().unwrap_or("");
        let dir = split.next().unwrap_or("0");
        if dir != "0" && drawn_lines.contains(lid) {
            continue;
        }
        drawn_lines.insert(lid.to_string());

        let line = line_by_id.get(lid).map(|&idx| &lines[idx]);
        let mode = line.map(|l| l.mode.as_str()).unwrap_or("tj");
        let color = line.map(|l| l.color.as_str()).unwrap_or("#334155");
        let is_mikrotrans = mode == "mikrotrans";
        let is_non_brt = mode == "tj_non_brt";
        let is_rail = !matches!(mode, "tj" | "tj_non_brt" | "mikrotrans");
        let is_light = is_light_hex_color(color);

        let width = if is_mikrotrans {
            1.3
        } else if is_non_brt {
            1.5
        } else if is_rail {
            3.0
        } else {
            2.0
        };
        let opacity = if is_light {
            if is_non_brt { 0.55 } else { 0.65 }
        } else if is_mikrotrans {
            0.34
        } else if is_non_brt {
            0.26
        } else if is_rail {
            0.42
        } else {
            0.28
        };

        let shape_opt = shapes_map
            .get(k)
            .or_else(|| shapes_map.get(&format!("{lid}|0")));

        let line_strings: Vec<Vec<[f64; 2]>> = if let Some(s) = shape_opt.filter(|s| s.len() >= 2) {
            vec![s.iter().map(|pt| [pt[1], pt[0]]).collect()]
        } else {
            let mut chains = Vec::new();
            let mut coords: Vec<[f64; 2]> = Vec::new();
            let mut prev_v: Option<&str> = None;
            if let Some(edges) = ride_by_line_dir.get(k) {
                for e in edges {
                    let s1 = stop_by_id.get(&e.u).map(|&idx| &stops[idx]);
                    let s2 = stop_by_id.get(&e.v).map(|&idx| &stops[idx]);
                    if let (Some(s1), Some(s2)) = (s1, s2) {
                        if prev_v == Some(e.u.as_str()) && !coords.is_empty() {
                            coords.push([s2.lon, s2.lat]);
                        } else {
                            if coords.len() >= 2 {
                                chains.push(coords);
                            }
                            coords = vec![[s1.lon, s1.lat], [s2.lon, s2.lat]];
                        }
                        prev_v = Some(e.v.as_str());
                    }
                }
            }
            if coords.len() >= 2 {
                chains.push(coords);
            }
            chains
        };

        for ls in line_strings {
            let feat = json!({
                "type": "Feature",
                "properties": {
                    "line_id": lid,
                    "name": line.map(|l| l.name.as_str()).unwrap_or(lid),
                    "mode": mode,
                    "color": color,
                    "is_light": is_light,
                    "width": width,
                    "opacity": opacity,
                },
                "geometry": {
                    "type": "LineString",
                    "coordinates": ls,
                }
            });
            if is_mikrotrans {
                mikrotrans_features.push(feat);
            } else if is_non_brt {
                non_brt_features.push(feat);
            } else if is_rail {
                rail_features.push(feat);
            } else {
                brt_features.push(feat);
            }
        }
    }

    let stop_features: Vec<serde_json::Value> = stops
        .iter()
        .map(|s| {
            let st = s.stop_type.as_deref().unwrap_or("brt");
            let is_rail = st == "rail";
            let is_non_brt = st == "non_brt";
            let is_mikrotrans = st == "mikrotrans";

            let mut stop_hex = if is_mikrotrans {
                "#00609C"
            } else if is_non_brt {
                "#4CAC67"
            } else {
                "#2F489C"
            };
            if !is_rail {
                let serving: Vec<&Line> = s
                    .lines
                    .iter()
                    .filter_map(|lid| line_by_id.get(lid).map(|&i| &lines[i]))
                    .collect();
                let picked = if is_mikrotrans {
                    serving
                        .iter()
                        .copied()
                        .find(|l| l.mode == "mikrotrans")
                        .or_else(|| serving.first().copied())
                } else if is_non_brt {
                    serving
                        .iter()
                        .copied()
                        .find(|l| l.service_type.as_deref() == Some("transjabodetabek"))
                        .or_else(|| serving.first().copied())
                } else {
                    serving
                        .iter()
                        .copied()
                        .find(|l| l.mode == "tj")
                        .or_else(|| serving.first().copied())
                };
                if let Some(p) = picked {
                    stop_hex = p.color.as_str();
                }
            } else {
                stop_hex = "#FFFFFF";
            }

            let light = is_light_hex_color(stop_hex);
            let stroke_hex = if is_rail || light { "#0f172a" } else { stop_hex };

            json!({
                "type": "Feature",
                "properties": {
                    "id": s.id,
                    "name": s.name,
                    "mode": s.mode,
                    "stop_type": st,
                    "fill_color": stop_hex,
                    "stroke_color": stroke_hex,
                    "radius": if is_rail { 4.5 } else if is_mikrotrans { 2.4 } else if is_non_brt { 2.8 } else { 3.4 },
                    "stroke_width": if is_rail || light { 1.5 } else { 1.2 },
                },
                "geometry": {
                    "type": "Point",
                    "coordinates": [s.lon, s.lat],
                }
            })
        })
        .collect();

    let poi_features: Vec<serde_json::Value> = pois
        .iter()
        .map(|p| {
            json!({
                "type": "Feature",
                "properties": {
                    "id": p.poi.id,
                    "name": p.poi.name,
                    "category": p.poi.category,
                },
                "geometry": {
                    "type": "Point",
                    "coordinates": [p.poi.lon, p.poi.lat],
                }
            })
        })
        .collect();

    let wrap = |feats: Vec<serde_json::Value>| -> PrecompressedLayer {
        let s = json!({
            "type": "FeatureCollection",
            "features": feats
        })
        .to_string();
        PrecompressedLayer::from_string(s)
    };

    NetworkGeoJsonCache {
        rail: wrap(rail_features),
        brt: wrap(brt_features),
        non_brt: wrap(non_brt_features),
        mikrotrans: wrap(mikrotrans_features),
        stops: wrap(stop_features),
        pois: wrap(poi_features),
    }
}
