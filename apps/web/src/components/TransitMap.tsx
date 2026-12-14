"use client";

import React, { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Layers } from "lucide-react";
import { fetchNetworkLayer } from "@/lib/api";
import { buildCleanVectorStyle, buildOsmRasterStyle } from "@/lib/map-style";
import { formatDistance, formatModeLabel, isLightHexColor } from "@/lib/format";
import type {
  GeoPoint,
  ItineraryStep,
  RecommendationItem,
  RouteOption,
  StreetSegmentResult,
} from "@/lib/types";

interface TransitMapProps {
  origin: GeoPoint | null;
  dest: GeoPoint | null;
  pickMode: "origin" | "dest" | null;
  activeRoute: RouteOption | null;
  streetSegments: Record<string, StreetSegmentResult | null>;
  streetLoading: boolean;
  streetError: string | null;
  selectedPoi: RecommendationItem | null;
  itinerarySteps: ItineraryStep[];
  mobileActive: boolean;
  hudExpanded: boolean;
  onMapPick: (mode: "origin" | "dest", lat: number, lon: number) => void;
  onCustomPinMoved: (which: "origin" | "dest", lat: number, lon: number) => void;
  onStopSelectAsPoint: (which: "origin" | "dest", pt: GeoPoint) => void;
}

const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

