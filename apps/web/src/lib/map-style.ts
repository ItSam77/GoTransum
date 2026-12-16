// Tactical Anime Daylight vector basemap builder (clean ceramic roads, cel-cyan water, blueprint buildings)
export function buildCleanVectorStyle(rawStyle: Record<string, unknown>) {
  const style = JSON.parse(JSON.stringify(rawStyle || {})) as {
    layers?: Array<Record<string, unknown>>;
  };
  if (!Array.isArray(style.layers)) return style;

  const majorWidthCasing = ["interpolate", ["exponential", 1.3], ["zoom"], 10, 3, 20, 23];
  const majorWidthInner = ["interpolate", ["exponential", 1.3], ["zoom"], 10, 2, 20, 20];

  for (const layer of style.layers) {
    const paint = (layer.paint as Record<string, unknown>) || {};
    layer.paint = paint;
    switch (layer.id) {
      case "background":
        paint["background-color"] = "#eef4fa";
        break;
      case "park":
        paint["fill-color"] = "#dcf3ea";
        break;
      case "water":
        paint["fill-color"] = "#c8e6fb";
        break;
      case "building":
        layer.minzoom = 12;
        paint["fill-color"] = "#dfe9f3";
        paint["fill-outline-color"] = "#c0d1e2";
        paint["fill-opacity"] = [
          "interpolate",
          ["linear"],
          ["zoom"],
          12,
          0.45,
          14,
          0.88,
          16,
          1,
        ];
        break;
      case "highway_motorway_casing":
      case "highway_motorway_bridge_casing":
      case "tunnel_motorway_casing":
        paint["line-color"] = "#8ea4bd";
        paint["line-opacity"] = 1;
        break;
      case "highway_motorway_inner":
      case "highway_motorway_bridge_inner":
      case "tunnel_motorway_inner":
        paint["line-color"] = "#ffffff";
        break;
      case "highway_motorway_subtle":
        paint["line-color"] = "#bfd0e2";
        paint["line-width"] = ["interpolate", ["exponential", 1.4], ["zoom"], 6, 1.5, 11, 2.8];
        break;
      case "highway_major_casing":
        layer.minzoom = 10;
        paint["line-color"] = "#b4c4d6";
        paint["line-width"] = majorWidthCasing;
        break;
      case "highway_major_inner":
        layer.minzoom = 10;
        paint["line-color"] = "#ffffff";
        paint["line-width"] = majorWidthInner;
        break;
      case "highway_major_subtle":
        paint["line-color"] = "#ffffff";
        paint["line-width"] = ["interpolate", ["linear"], ["zoom"], 9, 1.2, 11, 2.2];
        break;
      case "highway_minor":
        paint["line-color"] = "#ffffff";
        paint["line-opacity"] = 0.96;
        break;
      case "highway_path":
        paint["line-color"] = "#d4e1ee";
        paint["line-opacity"] = 0.85;
        break;
      case "highway-name-major":
        layer.minzoom = 11.5;
        break;
      default:
        break;
    }
  }

  const nameField = ["coalesce", ["get", "name:id"], ["get", "name"], ["get", "name:en"]];
  const landmarkTypeFilter = [
    "any",
    [
      "match",
      ["get", "class"],
      [
        "monument",
        "museum",
        "castle",
        "attraction",
        "stadium",
        "zoo",
        "theme_park",
        "art_gallery",
        "theatre",
        "library",
        "college",
        "hospital",
        "town_hall",
        "embassy",
        "place_of_worship",
      ],
      true,
      false,
    ],
    [
      "match",
      ["get", "subclass"],
      [
        "monument",
        "memorial",
        "historic",
        "archaeological_site",
        "ruins",
        "fort",
        "castle",
        "palace",
        "museum",
        "gallery",
        "arts_centre",
        "attraction",
        "stadium",
        "sports_centre",
        "university",
        "college",
        "hospital",
        "townhall",
        "courthouse",
        "government",
        "public_building",
        "cathedral",
        "mosque",
        "temple",
        "mall",
        "department_store",
        "marketplace",
        "convention_centre",
      ],
      true,
      false,
    ],
  ];

  const landmarkLayers: Array<Record<string, unknown>> = [
    {
      id: "label_parks_major",
      type: "symbol",
      source: "openmaptiles",
      "source-layer": "park",
      minzoom: 12,
      filter: ["has", "name"],
      layout: {
        "text-field": nameField,
        "text-font": ["Noto Sans Italic"],
        "text-size": ["interpolate", ["linear"], ["zoom"], 12, 10, 16, 12],
        "text-max-width": 9,
        "text-padding": 6,
      },
      paint: {
        "text-color": "#3f6a58",
        "text-halo-color": "#ffffff",
        "text-halo-width": 1.5,
      },
    },
    {
      id: "label_landmarks_major",
      type: "symbol",
      source: "openmaptiles",
      "source-layer": "poi",
      minzoom: 12,
      filter: ["all", ["has", "name"], ["<=", ["coalesce", ["get", "rank"], 99], 8], landmarkTypeFilter],
      layout: {
        "text-field": nameField,
        "text-font": ["Noto Sans Bold"],
        "text-size": ["interpolate", ["linear"], ["zoom"], 12, 10.5, 16, 12.5],
        "text-max-width": 9,
        "text-padding": 6,
      },
      paint: {
        "text-color": "#1e293b",
        "text-halo-color": "#ffffff",
        "text-halo-width": 1.6,
      },
    },
    {
      id: "label_landmarks_detail",
      type: "symbol",
      source: "openmaptiles",
      "source-layer": "poi",
      minzoom: 14.5,
      filter: ["all", ["has", "name"], [">", ["coalesce", ["get", "rank"], 99], 8], landmarkTypeFilter],
      layout: {
        "text-field": nameField,
        "text-font": ["Noto Sans Regular"],
        "text-size": ["interpolate", ["linear"], ["zoom"], 14.5, 10, 18, 11.5],
        "text-max-width": 9,
        "text-padding": 5,
      },
      paint: {
        "text-color": "#334155",
        "text-halo-color": "#ffffff",
        "text-halo-width": 1.4,
      },
    },
    {
      id: "label_transit_major",
      type: "symbol",
      source: "openmaptiles",
      "source-layer": "poi",
      minzoom: 13,
      filter: [
        "all",
        ["has", "name"],
        [
          "any",
          ["match", ["get", "class"], ["railway", "rail", "subway"], true, false],
          ["match", ["get", "subclass"], ["station", "subway", "halt", "bus_station"], true, false],
        ],
      ],
      layout: {
        "text-field": nameField,
        "text-font": ["Noto Sans Bold"],
        "text-size": ["interpolate", ["linear"], ["zoom"], 13, 10, 16, 11.5],
        "text-max-width": 9,
        "text-padding": 5,
      },
      paint: {
        "text-color": "#0f172a",
        "text-halo-color": "#ffffff",
        "text-halo-width": 1.6,
      },
    },
  ];

  const cityIdx = style.layers.findIndex((l) => l.id === "label_city");
  if (cityIdx >= 0) {
    style.layers.splice(cityIdx, 0, ...landmarkLayers);
  } else {
    style.layers.push(...landmarkLayers);
  }

  return style;
}

export function buildCartoVoyagerRasterStyle() {
  return {
    version: 8,
    sources: {
      carto: {
        type: "raster",
        tiles: [
          "https://a.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png",
          "https://b.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png",
          "https://c.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png",
          "https://d.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png",
        ],
        tileSize: 256,
        minzoom: 0,
        maxzoom: 19,
        attribution: "© OpenStreetMap contributors, © CARTO",
      },
    },
    layers: [
      {
        id: "carto-voyager-tiles",
        type: "raster",
        source: "carto",
        minzoom: 0,
        maxzoom: 19,
      },
    ],
  };
}

export function buildOsmRasterStyle() {
  return {
    version: 8,
    sources: {
      osm: {
        type: "raster",
        tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
        tileSize: 256,
        minzoom: 0,
        maxzoom: 19,
        attribution: "© OpenStreetMap contributors",
      },
    },
    layers: [
      {
        id: "osm-tiles",
        type: "raster",
        source: "osm",
        minzoom: 0,
        maxzoom: 19,
      },
    ],
  };
}
