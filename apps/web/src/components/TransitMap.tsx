"use client";

import React, { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { ChevronDown, ChevronUp, Layers, RefreshCw, X } from "lucide-react";
import {
  fetchBanjirkuWaterLevels,
  fetchLineDetail,
  fetchNetworkLayer,
  fetchStopDetail,
} from "@/lib/api";
import {
  formatBanjirkuTrend,
  formatBanjirkuWib,
  formatStatusSiagaLabel,
  formatWaterCm,
} from "@/lib/banjirku-format";
import {
  buildCartoVoyagerRasterStyle,
  buildCleanVectorStyle,
  buildOsmRasterStyle,
} from "@/lib/map-style";
import { formatDistance, formatModeLabel, isLightHexColor } from "@/lib/format";
import type {
  BanjirkuWaterLevelProperties,
  BanjirkuWaterLevelsGeoJson,
  GeoPoint,
  LineDetailResponse,
  MapFocusSegment,
  RouteOption,
  StopCuratedConnection,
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
  boundaryWarning?: string | null;
  mobileActive: boolean;
  hudExpanded: boolean;
  detailOpen?: boolean;
  focusedSegment?: MapFocusSegment | null;
  onMapReady?: () => void;
  onMapPick: (mode: "origin" | "dest", lat: number, lon: number) => void;
  onCancelPick?: () => void;
  onCustomPinMoved: (which: "origin" | "dest", lat: number, lon: number) => void;
  onStopSelectAsPoint: (which: "origin" | "dest", pt: GeoPoint) => void;
}

const SERVICE_BOUNDS = {
  minLat: -6.68,
  maxLat: -5.98,
  minLon: 106.18,
  maxLon: 107.24,
};

const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

function haversineSpanMeters(bounds: maplibregl.LngLatBounds): number {
  const sw = bounds.getSouthWest();
  const ne = bounds.getNorthEast();
  const r = 6371000;
  const dLat = ((ne.lat - sw.lat) * Math.PI) / 180;
  const dLon = ((ne.lng - sw.lng) * Math.PI) / 180;
  const lat1 = (sw.lat * Math.PI) / 180;
  const lat2 = (ne.lat * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function LegendItemsGrid() {
  return (
    <div className="hud-surface rounded-xl px-3 py-2.5 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs font-semibold text-hud-ink shadow-lg pointer-events-auto">
      <span className="inline-flex items-center gap-1.5">
        <i className="w-2.5 h-2.5 rounded-full bg-[#D62126]" />
        KRL
      </span>
      <span className="inline-flex items-center gap-1.5">
        <i className="w-2.5 h-2.5 rounded-full bg-[#E30613]" />
        MRT
      </span>
      <span className="inline-flex items-center gap-1.5">
        <i className="w-2.5 h-2.5 rounded-full bg-[#C2185B]" />
        LRT JKT
      </span>
      <span className="inline-flex items-center gap-1.5">
        <i className="w-2.5 h-2.5 rounded-full bg-[#0072BC]" />
        LRT JB
      </span>
      <span className="inline-flex items-center gap-1.5">
        <i className="w-2.5 h-2.5 rounded-full bg-[#2F489C]" />
        TJ BRT
      </span>
      <span className="inline-flex items-center gap-1.5">
        <i className="w-2.5 h-2.5 rounded-full bg-[#4CAC67]" />
        Non-BRT
      </span>
      <span className="inline-flex items-center gap-1.5">
        <i className="w-2.5 h-2.5 rounded-full bg-[#FFFF6D] ring-1 ring-slate-800/50" />
        Transjabo
      </span>
      <span className="inline-flex items-center gap-1.5">
        <i className="w-2.5 h-2.5 rounded-full bg-[#00609C]" />
        JakLingko
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="w-4 border-t-2 border-dashed border-[#0284c7]" />
        Skybridge/JPO
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="w-4 border-t-2 border-dashed border-[#d97706]" />
        Jalan
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="w-4 border-t-2 border-dashed border-[#16a34a]" />
        Ojol
      </span>
    </div>
  );
}

function getFitPadding(
  isDetailOpen: boolean,
  isHudExpanded: boolean,
  isMobileSheetVisible: boolean,
  extraTight = false
) {
  const isDesktop = typeof window !== "undefined" && window.innerWidth >= 768;
  const pad = extraTight ? 16 : 0;
  if (isDetailOpen) {
    return isDesktop
      ? {
          top: 56 + pad,
          bottom: 64 + pad,
          left: Math.min(Math.round(window.innerWidth * 0.5), 680) + 28 + pad,
          right: 40 + pad,
        }
      : {
          top: 48 + pad,
          bottom: Math.round(window.innerHeight * 0.54) + 20 + pad,
          left: 24 + pad,
          right: 24 + pad,
        };
  }
  return isDesktop
    ? {
        top: 56 + pad,
        bottom: 64 + pad,
        left: (isHudExpanded ? 432 : 48) + pad,
        right: 52 + pad,
      }
    : isMobileSheetVisible
    ? {
        top: 112 + pad,
        bottom: Math.round(window.innerHeight * 0.4) + 68 + pad,
        left: 24 + pad,
        right: 24 + pad,
      }
    : {
        top: 56 + pad,
        bottom: 84 + pad,
        left: 24 + pad,
        right: 24 + pad,
      };
}

async function fetchStyleJson(
  url: string,
  timeoutMs = 5000
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as Record<string, unknown>;
  } finally {
    clearTimeout(timer);
  }
}

export default function TransitMap({
  origin,
  dest,
  pickMode,
  activeRoute,
  streetSegments,
  streetLoading,
  streetError,
  boundaryWarning,
  mobileActive,
  hudExpanded,
  detailOpen = false,
  focusedSegment = null,
  onMapReady,
  onMapPick,
  onCancelPick,
  onCustomPinMoved,
  onStopSelectAsPoint,
}: TransitMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleLoadedRef = useRef(false);
  const prevBasemapRef = useRef<boolean | null>(null);
  const cleanStyleRef = useRef<Record<string, unknown> | null>(null);
  const osmDetailStyleRef = useRef<Record<string, unknown> | null>(null);
  const tileErrorCountRef = useRef(0);
  const rasterFallbackActiveRef = useRef(false);
  const pickModeRef = useRef(pickMode);
  pickModeRef.current = pickMode;
  const hudExpandedRef = useRef(hudExpanded);
  hudExpandedRef.current = hudExpanded;
  const mobileActiveRef = useRef(mobileActive);
  mobileActiveRef.current = mobileActive;
  const detailOpenRef = useRef(detailOpen);
  detailOpenRef.current = detailOpen;
  const focusedSegmentRef = useRef(focusedSegment);
  focusedSegmentRef.current = focusedSegment;
  const fullRouteBoundsRef = useRef<maplibregl.LngLatBounds | null>(null);
  const hadFocusRef = useRef(false);

  const [showLines, setShowLines] = useState(true);
  const [showNonBrt, setShowNonBrt] = useState(false);
  const [showMikrotrans, setShowMikrotrans] = useState(false);
  const [showStops, setShowStops] = useState(false);
  const [showWaterLevels, setShowWaterLevels] = useState(false);
  const [waterLevelsNotice, setWaterLevelsNotice] = useState<string | null>(null);
  const [useOsmBasemap, setUseOsmBasemap] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [styleReadySeq, setStyleReadySeq] = useState(0);
  const [basemapError, setBasemapError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [isPickDragging, setIsPickDragging] = useState(false);
  const [previewLine, setPreviewLine] = useState<LineDetailResponse | null>(null);
  const [previewLineLoading, setPreviewLineLoading] = useState(false);
  const [previewAnchorStopId, setPreviewAnchorStopId] = useState<string | null>(null);

  const layerCacheRef = useRef<Record<string, GeoJSON.FeatureCollection>>({});
  const waterLevelsCacheRef = useRef<{
    data: BanjirkuWaterLevelsGeoJson;
    fetchedAt: number;
  } | null>(null);
  const waterPopupRef = useRef<maplibregl.Popup | null>(null);
  const stopDetailAbortRef = useRef<AbortController | null>(null);
  const linePreviewAbortRef = useRef<AbortController | null>(null);
  const abMarkersRef = useRef<{ origin?: maplibregl.Marker; dest?: maplibregl.Marker }>({});
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const mapReadySignaledRef = useRef(false);

  const clearLinePreview = () => {
    linePreviewAbortRef.current?.abort();
    linePreviewAbortRef.current = null;
    setPreviewLine(null);
    setPreviewAnchorStopId(null);
    setPreviewLineLoading(false);
  };

  const selectLinePreview = (lineId: string, anchorStopId?: string) => {
    linePreviewAbortRef.current?.abort();
    const controller = new AbortController();
    linePreviewAbortRef.current = controller;
    popupRef.current?.remove();
    setPreviewLineLoading(true);
    fetchLineDetail(lineId, controller.signal)
      .then((detail) => {
        if (controller.signal.aborted) return;
        setPreviewAnchorStopId(anchorStopId ?? null);
        setPreviewLine(detail);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setPreviewLine(null);
          setPreviewAnchorStopId(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setPreviewLineLoading(false);
        }
      });
  };

  const selectLinePreviewRef = useRef(selectLinePreview);
  selectLinePreviewRef.current = selectLinePreview;
  const clearLinePreviewRef = useRef(clearLinePreview);
  clearLinePreviewRef.current = clearLinePreview;

  const onMapPickRef = useRef(onMapPick);
  onMapPickRef.current = onMapPick;
  const onPinMovedRef = useRef(onCustomPinMoved);
  onPinMovedRef.current = onCustomPinMoved;
  const onStopPointRef = useRef(onStopSelectAsPoint);
  onStopPointRef.current = onStopSelectAsPoint;
  const onMapReadyRef = useRef(onMapReady);
  onMapReadyRef.current = onMapReady;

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
          tileErrorCountRef.current = 0;
          setBasemapError(null);
          setStyleReadySeq((n) => n + 1);
          if (!mapReadySignaledRef.current) {
            mapReadySignaledRef.current = true;
            onMapReadyRef.current?.();
          }
        }
      };
      map.on("load", handleStyleLoad);
      map.on("style.load", handleStyleLoad);

      map.on("error", (ev) => {
        if (cancelled) return;
        const msg = String((ev as { error?: { message?: string } })?.error?.message || "");
        if (/AbortError/i.test(msg)) return;
        tileErrorCountRef.current += 1;
        if (tileErrorCountRef.current >= 3) {
          if (!rasterFallbackActiveRef.current) {
            rasterFallbackActiveRef.current = true;
            tileErrorCountRef.current = 0;
            styleLoadedRef.current = false;
            map.setStyle(buildCartoVoyagerRasterStyle() as maplibregl.StyleSpecification, {
              diff: false,
            });
          } else {
            setBasemapError(
              "Gagal memuat peta dasar (periksa koneksi internet / DNS lalu klik Muat ulang)."
            );
          }
        }
      });

      map.on("click", (ev) => {
        if (!pickModeRef.current) return;
        if (typeof window !== "undefined" && window.innerWidth < 768) return;
        const mode = pickModeRef.current;
        onMapPickRef.current(mode, ev.lngLat.lat, ev.lngLat.lng);
      });

      map.on("movestart", () => {
        if (pickModeRef.current) setIsPickDragging(true);
      });

      map.on("moveend", () => {
        setIsPickDragging(false);
      });
    };

    const loadInitialStyle = async () => {
      try {
        if (useOsmBasemap) {
          const lib = await fetchStyleJson("https://tiles.openfreemap.org/styles/liberty", 3000);
          if (cancelled) return;
          osmDetailStyleRef.current = lib;
          rasterFallbackActiveRef.current = false;
          mountMap(lib as maplibregl.StyleSpecification);
          return;
        }
        const raw = await fetchStyleJson("https://tiles.openfreemap.org/styles/positron", 3000);
        if (cancelled) return;
        const tuned = buildCleanVectorStyle(raw);
        cleanStyleRef.current = tuned;
        rasterFallbackActiveRef.current = false;
        mountMap(tuned as maplibregl.StyleSpecification);
      } catch {
        if (cancelled) return;
        rasterFallbackActiveRef.current = true;
        mountMap(buildCartoVoyagerRasterStyle() as maplibregl.StyleSpecification);
      }
    };

    loadInitialStyle();

    return () => {
      cancelled = true;
      stopDetailAbortRef.current?.abort();
      linePreviewAbortRef.current?.abort();
      prevBasemapRef.current = null;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retryNonce]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const id = setTimeout(() => {
      map.resize();
      if (
        typeof window !== "undefined" &&
        window.innerWidth < 768 &&
        fullRouteBoundsRef.current &&
        !focusedSegmentRef.current
      ) {
        map.fitBounds(fullRouteBoundsRef.current, {
          padding: getFitPadding(
            detailOpenRef.current,
            hudExpandedRef.current,
            hudExpandedRef.current && !mobileActiveRef.current,
            false
          ),
          maxZoom: activeRoute?.direct_walk_only ? 16 : 15,
          duration: 350,
        });
      }
    }, 60);
    return () => clearTimeout(id);
  }, [mobileActive, hudExpanded, activeRoute]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = pickMode ? "crosshair" : "";
    if (!pickMode) {
      setIsPickDragging(false);
    }
  }, [pickMode, styleReadySeq]);

  const handleConfirmCenterPin = () => {
    if (!pickMode) return;
    const map = mapRef.current;
    if (!map) return;
    const center = map.getCenter();
    onMapPickRef.current(pickMode, center.lat, center.lng);
  };

  useEffect(() => {
    if (prevBasemapRef.current === null) {
      prevBasemapRef.current = useOsmBasemap;
      return;
    }
    if (prevBasemapRef.current === useOsmBasemap) return;
    prevBasemapRef.current = useOsmBasemap;

    const map = mapRef.current;
    if (!map) return;

    let cancelled = false;
    styleLoadedRef.current = false;
    tileErrorCountRef.current = 0;

    const applyTargetStyle = async () => {
      if (useOsmBasemap) {
        if (osmDetailStyleRef.current) {
          rasterFallbackActiveRef.current = false;
          map.setStyle(osmDetailStyleRef.current as maplibregl.StyleSpecification, {
            diff: false,
          });
          return;
        }
        try {
          const lib = await fetchStyleJson("https://tiles.openfreemap.org/styles/liberty", 5000);
          if (cancelled || !mapRef.current) return;
          osmDetailStyleRef.current = lib;
          rasterFallbackActiveRef.current = false;
          map.setStyle(lib as maplibregl.StyleSpecification, { diff: false });
        } catch {
          if (cancelled || !mapRef.current) return;
          rasterFallbackActiveRef.current = true;
          map.setStyle(buildCartoVoyagerRasterStyle() as maplibregl.StyleSpecification, {
            diff: false,
          });
        }
        return;
      }

      if (cleanStyleRef.current) {
        rasterFallbackActiveRef.current = false;
        map.setStyle(cleanStyleRef.current as maplibregl.StyleSpecification, { diff: false });
        return;
      }

      try {
        const raw = await fetchStyleJson("https://tiles.openfreemap.org/styles/positron", 5000);
        if (cancelled || !mapRef.current) return;
        const tuned = buildCleanVectorStyle(raw);
        cleanStyleRef.current = tuned;
        rasterFallbackActiveRef.current = false;
        map.setStyle(tuned as maplibregl.StyleSpecification, { diff: false });
      } catch {
        if (cancelled || !mapRef.current) return;
        rasterFallbackActiveRef.current = true;
        map.setStyle(buildCartoVoyagerRasterStyle() as maplibregl.StyleSpecification, {
          diff: false,
        });
      }
    };

    applyTargetStyle();
    return () => {
      cancelled = true;
    };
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
    ensureSource("jtg-line-preview-path");
    ensureSource("jtg-line-preview-stops");
    ensureSource("banjirku-tma");
    ensureSource("jtg-route-transit");
    ensureSource("jtg-route-street");
    ensureSource("jtg-route-nodes");
    ensureSource("jtg-focus-segment");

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

    const openStopPopup = (
      props: Record<string, string>,
      coords: [number, number]
    ) => {
      const wrap = document.createElement("div");
      wrap.className = "space-y-1.5 w-[256px] max-w-[78vw] text-slate-800";

      const title = document.createElement("strong");
      title.className = "block text-[13px] font-bold text-slate-900 leading-snug";
      title.textContent = props.name;

      const sub = document.createElement("div");
      sub.className = "text-[11px] text-slate-600";
      const typeLabel =
        props.stop_type === "rail"
          ? "Stasiun Rel"
          : props.stop_type === "mikrotrans"
          ? "Pemberhentian JakLingko"
          : props.stop_type === "non_brt"
          ? "Bus Stop Non-BRT"
          : "Halte BRT";
      sub.textContent = `${formatModeLabel(props.mode)} · ${typeLabel}`;

      const detailBox = document.createElement("div");
      detailBox.className = "text-[11px] text-slate-500 pt-1.5 border-t border-slate-200";
      detailBox.textContent = "Memuat rute layanan...";

      const btnRow = document.createElement("div");
      btnRow.className = "flex gap-1.5 pt-1";
      const btnA = document.createElement("button");
      btnA.type = "button";
      btnA.textContent = "Asal (A)";
      btnA.className =
        "flex-1 px-2.5 py-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-bold cursor-pointer transition-colors";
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
        "flex-1 px-2.5 py-1.5 rounded-lg bg-[#e11d48] hover:bg-[#be123c] text-white text-xs font-bold cursor-pointer transition-colors";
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
      wrap.append(title, sub, detailBox, btnRow);

      popupRef.current?.remove();
      waterPopupRef.current?.remove();
      popupRef.current = new maplibregl.Popup({ offset: 10, maxWidth: "300px" })
        .setLngLat(coords)
        .setDOMContent(wrap)
        .addTo(map);

      stopDetailAbortRef.current?.abort();
      const controller = new AbortController();
      stopDetailAbortRef.current = controller;

      const formatConnType = (conn: StopCuratedConnection): string => {
        if (conn.connector_type === "paid_jpo" && !conn.tap_out_required) {
          return "JPO BRT · Tanpa tap ulang";
        }
        if (conn.connector_type === "skybridge") {
          return "Skybridge · Tap out & tap in";
        }
        if (conn.connector_type === "tunnel") {
          return "Terowongan · Tap out & tap in";
        }
        if (conn.connector_type === "underground") {
          return "Akses Bawah Tanah · Tap out & tap in";
        }
        if (conn.connector_type === "jpo") {
          return "JPO · Tap out & tap in";
        }
        return conn.tap_out_required ? "Terhubung · Tap out & tap in" : "Terhubung";
      };

      fetchStopDetail(props.id, controller.signal)
        .then((detail) => {
          if (controller.signal.aborted) return;
          detailBox.replaceChildren();

          if (detail.lines.length > 0) {
            const heading = document.createElement("div");
            heading.className = "text-[11px] font-bold text-slate-700 mb-1.5";
            heading.textContent = `Melayani ${detail.lines.length} rute · klik untuk lihat jalur:`;
            detailBox.appendChild(heading);

            const list = document.createElement("div");
            list.className = "max-h-40 overflow-y-auto space-y-1 pr-0.5";
            for (const line of detail.lines) {
              const rowBtn = document.createElement("button");
              rowBtn.type = "button";
              rowBtn.className =
                "w-full text-left flex items-center justify-between gap-2 px-1.5 py-1 rounded-lg border border-transparent hover:bg-sky-50 hover:border-sky-200 transition-colors cursor-pointer";
              rowBtn.onclick = () => {
                selectLinePreviewRef.current(line.id, props.id);
              };

              const left = document.createElement("div");
              left.className = "flex items-start gap-1.5 min-w-0";

              const badge = document.createElement("span");
              const bg = line.color || "#0284c7";
              badge.style.backgroundColor = bg;
              badge.style.color = isLightHexColor(bg) ? "#0f172a" : "#ffffff";
              badge.className =
                "inline-flex items-center justify-center px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 min-w-[32px] leading-tight border border-black/10";
              badge.textContent = line.code;

              const meta = document.createElement("div");
              meta.className = "min-w-0 leading-tight";
              const trayek = line.name.includes(":")
                ? line.name.split(":").slice(1).join(":").trim()
                : line.name;
              const nameEl = document.createElement("div");
              nameEl.className = "text-[11px] font-semibold text-slate-800 break-words";
              nameEl.textContent = trayek || line.name;
              meta.appendChild(nameEl);

              const hrs = line.is_24h ? "24 Jam" : line.operating_hours;
              if (hrs) {
                const hrsEl = document.createElement("div");
                hrsEl.className = "text-[10px] text-slate-500 tabular-nums";
                hrsEl.textContent = hrs;
                meta.appendChild(hrsEl);
              }

              left.append(badge, meta);

              const hint = document.createElement("span");
              hint.className = "text-[10px] font-bold text-sky-700 shrink-0 whitespace-nowrap";
              hint.textContent = "Lihat ›";

              rowBtn.append(left, hint);
              list.appendChild(rowBtn);
            }
            detailBox.appendChild(list);
          } else {
            const empty = document.createElement("div");
            empty.className = "text-[11px] text-slate-500";
            empty.textContent = "Info rute tidak tersedia.";
            detailBox.appendChild(empty);
          }

          if (detail.connections.length > 0) {
            const connSection = document.createElement("div");
            connSection.className = "pt-1.5 mt-1.5 border-t border-slate-200 space-y-1";
            const connHeading = document.createElement("div");
            connHeading.className = "text-[11px] font-bold text-slate-700";
            connHeading.textContent = "Terhubung langsung:";
            connSection.appendChild(connHeading);

            for (const conn of detail.connections) {
              const connRow = document.createElement("div");
              connRow.className = "text-[10px] leading-snug text-slate-700";
              const namePart = document.createElement("span");
              namePart.className = "font-semibold text-slate-900";
              namePart.textContent = `${conn.to_name} (${formatModeLabel(conn.to_mode)})`;
              const metaPart = document.createElement("span");
              metaPart.className = "text-slate-600";
              metaPart.textContent = ` · ${formatConnType(conn)} · ${conn.distance_m} m`;
              connRow.append(namePart, metaPart);
              connSection.appendChild(connRow);
            }
            detailBox.appendChild(connSection);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            detailBox.remove();
          }
        });
    };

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
        openStopPopup(
          feat.properties as Record<string, string>,
          feat.geometry.coordinates as [number, number]
        );
      });

      map.on("mouseenter", "jtg-net-stops-circle", () => {
        if (!pickModeRef.current) map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "jtg-net-stops-circle", () => {
        map.getCanvas().style.cursor = pickModeRef.current ? "crosshair" : "";
      });
    }

    if (!map.getLayer("jtg-line-preview-casing")) {
      map.addLayer({
        id: "jtg-line-preview-casing",
        type: "line",
        source: "jtg-line-preview-path",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": [
            "case",
            ["==", ["get", "is_light"], true],
            "#0f172a",
            "#ffffff",
          ],
          "line-width": 10,
          "line-opacity": 0.92,
        },
      });
    }

    if (!map.getLayer("jtg-line-preview-line")) {
      map.addLayer({
        id: "jtg-line-preview-line",
        type: "line",
        source: "jtg-line-preview-path",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": 5.5,
          "line-opacity": 0.98,
        },
      });
    }

    if (!map.getLayer("jtg-line-preview-stops-circle")) {
      map.addLayer({
        id: "jtg-line-preview-stops-circle",
        type: "circle",
        source: "jtg-line-preview-stops",
        paint: {
          "circle-radius": [
            "case",
            ["==", ["get", "is_anchor"], true],
            7,
            4.3,
          ],
          "circle-color": [
            "case",
            ["==", ["get", "is_anchor"], true],
            ["get", "stroke_color"],
            "#ffffff",
          ],
          "circle-stroke-color": [
            "case",
            ["==", ["get", "is_anchor"], true],
            "#ffffff",
            ["get", "stroke_color"],
          ],
          "circle-stroke-width": 2.2,
          "circle-opacity": 1,
        },
      });

      map.on("click", "jtg-line-preview-stops-circle", (e) => {
        if (pickModeRef.current) return;
        const feat = e.features?.[0];
        if (!feat || feat.geometry.type !== "Point") return;
        openStopPopup(
          feat.properties as Record<string, string>,
          feat.geometry.coordinates as [number, number]
        );
      });

      map.on("mouseenter", "jtg-line-preview-stops-circle", () => {
        if (!pickModeRef.current) map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "jtg-line-preview-stops-circle", () => {
        map.getCanvas().style.cursor = pickModeRef.current ? "crosshair" : "";
      });
    }

    const previewStyleObj = map.getStyle();
    if (previewStyleObj?.glyphs && !map.getLayer("jtg-line-preview-stops-label")) {
      map.addLayer({
        id: "jtg-line-preview-stops-label",
        type: "symbol",
        source: "jtg-line-preview-stops",
        minzoom: 12.2,
        layout: {
          "text-field": ["get", "name"],
          "text-size": 11,
          "text-offset": [0, 1.05],
          "text-anchor": "top",
          "text-optional": true,
          "text-allow-overlap": false,
          "text-max-width": 10,
        },
        paint: {
          "text-color": "#0f172a",
          "text-halo-color": "#ffffff",
          "text-halo-width": 1.8,
        },
      });
    }

    if (!map.getLayer("banjirku-tma-circle")) {
      map.addLayer({
        id: "banjirku-tma-circle",
        type: "circle",
        source: "banjirku-tma",
        layout: { visibility: "none" },
        paint: {
          "circle-radius": [
            "match",
            ["get", "statusSiaga"],
            "siaga_1",
            9,
            "siaga_2",
            8.5,
            "siaga_3",
            8,
            5.5,
          ],
          "circle-color": ["coalesce", ["get", "markerColor"], "#0284c7"],
          "circle-stroke-color": "#0f172a",
          "circle-stroke-width": [
            "case",
            ["==", ["get", "statusSiaga"], "normal"],
            1.5,
            2.2,
          ],
          "circle-opacity": 0.95,
        },
      });

      const openWaterPopup = (e: maplibregl.MapLayerMouseEvent) => {
        if (pickModeRef.current) return;
        const feat = e.features?.[0];
        if (!feat || feat.geometry.type !== "Point") return;
        const rawProps = (feat.properties || {}) as Record<string, unknown>;
        const coords = feat.geometry.coordinates as [number, number];

        const nama = String(rawProps.nama || "Pos Pintu Air");
        const sungai = rawProps.sungai ? String(rawProps.sungai) : "";
        const kota = rawProps.kota ? String(rawProps.kota) : "";
        const statusSiaga = String(rawProps.statusSiaga || "normal") as BanjirkuWaterLevelProperties["statusSiaga"];
        const statusLabel = formatStatusSiagaLabel(
          statusSiaga,
          typeof rawProps.statusLabel === "string" ? rawProps.statusLabel : null
        );
        const statusSymbol = String(rawProps.statusSymbol || "✓");
        const markerColor = String(rawProps.markerColor || "#0284c7");
        const tinggiCm = Number(rawProps.tinggiCm);
        const deltaCm =
          rawProps.deltaCm === null || rawProps.deltaCm === undefined || rawProps.deltaCm === ""
            ? null
            : Number(rawProps.deltaCm);
        const trend = String(rawProps.trend || "stabil");
        const measuredAt = typeof rawProps.measuredAt === "string" ? rawProps.measuredAt : null;
        const isStale = rawProps.isStale === true || rawProps.isStale === "true";

        // Build popup DOM strictly with createElement + textContent (zero innerHTML / XSS safe)
        const wrap = document.createElement("div");
        wrap.className = "space-y-1.5 text-xs text-slate-800 max-w-[240px]";

        const title = document.createElement("strong");
        title.className = "block text-[13px] font-bold text-slate-900 leading-snug";
        title.textContent = nama;
        wrap.appendChild(title);

        const locParts = [sungai, kota].filter(Boolean).join(" · ");
        if (locParts) {
          const sub = document.createElement("div");
          sub.className = "text-[11px] text-slate-600";
          sub.textContent = locParts;
          wrap.appendChild(sub);
        }

        const badgeRow = document.createElement("div");
        badgeRow.className = "flex flex-wrap items-center gap-1.5 pt-0.5";

        const badge = document.createElement("span");
        const isLightMarker = isLightHexColor(markerColor);
        badge.style.backgroundColor = markerColor;
        badge.style.color = isLightMarker ? "#0f172a" : "#ffffff";
        badge.className =
          "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border border-slate-900/20";
        badge.textContent = `${statusSymbol} ${statusLabel}`;
        badgeRow.appendChild(badge);

        if (isStale) {
          const staleBadge = document.createElement("span");
          staleBadge.className =
            "inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-950 border border-amber-300";
          staleBadge.textContent = "Data mungkin usang";
          badgeRow.appendChild(staleBadge);
        }
        wrap.appendChild(badgeRow);

        const levelRow = document.createElement("div");
        levelRow.className = "font-semibold text-slate-900 tabular-nums";
        levelRow.textContent = `Tinggi air: ${formatWaterCm(tinggiCm)}`;
        wrap.appendChild(levelRow);

        const trendRow = document.createElement("div");
        trendRow.className = "text-[11px] text-slate-700 tabular-nums";
        trendRow.textContent = `Tren: ${formatBanjirkuTrend(trend, deltaCm)}`;
        wrap.appendChild(trendRow);

        const timeRow = document.createElement("div");
        timeRow.className = "text-[11px] text-slate-600 tabular-nums";
        timeRow.textContent = `Diukur: ${formatBanjirkuWib(measuredAt)}`;
        wrap.appendChild(timeRow);

        const attr = document.createElement("div");
        attr.className = "text-[10px] text-slate-500 pt-1 border-t border-slate-200";
        attr.textContent = "Dinas SDA DKI Jakarta · BanjirKu";
        wrap.appendChild(attr);

        popupRef.current?.remove();
        waterPopupRef.current?.remove();
        waterPopupRef.current = new maplibregl.Popup({ offset: 10 })
          .setLngLat(coords)
          .setDOMContent(wrap)
          .addTo(map);
      };

      map.on("click", "banjirku-tma-circle", openWaterPopup);
      map.on("mouseenter", "banjirku-tma-circle", () => {
        if (!pickModeRef.current) map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "banjirku-tma-circle", () => {
        map.getCanvas().style.cursor = pickModeRef.current ? "crosshair" : "";
      });

      const styleObj = map.getStyle();
      if (styleObj?.glyphs && !map.getLayer("banjirku-tma-label")) {
        map.addLayer({
          id: "banjirku-tma-label",
          type: "symbol",
          source: "banjirku-tma",
          minzoom: 11.5,
          layout: {
            visibility: "none",
            "text-field": [
              "concat",
              ["coalesce", ["get", "statusSymbol"], ""],
              " ",
              ["coalesce", ["get", "nama"], ""],
            ],
            "text-font": ["Noto Sans Bold"],
            "text-size": 11,
            "text-offset": [0, 1.35],
            "text-anchor": "top",
            "text-max-width": 10,
            "text-padding": 3,
          },
          paint: {
            "text-color": "#0f172a",
            "text-halo-color": "#ffffff",
            "text-halo-width": 1.6,
          },
        });
        map.on("click", "banjirku-tma-label", openWaterPopup);
        map.on("mouseenter", "banjirku-tma-label", () => {
          if (!pickModeRef.current) map.getCanvas().style.cursor = "pointer";
        });
        map.on("mouseleave", "banjirku-tma-label", () => {
          map.getCanvas().style.cursor = pickModeRef.current ? "crosshair" : "";
        });
      }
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

    if (!map.getLayer("jtg-focus-segment-halo")) {
      map.addLayer({
        id: "jtg-focus-segment-halo",
        type: "line",
        source: "jtg-focus-segment",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#ffffff",
          "line-width": 11,
          "line-opacity": 0.92,
        },
      });
    }

    if (!map.getLayer("jtg-focus-segment-solid")) {
      map.addLayer({
        id: "jtg-focus-segment-solid",
        type: "line",
        source: "jtg-focus-segment",
        filter: ["!=", ["get", "dashed"], true],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": 7,
          "line-opacity": 1,
        },
      });
    }

    if (!map.getLayer("jtg-focus-segment-dashed")) {
      map.addLayer({
        id: "jtg-focus-segment-dashed",
        type: "line",
        source: "jtg-focus-segment",
        filter: ["==", ["get", "dashed"], true],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": 5.5,
          "line-dasharray": [2, 1.6],
          "line-opacity": 1,
        },
      });
    }
  }, [styleReadySeq]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current || styleReadySeq === 0) return;

    let cancelled = false;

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
          const data = await fetchNetworkLayer(layerKey);
          if (cancelled) return;
          layerCacheRef.current[layerKey] = data;
        } catch {
          return;
        }
      }
      if (cancelled) return;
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

    return () => {
      cancelled = true;
    };
  }, [showLines, showNonBrt, showMikrotrans, showStops, styleReadySeq]);

  useEffect(() => {
    if (activeRoute || pickMode) {
      clearLinePreviewRef.current();
    }
  }, [activeRoute, pickMode]);

  useEffect(() => {
    if (!previewLine) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        clearLinePreviewRef.current();
      }
    };
    document.addEventListener("keydown", onEsc);
    return () => document.removeEventListener("keydown", onEsc);
  }, [previewLine]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current || styleReadySeq === 0) return;

    const pathSrc = map.getSource("jtg-line-preview-path") as maplibregl.GeoJSONSource | undefined;
    const stopsSrc = map.getSource("jtg-line-preview-stops") as maplibregl.GeoJSONSource | undefined;
    if (!pathSrc || !stopsSrc) return;

    if (!previewLine) {
      pathSrc.setData(EMPTY_FC);
      stopsSrc.setData(EMPTY_FC);
      return;
    }

    const lineColor = previewLine.color || "#0284c7";
    const isLight = isLightHexColor(lineColor);
    const strokeColor = isLight ? "#0f172a" : lineColor;

    const pathFeatures: GeoJSON.Feature[] = previewLine.paths
      .filter((coords) => coords.length >= 2)
      .map((coords) => ({
        type: "Feature",
        properties: {
          color: lineColor,
          is_light: isLight,
        },
        geometry: { type: "LineString", coordinates: coords },
      }));

    const stopFeatures: GeoJSON.Feature[] = previewLine.stops.map((s) => ({
      type: "Feature",
      properties: {
        id: s.id,
        name: s.name,
        mode: s.mode,
        stop_type: s.stop_type,
        stroke_color: strokeColor,
        is_anchor: Boolean(previewAnchorStopId && s.id === previewAnchorStopId),
      },
      geometry: { type: "Point", coordinates: [s.lon, s.lat] },
    }));

    pathSrc.setData({ type: "FeatureCollection", features: pathFeatures });
    stopsSrc.setData({ type: "FeatureCollection", features: stopFeatures });

    const bounds = new maplibregl.LngLatBounds();
    let hasBounds = false;
    for (const coords of previewLine.paths) {
      for (const pt of coords) {
        bounds.extend(pt);
        hasBounds = true;
      }
    }
    if (!hasBounds) {
      for (const s of previewLine.stops) {
        bounds.extend([s.lon, s.lat]);
        hasBounds = true;
      }
    }
    if (hasBounds) {
      map.fitBounds(bounds, {
        padding: getFitPadding(
          detailOpenRef.current,
          hudExpandedRef.current,
          mobileActiveRef.current
        ),
        maxZoom: 15.2,
        duration: 500,
      });
    }
  }, [previewLine, previewAnchorStopId, styleReadySeq]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current || styleReadySeq === 0) return;

    const vis = showWaterLevels ? "visible" : "none";
    if (map.getLayer("banjirku-tma-circle")) {
      map.setLayoutProperty("banjirku-tma-circle", "visibility", vis);
    }
    if (map.getLayer("banjirku-tma-label")) {
      map.setLayoutProperty("banjirku-tma-label", "visibility", vis);
    }

    if (!showWaterLevels) {
      setWaterLevelsNotice(null);
      waterPopupRef.current?.remove();
      waterPopupRef.current = null;
      return;
    }

    const src = map.getSource("banjirku-tma") as maplibregl.GeoJSONSource | undefined;
    const cached = waterLevelsCacheRef.current;
    if (cached && Date.now() - cached.fetchedAt < 120_000) {
      setWaterLevelsNotice(null);
      src?.setData(cached.data);
      return;
    }

    const controller = new AbortController();
    fetchBanjirkuWaterLevels(controller.signal)
      .then((fc) => {
        if (controller.signal.aborted) return;
        const metaStale = Boolean(fc.metadata?.isStale);
        const normalized: BanjirkuWaterLevelsGeoJson =
          metaStale && Array.isArray(fc.features)
            ? {
                ...fc,
                features: fc.features.map((f) => ({
                  ...f,
                  properties: {
                    ...f.properties,
                    isStale: Boolean(f.properties?.isStale || metaStale),
                  },
                })),
              }
            : fc;
        waterLevelsCacheRef.current = { data: normalized, fetchedAt: Date.now() };
        setWaterLevelsNotice(null);
        const liveSrc = map.getSource("banjirku-tma") as maplibregl.GeoJSONSource | undefined;
        liveSrc?.setData(normalized);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        const liveSrc = map.getSource("banjirku-tma") as maplibregl.GeoJSONSource | undefined;
        liveSrc?.setData(EMPTY_FC);
        setWaterLevelsNotice("Data pintu air sedang tidak tersedia");
      });

    return () => controller.abort();
  }, [showWaterLevels, styleReadySeq]);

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
        if (
          ll.lat < SERVICE_BOUNDS.minLat ||
          ll.lat > SERVICE_BOUNDS.maxLat ||
          ll.lng < SERVICE_BOUNDS.minLon ||
          ll.lng > SERVICE_BOUNDS.maxLon
        ) {
          marker.setLngLat([pt.lon, pt.lat]);
        }
        onPinMovedRef.current(which, ll.lat, ll.lng);
      });
      abMarkersRef.current[which] = marker;
    };

    syncPin("origin", origin);
    syncPin("dest", dest);

    if (origin && !dest && !activeRoute) {
      map.flyTo({ center: [origin.lon, origin.lat], zoom: Math.max(map.getZoom(), 14) });
    }
  }, [origin, dest, activeRoute]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current || styleReadySeq === 0) return;

    const transitSrc = map.getSource("jtg-route-transit") as maplibregl.GeoJSONSource | undefined;
    const streetSrc = map.getSource("jtg-route-street") as maplibregl.GeoJSONSource | undefined;
    const nodesSrc = map.getSource("jtg-route-nodes") as maplibregl.GeoJSONSource | undefined;
    if (!transitSrc || !streetSrc || !nodesSrc) return;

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
        const isDirectShort =
          seg.source === "direct_walk" || seg.source === "direct_transfer";
        if (isDirectShort && seg.distance_m > 105) return;
        const isOjol = seg.source === "osrm_car" || slot.includes("ojol");
        const isSkybridge = seg.source === "curated_skybridge";
        streetFeatures.push({
          type: "Feature",
          properties: {
            slot,
            color: isOjol ? "#16a34a" : isSkybridge ? "#0284c7" : "#d97706",
            desc: `${formatDistance(seg.distance_m)} (${Math.round(seg.duration_min)} mnt)`,
          },
          geometry: { type: "LineString", coordinates: seg.geometry },
        });
        seg.geometry.forEach(extendCoord);
      });
    };

    if (activeRoute) {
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

    fullRouteBoundsRef.current = hasBounds ? bounds : null;

    if (hasBounds && !focusedSegmentRef.current) {
      map.fitBounds(bounds, {
        padding: getFitPadding(
          detailOpenRef.current,
          hudExpandedRef.current,
          hudExpandedRef.current && !mobileActiveRef.current,
          false
        ),
        maxZoom: activeRoute?.direct_walk_only ? 16 : 15,
        duration: 450,
      });
    }
  }, [activeRoute, streetSegments, origin, dest, styleReadySeq, detailOpen]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current || styleReadySeq === 0) return;

    const focusSrc = map.getSource("jtg-focus-segment") as maplibregl.GeoJSONSource | undefined;
    const setLayerOpacity = (layerId: string, val: number) => {
      if (map.getLayer(layerId)) {
        map.setPaintProperty(layerId, "line-opacity", val);
      }
    };

    if (focusedSegment && focusedSegment.coordinates.length >= 2) {
      focusSrc?.setData({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: {
              id: focusedSegment.id,
              label: focusedSegment.label,
              color: focusedSegment.color,
              dashed: focusedSegment.dashed,
            },
            geometry: {
              type: "LineString",
              coordinates: focusedSegment.coordinates,
            },
          },
        ],
      });

      setLayerOpacity("jtg-route-transit-line", 0.35);
      setLayerOpacity("jtg-route-street-line", 0.35);
      setLayerOpacity("jtg-route-transit-casing", 0.25);

      const segBounds = new maplibregl.LngLatBounds();
      for (const coord of focusedSegment.coordinates) {
        segBounds.extend(coord);
      }
      const spanM = haversineSpanMeters(segBounds);
      const maxZoom =
        spanM <= 200 ? 18 : spanM <= 700 ? 17 : spanM <= 2000 ? 15.8 : 14.5;

      hadFocusRef.current = true;
      map.fitBounds(segBounds, {
        padding: getFitPadding(
          detailOpenRef.current,
          hudExpandedRef.current,
          hudExpandedRef.current && !mobileActiveRef.current,
          true
        ),
        maxZoom,
        duration: 550,
      });
    } else {
      focusSrc?.setData(EMPTY_FC);
      setLayerOpacity("jtg-route-transit-line", 0.96);
      setLayerOpacity("jtg-route-street-line", 0.95);
      setLayerOpacity("jtg-route-transit-casing", 0.78);

      if (hadFocusRef.current) {
        hadFocusRef.current = false;
        if (fullRouteBoundsRef.current) {
          map.fitBounds(fullRouteBoundsRef.current, {
            padding: getFitPadding(
              detailOpenRef.current,
              hudExpandedRef.current,
              hudExpandedRef.current && !mobileActiveRef.current,
              false
            ),
            maxZoom: activeRoute?.direct_walk_only ? 16 : 15,
            duration: 500,
          });
        }
      }
    }
  }, [focusedSegment, styleReadySeq, detailOpen, activeRoute]);

  return (
    <div className="relative w-full h-full bg-hud-ground">
      <div ref={containerRef} className="w-full h-full" />

      {pickMode && (
        <>
          <div
            role="status"
            className="hidden md:flex items-center gap-3 fixed top-3 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-full bg-hud-navy text-hud-cyan-bright text-xs font-bold shadow-lg"
          >
            <span>
              {pickMode === "origin"
                ? "Mode Pin Asal (A) aktif — klik titik alamat di peta"
                : "Mode Pin Tujuan (B) aktif — klik titik alamat di peta"}
            </span>
            <button
              type="button"
              onClick={() => onCancelPick?.()}
              className="px-2.5 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              Batal (Esc)
            </button>
          </div>

          <div
            role="status"
            className="md:hidden fixed top-3 left-3 right-3 z-30 px-3.5 py-2 rounded-full bg-hud-navy text-white text-xs font-semibold shadow-lg flex items-center justify-center gap-2 text-center"
          >
            <span
              className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                pickMode === "origin" ? "bg-[#38bdf8]" : "bg-rose-400"
              }`}
              aria-hidden="true"
            />
            <span>
              {pickMode === "origin"
                ? "Geser peta untuk arahkan pin Asal (A)"
                : "Geser peta untuk arahkan pin Tujuan (B)"}
            </span>
          </div>

          <div
            aria-hidden="true"
            className="md:hidden fixed inset-0 z-20 pointer-events-none"
          >
            <span
              className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-slate-900/35 ring-2 ring-white/90 transition-transform duration-150 ${
                isPickDragging ? "scale-125 opacity-60" : "scale-100 opacity-100"
              }`}
            />
            <div
              className={`absolute top-1/2 left-1/2 -translate-x-1/2 transition-transform duration-150 ease-out drop-shadow-[0_6px_10px_rgba(15,23,42,0.3)] ${
                isPickDragging
                  ? "-translate-y-[calc(100%+10px)] scale-105"
                  : "-translate-y-full scale-100"
              }`}
            >
              <svg
                width="40"
                height="50"
                viewBox="0 0 40 50"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  d="M20 2C10.059 2 2 10.059 2 20c0 12.25 18 28 18 28s18-15.75 18-28C38 10.059 29.941 2 20 2Z"
                  fill={pickMode === "origin" ? "#0369a1" : "#be123c"}
                  stroke="#ffffff"
                  strokeWidth="3"
                />
                <circle cx="20" cy="19.5" r="10.5" fill="#ffffff" />
                <text
                  x="20"
                  y="24"
                  textAnchor="middle"
                  fontSize="13"
                  fontWeight="800"
                  fill={pickMode === "origin" ? "#0369a1" : "#be123c"}
                  fontFamily="system-ui, -apple-system, sans-serif"
                >
                  {pickMode === "origin" ? "A" : "B"}
                </text>
              </svg>
            </div>
          </div>

          <div className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-[0_-8px_24px_-12px_rgba(15,23,42,0.16)] px-3 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            <div className="flex items-center gap-2 max-w-lg mx-auto">
              <button
                type="button"
                onClick={() => onCancelPick?.()}
                className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-bold text-slate-800 cursor-pointer shrink-0 transition-colors"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmCenterPin}
                className={`flex-1 py-2.5 px-4 rounded-xl text-white text-xs font-bold shadow-sm cursor-pointer transition-colors ${
                  pickMode === "origin"
                    ? "bg-[#0369a1] hover:bg-[#075985]"
                    : "bg-rose-700 hover:bg-rose-800"
                }`}
              >
                {pickMode === "origin" ? "Pilih Asal (A)" : "Pilih Tujuan (B)"}
              </button>
            </div>
          </div>
        </>
      )}

      {(previewLine || previewLineLoading) && !pickMode && (
        <div
          role="region"
          aria-label="Sorotan rute koridor"
          className={`fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] md:bottom-auto md:top-3 left-3 right-3 md:right-auto md:max-w-[360px] z-20 ${
            detailOpen
              ? "md:left-[calc(min(50vw,680px)+12px)]"
              : hudExpanded
              ? "md:left-[432px]"
              : "md:left-48"
          }`}
        >
          {previewLineLoading && !previewLine ? (
            <div className="bg-white/95 backdrop-blur-md border border-slate-200 shadow-lg rounded-2xl px-3.5 py-2.5 text-xs font-semibold text-slate-700">
              Memuat jalur koridor...
            </div>
          ) : previewLine ? (
            <div className="bg-white/95 backdrop-blur-md border border-slate-200 shadow-lg rounded-2xl overflow-hidden flex">
              <div
                style={{ backgroundColor: previewLine.color || "#0284c7" }}
                className="w-1.5 shrink-0"
                aria-hidden="true"
              />
              <div className="flex-1 min-w-0 px-3 py-2.5 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      style={{
                        backgroundColor: previewLine.color || "#0284c7",
                        color: isLightHexColor(previewLine.color || "#0284c7")
                          ? "#0f172a"
                          : "#ffffff",
                      }}
                      className="inline-flex items-center justify-center px-2 py-0.5 rounded-md text-xs font-extrabold shrink-0 border border-black/10 leading-tight"
                    >
                      {previewLine.code}
                    </span>
                    <span className="text-[13px] font-bold text-slate-900 leading-snug truncate">
                      {previewLine.name.includes(":")
                        ? previewLine.name.split(":").slice(1).join(":").trim()
                        : previewLine.name}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={clearLinePreview}
                    aria-label="Tutup sorotan koridor"
                    className="p-1 -mr-1 -mt-0.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer shrink-0 transition-colors"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-medium text-slate-600 tabular-nums">
                  <span>{formatModeLabel(previewLine.mode)}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {previewLine.stops.length}{" "}
                    {["krl", "mrt", "lrt_jakarta", "lrt_jabodebek"].includes(
                      previewLine.mode
                    )
                      ? "stasiun"
                      : "halte"}
                  </span>
                  {(previewLine.is_24h || previewLine.operating_hours) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        {previewLine.is_24h
                          ? "24 Jam"
                          : previewLine.operating_hours}
                      </span>
                    </>
                  )}
                </div>
                <div className="text-[10px] text-slate-500">
                  Klik titik di jalur untuk info halte / stasiun
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {(streetLoading || streetError) && !pickMode && !boundaryWarning && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed ${
            hudExpanded && !mobileActive && !detailOpen ? "top-[5.25rem] md:top-3" : "top-3"
          } left-3 right-3 md:right-auto z-20 px-3 py-1.5 rounded-xl text-xs font-bold shadow-md border ${
            detailOpen
              ? "md:left-[calc(min(50vw,680px)+12px)]"
              : hudExpanded
              ? "md:left-[432px]"
              : "md:left-48"
          } ${
            streetError
              ? "bg-rose-50 text-rose-900 border-rose-300"
              : "maps-surface text-hud-ink"
          }`}
        >
          {streetError || "Memuat jalur jalan di peta..."}
        </div>
      )}

      {boundaryWarning && (
        <div
          role="alert"
          className={`fixed ${
            pickMode
              ? "bottom-[calc(5.25rem+env(safe-area-inset-bottom))]"
              : "bottom-[calc(4.75rem+env(safe-area-inset-bottom))]"
          } md:bottom-4 left-3 right-3 md:left-1/2 md:-translate-x-1/2 md:right-auto md:max-w-lg z-30 px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-400 text-amber-950 text-xs font-semibold shadow-lg text-center`}
        >
          {boundaryWarning}
        </div>
      )}

      {basemapError && (
        <div
          role="alert"
          className="fixed top-14 md:top-3 left-3 right-3 md:left-auto md:right-28 md:max-w-sm z-30 px-3 py-2 rounded-xl bg-amber-50/95 border border-dashed border-amber-500 text-amber-950 text-xs font-semibold shadow-lg flex items-center justify-between gap-2.5"
        >
          <span>{basemapError}</span>
          <button
            type="button"
            onClick={() => {
              setBasemapError(null);
              rasterFallbackActiveRef.current = false;
              tileErrorCountRef.current = 0;
              setRetryNonce((n) => n + 1);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3 h-3" aria-hidden="true" />
            <span>Muat ulang peta</span>
          </button>
        </div>
      )}

      <div
        className={`${
          mobileActive && !pickMode && !detailOpen ? "flex" : "hidden md:flex"
        } fixed ${
          hudExpanded ? "top-[5.25rem]" : "top-16"
        } md:top-3 right-2.5 md:right-3 z-20 flex-col items-end gap-1.5`}
      >
        <button
          type="button"
          onClick={() => {
            setLayersOpen((o) => {
              const next = !o;
              if (next) setLegendOpen(false);
              return next;
            });
          }}
          className="maps-surface rounded-xl inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-hud-ink hover:border-hud-cyan cursor-pointer"
        >
          <Layers className="w-3.5 h-3.5 text-hud-cyan" aria-hidden="true" />
          <span>Lapisan</span>
        </button>

        {layersOpen && (
          <div className="w-52 maps-surface rounded-xl p-2.5 space-y-2 text-xs font-medium text-hud-ink">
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
                checked={showWaterLevels}
                onChange={(e) => setShowWaterLevels(e.target.checked)}
                className="accent-sky-600"
              />
              <span>Pintu Air</span>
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

        {waterLevelsNotice && (
          <div
            role="status"
            aria-live="polite"
            className="max-w-[240px] rounded-xl bg-amber-50/95 border border-amber-300 text-amber-950 px-3 py-1.5 text-[11px] font-semibold shadow-md flex items-center gap-2"
          >
            <span>{waterLevelsNotice}</span>
            <button
              type="button"
              onClick={() => setWaterLevelsNotice(null)}
              aria-label="Tutup catatan pintu air"
              className="p-0.5 rounded hover:bg-amber-200/60 cursor-pointer shrink-0"
            >
              <X className="w-3 h-3" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      <div className="hidden md:flex flex-col items-end gap-1.5 fixed bottom-3 right-12 z-10 pointer-events-none">
        {legendOpen && <LegendItemsGrid />}

        <button
          type="button"
          aria-expanded={legendOpen}
          onClick={() => setLegendOpen((v) => !v)}
          className="hud-surface rounded-lg px-2.5 py-1 inline-flex items-center gap-1.5 text-xs font-bold text-hud-ink hover:border-hud-cyan hover:text-hud-cyan-deep cursor-pointer pointer-events-auto transition-colors"
        >
          <span>Legenda</span>
          {legendOpen ? (
            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
          )}
        </button>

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