export default function TransitMap({
  origin,
  dest,
  pickMode,
  activeRoute,
  streetSegments,
  streetLoading,
  streetError,
  selectedPoi,
  itinerarySteps,
  mobileActive,
  hudExpanded,
  onMapPick,
  onCustomPinMoved,
  onStopSelectAsPoint,
}: TransitMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleLoadedRef = useRef(false);
  const prevBasemapRef = useRef<boolean | null>(null);
  const cleanStyleRef = useRef<Record<string, unknown> | null>(null);
  const pickModeRef = useRef(pickMode);
  pickModeRef.current = pickMode;
  const hudExpandedRef = useRef(hudExpanded);
  hudExpandedRef.current = hudExpanded;

  const [showLines, setShowLines] = useState(true);
  const [showNonBrt, setShowNonBrt] = useState(false);
  const [showMikrotrans, setShowMikrotrans] = useState(false);
  const [showStops, setShowStops] = useState(false);
  const [useOsmBasemap, setUseOsmBasemap] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [styleReadySeq, setStyleReadySeq] = useState(0);

  const layerCacheRef = useRef<Record<string, GeoJSON.FeatureCollection>>({});
  const abMarkersRef = useRef<{ origin?: maplibregl.Marker; dest?: maplibregl.Marker }>({});
  const poiMarkersRef = useRef<maplibregl.Marker[]>([]);
  const popupRef = useRef<maplibregl.Popup | null>(null);

  const onMapPickRef = useRef(onMapPick);
  onMapPickRef.current = onMapPick;
  const onPinMovedRef = useRef(onCustomPinMoved);
  onPinMovedRef.current = onCustomPinMoved;
  const onStopPointRef = useRef(onStopSelectAsPoint);
  onStopPointRef.current = onStopSelectAsPoint;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    let cancelled = false;
    const container = containerRef.current;

    const mountMap = (initialStyle: maplibregl.StyleSpecification) => {
      if (cancelled || mapRef.current) return;
      const map = new maplibregl.Map({
        container,
        style: initialStyle,
        center: [106.8456, -6.2088],
        zoom: 12,
        maxZoom: 20,
        attributionControl: false,
        canvasContextAttributes: { preserveDrawingBuffer: true },
      });

      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
      mapRef.current = map;

      const handleStyleLoad = () => {
        if (!cancelled) {
          styleLoadedRef.current = true;
          setStyleReadySeq((n) => n + 1);
        }
      };
      map.on("load", handleStyleLoad);
      map.on("style.load", handleStyleLoad);

      map.on("click", (ev) => {
        if (!pickModeRef.current) return;
        const mode = pickModeRef.current;
        onMapPickRef.current(mode, ev.lngLat.lat, ev.lngLat.lng);
      });
    };

    const controller = new AbortController();
    const fallbackTimer = setTimeout(() => controller.abort(), 4500);

    fetch("https://tiles.openfreemap.org/styles/positron", { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((raw) => {
        clearTimeout(fallbackTimer);
        if (cancelled) return;
        const tuned = buildCleanVectorStyle(raw);
        cleanStyleRef.current = tuned;
        mountMap(
          (useOsmBasemap ? buildOsmRasterStyle() : tuned) as maplibregl.StyleSpecification
        );
      })
      .catch(() => {
        clearTimeout(fallbackTimer);
        if (cancelled) return;
        mountMap(buildOsmRasterStyle() as maplibregl.StyleSpecification);
      });

    return () => {
      cancelled = true;
      clearTimeout(fallbackTimer);
      controller.abort();
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (mobileActive && mapRef.current) {
      const id = setTimeout(() => mapRef.current?.resize(), 60);
      return () => clearTimeout(id);
    }
  }, [mobileActive]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = pickMode ? "crosshair" : "";
  }, [pickMode, styleReadySeq]);

  useEffect(() => {
    if (prevBasemapRef.current === null) {
      prevBasemapRef.current = useOsmBasemap;
      return;
    }
    if (prevBasemapRef.current === useOsmBasemap) return;
    prevBasemapRef.current = useOsmBasemap;

    const map = mapRef.current;
    if (!map) return;
    styleLoadedRef.current = false;
    if (useOsmBasemap) {
      map.setStyle(buildOsmRasterStyle() as maplibregl.StyleSpecification);
    } else if (cleanStyleRef.current) {
      map.setStyle(cleanStyleRef.current as maplibregl.StyleSpecification);
    }
  }, [useOsmBasemap]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current || styleReadySeq === 0) return;

    const ensureSource = (id: string) => {
      if (!map.getSource(id)) {
        map.addSource(id, { type: "geojson", data: EMPTY_FC });
      }
    };

    ensureSource("jtg-net-rail");
    ensureSource("jtg-net-brt");
    ensureSource("jtg-net-non-brt");
    ensureSource("jtg-net-mikrotrans");
    ensureSource("jtg-net-stops");
    ensureSource("jtg-route-transit");
    ensureSource("jtg-route-street");
    ensureSource("jtg-route-nodes");

    if (!map.getLayer("jtg-net-mikrotrans-line")) {
      map.addLayer({
        id: "jtg-net-mikrotrans-line",
        type: "line",
        source: "jtg-net-mikrotrans",
        layout: { "line-join": "round", "line-cap": "round", visibility: "none" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": 1.3,
          "line-opacity": ["get", "opacity"],
        },
      });
    }

    if (!map.getLayer("jtg-net-non-brt-line")) {
      map.addLayer({
        id: "jtg-net-non-brt-line",
        type: "line",
        source: "jtg-net-non-brt",
        layout: { "line-join": "round", "line-cap": "round", visibility: "none" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": 1.5,
          "line-opacity": ["get", "opacity"],
        },
      });
    }

    if (!map.getLayer("jtg-net-brt-line")) {
      map.addLayer({
        id: "jtg-net-brt-line",
        type: "line",
        source: "jtg-net-brt",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": 2.0,
          "line-opacity": ["get", "opacity"],
        },
      });
    }

    if (!map.getLayer("jtg-net-rail-line")) {
      map.addLayer({
        id: "jtg-net-rail-line",
        type: "line",
        source: "jtg-net-rail",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": 3.0,
          "line-opacity": ["get", "opacity"],
        },
      });
    }

    if (!map.getLayer("jtg-net-stops-circle")) {
      map.addLayer({
        id: "jtg-net-stops-circle",
        type: "circle",
        source: "jtg-net-stops",
        layout: { visibility: "none" },
        paint: {
          "circle-radius": ["get", "radius"],
          "circle-color": ["get", "fill_color"],
          "circle-stroke-color": ["get", "stroke_color"],
          "circle-stroke-width": ["get", "stroke_width"],
          "circle-opacity": 0.92,
        },
      });

      map.on("click", "jtg-net-stops-circle", (e) => {
        if (pickModeRef.current) return;
        const feat = e.features?.[0];
        if (!feat || feat.geometry.type !== "Point") return;
        const props = feat.properties as Record<string, string>;
        const coords = feat.geometry.coordinates as [number, number];

        const wrap = document.createElement("div");
        const title = document.createElement("strong");
        title.textContent = props.name;
        const sub = document.createElement("div");
        sub.className = "text-xs text-slate-600 mb-2";
        const typeLabel =
          props.stop_type === "rail"
            ? "Stasiun Rel"
            : props.stop_type === "mikrotrans"
            ? "Pemberhentian JakLingko"
            : props.stop_type === "non_brt"
            ? "Bus Stop Non-BRT"
            : "Halte BRT";
        sub.textContent = `${formatModeLabel(props.mode)} · ${typeLabel}`;

        const btnRow = document.createElement("div");
        btnRow.className = "flex gap-1.5";
        const btnA = document.createElement("button");
        btnA.type = "button";
        btnA.textContent = "Asal (A)";
        btnA.className =
          "px-2.5 py-1 rounded bg-[#0284c7] text-white text-xs font-bold cursor-pointer";
        btnA.onclick = () => {
          onStopPointRef.current("origin", {
            label: `${props.name} (${formatModeLabel(props.mode)})`,
            lat: coords[1],
            lon: coords[0],
            stop_id: props.id,
          });
          popupRef.current?.remove();
        };

        const btnB = document.createElement("button");
        btnB.type = "button";
        btnB.textContent = "Tujuan (B)";
        btnB.className =
          "px-2.5 py-1 rounded bg-[#e11d48] text-white text-xs font-bold cursor-pointer";
        btnB.onclick = () => {
          onStopPointRef.current("dest", {
            label: `${props.name} (${formatModeLabel(props.mode)})`,
            lat: coords[1],
            lon: coords[0],
            stop_id: props.id,
          });
          popupRef.current?.remove();
        };

        btnRow.append(btnA, btnB);
        wrap.append(title, sub, btnRow);

        popupRef.current?.remove();
        popupRef.current = new maplibregl.Popup({ offset: 10 })
          .setLngLat(coords)
          .setDOMContent(wrap)
          .addTo(map);
      });

      map.on("mouseenter", "jtg-net-stops-circle", () => {
        if (!pickModeRef.current) map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "jtg-net-stops-circle", () => {
        map.getCanvas().style.cursor = pickModeRef.current ? "crosshair" : "";
      });
    }

    if (!map.getLayer("jtg-route-transit-casing")) {
      map.addLayer({
        id: "jtg-route-transit-casing",
        type: "line",
        source: "jtg-route-transit",
        filter: ["==", ["get", "is_light"], true],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#0f172a",
          "line-width": 8,
          "line-opacity": 0.78,
        },
      });
    }

    if (!map.getLayer("jtg-route-transit-line")) {
      map.addLayer({
        id: "jtg-route-transit-line",
        type: "line",
        source: "jtg-route-transit",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": 5.5,
          "line-opacity": 0.96,
        },
      });
    }

    if (!map.getLayer("jtg-route-street-line")) {
      map.addLayer({
        id: "jtg-route-street-line",
        type: "line",
        source: "jtg-route-street",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": 4.2,
          "line-dasharray": [2, 1.8],
          "line-opacity": 0.95,
        },
      });
    }

    if (!map.getLayer("jtg-route-nodes-circle")) {
      map.addLayer({
        id: "jtg-route-nodes-circle",
        type: "circle",
        source: "jtg-route-nodes",
        paint: {
          "circle-radius": 5,
          "circle-color": ["get", "fill"],
          "circle-stroke-color": ["get", "stroke"],
          "circle-stroke-width": 2.2,
        },
      });
    }
  }, [styleReadySeq]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current || styleReadySeq === 0) return;

    const loadAndSet = async (
      layerKey: "rail" | "brt" | "non_brt" | "mikrotrans" | "stops",
      sourceId: string,
      layerId: string,
      visible: boolean
    ) => {
      if (map.getLayer(layerId)) {
        map.setLayoutProperty(layerId, "visibility", visible ? "visible" : "none");
      }
      if (!visible) return;
      if (!layerCacheRef.current[layerKey]) {
        try {
          layerCacheRef.current[layerKey] = await fetchNetworkLayer(layerKey);
        } catch {
          return;
        }
      }
      const src = map.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(layerCacheRef.current[layerKey]);
      }
    };

    loadAndSet("rail", "jtg-net-rail", "jtg-net-rail-line", showLines);
    loadAndSet("brt", "jtg-net-brt", "jtg-net-brt-line", showLines);
    loadAndSet("non_brt", "jtg-net-non-brt", "jtg-net-non-brt-line", showNonBrt);
    loadAndSet("mikrotrans", "jtg-net-mikrotrans", "jtg-net-mikrotrans-line", showMikrotrans);
    loadAndSet("stops", "jtg-net-stops", "jtg-net-stops-circle", showStops);
  }, [showLines, showNonBrt, showMikrotrans, showStops, styleReadySeq]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current || !map.getLayer("jtg-net-stops-circle")) return;
    const clauses: maplibregl.ExpressionSpecification[] = [
      ["!", ["in", ["get", "stop_type"], ["literal", ["non_brt", "mikrotrans"]]]],
    ];
    if (showNonBrt) {
      clauses.push(["all", ["==", ["get", "stop_type"], "non_brt"], [">=", ["zoom"], 15]]);
    }
    if (showMikrotrans) {
      clauses.push(["all", ["==", ["get", "stop_type"], "mikrotrans"], [">=", ["zoom"], 15]]);
    }
    map.setFilter("jtg-net-stops-circle", ["any", ...clauses]);
  }, [showNonBrt, showMikrotrans, styleReadySeq]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const syncPin = (which: "origin" | "dest", pt: GeoPoint | null) => {
      if (abMarkersRef.current[which]) {
        abMarkersRef.current[which]!.remove();
        delete abMarkersRef.current[which];
      }
      if (!pt) return;

      const el = document.createElement("div");
      const bg = which === "origin" ? "#0284c7" : "#e11d48";
      const letter = which === "origin" ? "A" : "B";
      el.style.cssText = `background:${bg};color:#fff;border:2.5px solid #fff;border-radius:6px;width:28px;height:28px;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:13px;box-shadow:0 3px 10px rgba(15,23,42,.38);cursor:grab;`;
      el.textContent = letter;
      el.title = `${which === "origin" ? "Asal (A)" : "Tujuan (B)"}: ${pt.label} (geser untuk ubah)`;

      const marker = new maplibregl.Marker({ element: el, draggable: true })
        .setLngLat([pt.lon, pt.lat])
        .addTo(map);
      marker.on("dragend", () => {
        const ll = marker.getLngLat();
        onPinMovedRef.current(which, ll.lat, ll.lng);
      });
      abMarkersRef.current[which] = marker;
    };

    syncPin("origin", origin);
    syncPin("dest", dest);

    if (origin && !dest && !activeRoute && !selectedPoi && itinerarySteps.length === 0) {
      map.flyTo({ center: [origin.lon, origin.lat], zoom: Math.max(map.getZoom(), 14) });
    }
  }, [origin, dest, activeRoute, selectedPoi, itinerarySteps.length]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current || styleReadySeq === 0) return;

    const transitSrc = map.getSource("jtg-route-transit") as maplibregl.GeoJSONSource | undefined;
    const streetSrc = map.getSource("jtg-route-street") as maplibregl.GeoJSONSource | undefined;
    const nodesSrc = map.getSource("jtg-route-nodes") as maplibregl.GeoJSONSource | undefined;
    if (!transitSrc || !streetSrc || !nodesSrc) return;

    poiMarkersRef.current.forEach((m) => m.remove());
    poiMarkersRef.current = [];

    const transitFeatures: GeoJSON.Feature[] = [];
    const streetFeatures: GeoJSON.Feature[] = [];
    const nodeFeatures: GeoJSON.Feature[] = [];
    const bounds = new maplibregl.LngLatBounds();
    let hasBounds = false;

    const extendCoord = (lngLat: [number, number]) => {
      bounds.extend(lngLat);
      hasBounds = true;
    };

    const pushTransitLegs = (legs: RouteOption["transit_route"]["legs"]) => {
      const seenNode = new Set<string>();
      for (const leg of legs) {
        if (leg.kind !== "ride") continue;
        const coords =
          leg.geometry && leg.geometry.length >= 2
            ? leg.geometry
            : leg.coords.map((pt) => [pt[1], pt[0]] as [number, number]);
        if (coords.length < 2) continue;
        const color = leg.color || "#0284c7";
        transitFeatures.push({
          type: "Feature",
          properties: {
            color,
            is_light: isLightHexColor(color),
            label: `${leg.display_line_name || leg.line_name}: ${leg.from_name} → ${leg.to_name}`,
          },
          geometry: { type: "LineString", coordinates: coords },
        });
        coords.forEach(extendCoord);

        const endpoints: [string, [number, number]][] = [
          [leg.from_stop_id, coords[0]],
          [leg.to_stop_id, coords[coords.length - 1]],
        ];
        for (const [sid, pt] of endpoints) {
          if (seenNode.has(sid)) continue;
          seenNode.add(sid);
          const light = isLightHexColor(color);
          nodeFeatures.push({
            type: "Feature",
            properties: {
              fill: light ? color : "#ffffff",
              stroke: light ? "#0f172a" : color,
            },
            geometry: { type: "Point", coordinates: pt },
          });
        }
      }
    };

    const pushResolvedStreets = () => {
      Object.entries(streetSegments).forEach(([slot, seg]) => {
        if (!seg || !seg.geometry || seg.geometry.length < 2) return;
        const isOjol = seg.source === "osrm_car" || slot.includes("ojol");
        const isSkybridge = seg.source === "curated_skybridge";
        streetFeatures.push({
          type: "Feature",
          properties: {
            slot,
            color: isOjol ? "#e11d48" : isSkybridge ? "#0284c7" : "#d97706",
            desc: `${formatDistance(seg.distance_m)} (${Math.round(seg.duration_min)} mnt)`,
          },
          geometry: { type: "LineString", coordinates: seg.geometry },
        });
        seg.geometry.forEach(extendCoord);
      });
    };

    if (itinerarySteps.length > 0) {
      for (const st of itinerarySteps) {
        pushTransitLegs(st.leg_route.legs);
        const el = document.createElement("div");
        el.style.cssText =
          "background:#0f172a;color:#38bdf8;border:2px solid #fff;border-radius:6px;width:26px;height:26px;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:12px;box-shadow:0 2px 8px rgba(15,23,42,.35);";
        el.textContent = String(st.step);
        const m = new maplibregl.Marker({ element: el })
          .setLngLat([st.item.poi.lon, st.item.poi.lat])
          .setPopup(
            new maplibregl.Popup({ offset: 12 }).setHTML(
              `<strong>#${st.step} ${st.item.poi.name}</strong><br>${st.leg_description}`
            )
          )
          .addTo(map);
        poiMarkersRef.current.push(m);
        extendCoord([st.item.poi.lon, st.item.poi.lat]);
      }
      pushResolvedStreets();
    } else if (selectedPoi) {
      pushTransitLegs(selectedPoi.route.legs);
      pushResolvedStreets();
      const el = document.createElement("div");
      el.style.cssText =
        "background:#38bdf8;color:#0f172a;border:2.5px solid #0f172a;border-radius:6px;width:18px;height:18px;box-shadow:0 2px 8px rgba(15,23,42,.3);";
      const m = new maplibregl.Marker({ element: el })
        .setLngLat([selectedPoi.poi.lon, selectedPoi.poi.lat])
        .setPopup(
          new maplibregl.Popup({ offset: 12 }).setHTML(
            `<strong>${selectedPoi.poi.name}</strong><br>${selectedPoi.route_text}`
          )
        )
        .addTo(map);
      m.togglePopup();
      poiMarkersRef.current.push(m);
      extendCoord([selectedPoi.poi.lon, selectedPoi.poi.lat]);
    } else if (activeRoute) {
      if (origin) extendCoord([origin.lon, origin.lat]);
      if (dest) extendCoord([dest.lon, dest.lat]);
      if (!activeRoute.direct_walk_only && !activeRoute.direct_ojol_only) {
        pushTransitLegs(activeRoute.transit_route.legs);
      }
      pushResolvedStreets();
    }

    transitSrc.setData({ type: "FeatureCollection", features: transitFeatures });
    streetSrc.setData({ type: "FeatureCollection", features: streetFeatures });
    nodesSrc.setData({ type: "FeatureCollection", features: nodeFeatures });

    if (hasBounds) {
      const isDesktop = typeof window !== "undefined" && window.innerWidth >= 768;
      map.fitBounds(bounds, {
        padding: {
          top: isDesktop ? 92 : 120,
          bottom: 72,
          left: isDesktop && hudExpandedRef.current ? 444 : 48,
          right: 52,
        },
        maxZoom: activeRoute?.direct_walk_only ? 16 : 15,
        duration: 450,
      });
    }
  }, [activeRoute, streetSegments, selectedPoi, itinerarySteps, origin, dest, styleReadySeq]);

  return (
    <div className="relative w-full h-full bg-hud-ground">
      <div ref={containerRef} className="w-full h-full" />

      {pickMode && (
        <div
          role="status"
          className="fixed top-[76px] md:left-[444px] left-3 right-3 md:right-auto z-20 px-3.5 py-2 hud-chamfer bg-hud-navy text-hud-cyan-bright text-xs font-bold shadow-lg"
        >
          {pickMode === "origin"
            ? "Mode Pin Asal (A) aktif — klik titik alamat di peta (Esc untuk batal)"
            : "Mode Pin Tujuan (B) aktif — klik titik alamat di peta (Esc untuk batal)"}
        </div>
      )}

      {(streetLoading || streetError) && !pickMode && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed top-[76px] md:left-[444px] left-3 z-20 px-3 py-1.5 rounded-md text-xs font-bold shadow-md border ${
            streetError
              ? "bg-rose-50 text-rose-900 border-rose-300"
              : "hud-surface text-hud-ink"
          }`}
        >
          {streetError || "Memuat jalur jalan di peta..."}
        </div>
      )}

      {/* Tactical Layers Popover */}
      <div className="fixed top-[76px] right-3 z-20">
        <button
          type="button"
          onClick={() => setLayersOpen((o) => !o)}
          className="hud-surface hud-chamfer inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-hud-ink hover:border-hud-cyan cursor-pointer"
        >
          <Layers className="w-3.5 h-3.5 text-hud-cyan" aria-hidden="true" />
          <span>Lapisan</span>
        </button>

        {layersOpen && (
          <div className="mt-1.5 w-52 hud-surface rounded-md p-2.5 space-y-2 text-xs font-medium text-hud-ink">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showLines}
                onChange={(e) => setShowLines(e.target.checked)}
                className="accent-sky-600"
              />
              <span>Jalur Rel &amp; BRT</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showNonBrt}
                onChange={(e) => setShowNonBrt(e.target.checked)}
                className="accent-sky-600"
              />
              <span>Non-BRT &amp; Transjabo</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showMikrotrans}
                onChange={(e) => setShowMikrotrans(e.target.checked)}
                className="accent-sky-600"
              />
              <span>JakLingko (Mikrotrans)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showStops}
                onChange={(e) => setShowStops(e.target.checked)}
                className="accent-sky-600"
              />
              <span>Stasiun &amp; Halte</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={useOsmBasemap}
                onChange={(e) => setUseOsmBasemap(e.target.checked)}
                className="accent-sky-600"
              />
              <span>Peta detail OSM</span>
            </label>
          </div>
        )}
      </div>

      {/* Bottom-right compact Legend + Attribution */}
      <div className="hidden md:flex flex-col items-end gap-1.5 fixed bottom-3 right-12 z-10 pointer-events-none">
        <div className="hud-surface rounded-md px-2.5 py-1.5 flex items-center gap-2.5 flex-wrap text-xs font-semibold text-hud-ink pointer-events-auto">
          <span className="inline-flex items-center gap-1">
            <i className="w-2.5 h-2.5 rounded-full bg-[#D62126]" />
            KRL
          </span>
          <span className="inline-flex items-center gap-1">
            <i className="w-2.5 h-2.5 rounded-full bg-[#E30613]" />
            MRT
          </span>
          <span className="inline-flex items-center gap-1">
            <i className="w-2.5 h-2.5 rounded-full bg-[#C2185B]" />
            LRT JKT
          </span>
          <span className="inline-flex items-center gap-1">
            <i className="w-2.5 h-2.5 rounded-full bg-[#0072BC]" />
            LRT JB
          </span>
          <span className="inline-flex items-center gap-1">
            <i className="w-2.5 h-2.5 rounded-full bg-[#2F489C]" />
            TJ BRT
          </span>
          <span className="inline-flex items-center gap-1">
            <i className="w-2.5 h-2.5 rounded-full bg-[#4CAC67]" />
            Non-BRT
          </span>
          <span className="inline-flex items-center gap-1">
            <i className="w-2.5 h-2.5 rounded-full bg-[#FFFF6D] ring-1 ring-slate-800/50" />
            Transjabo
          </span>
          <span className="inline-flex items-center gap-1">
            <i className="w-2.5 h-2.5 rounded-full bg-[#00609C]" />
            JakLingko
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-4 border-t-2 border-dashed border-[#0284c7]" />
            Skybridge/JPO
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-4 border-t-2 border-dashed border-[#d97706]" />
            Jalan/Ojol
          </span>
        </div>

        <footer className="text-xs text-hud-muted bg-white/88 backdrop-blur-sm px-2.5 py-0.5 rounded border border-hud-border pointer-events-auto">
          ©{" "}
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
          >
            OSM
          </a>{" "}
          (ODbL) ·{" "}
          <a
            href="https://openfreemap.org/"
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
          >
            OpenFreeMap
          </a>{" "}
          ·{" "}
          <a
            href="https://transjakarta.co.id/"
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
          >
            TransJakarta
          </a>{" "}
          (CC BY 4.0)
        </footer>
      </div>
    </div>
  );
}
