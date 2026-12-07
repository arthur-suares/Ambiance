import React, { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { StarfieldBackdrop } from "./StarfieldBackdrop";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { ArcLayer, ColumnLayer, ScatterplotLayer } from "@deck.gl/layers";
import "maplibre-gl/dist/maplibre-gl.css";
import { fetchBrazilGeoJson } from "../api/ambianceClient";
import ufsData from "../data/ufs.json";
import { formatCompactHa } from "../data/analytics";
import { DEFAULT_GLOBE_CAMERA, getTerritoryByCode } from "../data/demoDatasets";
import { registerLiveCameraGetter } from "../state/storage";
import { useWorkspace } from "../state/useWorkspaceStore";
import type { DeterPoint, FacilityPoint, FlowArc, RecentFirePoint } from "../types";

// Mundo claro (o mesmo mapa Positron do Explorar), no lugar da imagem de satélite. As imagens
// prontas (raster) do Carto pedem chave; o estilo vetorial é livre e é o que o Explorar usa.
const POSITRON_STYLE = "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";

async function addLightBasemap(
  map: maplibregl.Map,
  ids: { base: string[]; labels: string[] },
): Promise<void> {
  const res = await fetch(POSITRON_STYLE);
  if (!res.ok) return;
  const style = (await res.json()) as maplibregl.StyleSpecification;
  if (typeof style.glyphs === "string") map.setGlyphs(style.glyphs);
  if (typeof style.sprite === "string") map.setSprite(style.sprite);
  for (const [id, source] of Object.entries(style.sources)) {
    if (!map.getSource(id)) map.addSource(id, source);
  }
  // Fundo, terra, água e ruas por baixo das nossas camadas; nomes de lugares por cima delas.
  const firstOwn = map.getLayer("choropleth-fill") ? "choropleth-fill" : undefined;
  for (const original of style.layers) {
    if (map.getLayer(original.id)) continue;
    const layer = recolorBasemapLayer(original);
    // Prédios, números de casa e pontos de interesse pesam e não ajudam a ler o território.
    if (/building|housenum|poi/i.test(layer.id)) continue;
    if (layer.type === "symbol") {
      map.addLayer(layer);
      ids.labels.push(layer.id);
    } else {
      map.addLayer(layer, firstOwn);
      ids.base.push(layer.id);
    }
  }
}

// Cores do mapa de fundo. As respostas pintam municípios (verdes, vermelhos, laranjas, roxos,
// azuis) sempre sobre a terra; então a terra fica num tom de pedra claro e quase sem saturação,
// e a cor entra no oceano e nos rios, onde nenhum dado é desenhado.
const BASEMAP_COLORS: Record<string, Record<string, unknown>> = {
  background: { "background-color": "#f2f0ea" },
  landcover: { "fill-color": "rgba(214, 224, 206, 0.35)" },
  park_national_park: { "fill-color": "rgba(214, 224, 206, 0.35)" },
  park_nature_reserve: { "fill-color": "rgba(214, 224, 206, 0.35)" },
  landuse: { "fill-color": "rgba(214, 224, 206, 0.3)" },
  water: { "fill-color": "#a7c6db" },
  waterway: { "line-color": "#9dbfd6" },
  boundary_state: { "line-color": "#cfc6b8" },
  boundary_county: { "line-color": "#ddd5c9" },
  boundary_country_outline: { "line-color": "#ece7dd" },
  boundary_country_inner: { "line-color": "#c4b9a8" },
};

function recolorBasemapLayer(layer: maplibregl.LayerSpecification): maplibregl.LayerSpecification {
  const colors = BASEMAP_COLORS[layer.id];
  if (!colors || !("paint" in layer)) return layer;
  return { ...layer, paint: { ...(layer.paint as Record<string, unknown>), ...colors } } as maplibregl.LayerSpecification;
}

// Alertas DETER agrupados em hexágonos: cada célula vira uma coluna de 6 lados, com altura e cor
// pela quantidade de alertas. O tamanho da célula acompanha a área coberta pelos alertas.
interface DeterHexBin {
  position: [number, number];
  count: number;
  areaKm2: number;
  municipios: string[];
}

function binDeterHexagons(points: DeterPoint[]): { bins: DeterHexBin[]; radiusKm: number; extentKm: number; maxCount: number } {
  const valid = points.filter((p) => Number.isFinite(p.lon) && Number.isFinite(p.lat));
  if (valid.length === 0) return { bins: [], radiusKm: 10, extentKm: 0, maxCount: 0 };
  const lat0 = valid.reduce((sum, p) => sum + p.lat, 0) / valid.length;
  const kmPerLon = 111.32 * Math.cos((lat0 * Math.PI) / 180);
  const kmPerLat = 110.57;
  const xs = valid.map((p) => p.lon * kmPerLon);
  const ys = valid.map((p) => p.lat * kmPerLat);
  const extentKm = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const radiusKm = Math.min(60, Math.max(4, extentKm / 40));
  const cells = new Map<string, DeterHexBin & { names: Set<string> }>();
  valid.forEach((point, index) => {
    // Grade hexagonal "pontuda" em coordenadas axiais, com arredondamento cúbico.
    const fq = ((Math.sqrt(3) / 3) * xs[index] - ys[index] / 3) / radiusKm;
    const fr = ((2 / 3) * ys[index]) / radiusKm;
    let q = Math.round(fq);
    let r = Math.round(fr);
    const s = Math.round(-fq - fr);
    const dq = Math.abs(q - fq);
    const dr = Math.abs(r - fr);
    const ds = Math.abs(s + fq + fr);
    if (dq > dr && dq > ds) q = -r - s;
    else if (dr > ds) r = -q - s;
    const key = `${q}:${r}`;
    let cell = cells.get(key);
    if (!cell) {
      const cx = radiusKm * Math.sqrt(3) * (q + r / 2);
      const cy = radiusKm * 1.5 * r;
      cell = { position: [cx / kmPerLon, cy / kmPerLat], count: 0, areaKm2: 0, municipios: [], names: new Set() };
      cells.set(key, cell);
    }
    cell.count += 1;
    cell.areaKm2 += point.area_km2 || 0;
    if (point.municipio) cell.names.add(point.municipio);
  });
  const bins = [...cells.values()].map(({ names, ...cell }) => ({ ...cell, municipios: [...names].slice(0, 3) }));
  const maxCount = bins.reduce((max, bin) => Math.max(max, bin.count), 0);
  return { bins, radiusKm, extentKm, maxCount };
}

// Amarelo -> laranja -> vermelho escuro (mesma família dos pontos de alerta).
const HEX_RAMP: [number, number, number][] = [
  [254, 224, 139],
  [253, 174, 97],
  [244, 109, 67],
  [215, 48, 39],
  [165, 0, 38],
];

function hexColor(ratio: number): [number, number, number, number] {
  const t = Math.min(1, Math.max(0, ratio)) * (HEX_RAMP.length - 1);
  const i = Math.min(HEX_RAMP.length - 2, Math.floor(t));
  const f = t - i;
  const a = HEX_RAMP[i];
  const b = HEX_RAMP[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, 225];
}

const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

const CHORO_RAMPS: Record<string, [number, number, number][]> = {
  greens: [
    [237, 248, 233],
    [186, 228, 179],
    [116, 196, 118],
    [49, 163, 84],
    [0, 109, 44],
  ],
  reds: [
    [254, 229, 217],
    [252, 174, 145],
    [251, 106, 74],
    [222, 45, 38],
    [165, 15, 21],
  ],
  oranges: [
    [254, 237, 222],
    [253, 190, 133],
    [253, 141, 60],
    [230, 85, 13],
    [166, 54, 3],
  ],
  blues: [
    [239, 243, 255],
    [189, 215, 231],
    [107, 174, 214],
    [49, 130, 189],
    [8, 81, 156],
  ],
};

function getMeasurementColor(valueHa: number | null): string {
  if (valueHa === null || valueHa === undefined) return "#94a3b8";
  if (valueHa >= 500_000) return "#92400e";
  if (valueHa >= 350_000) return "#b45309";
  if (valueHa >= 180_000) return "#d97706";
  if (valueHa >= 50_000) return "#f59e0b";
  return "#fcd34d";
}

function rampColorForValue(val: number, maxVal: number, paletteKey = "greens"): string {
  const ramp = CHORO_RAMPS[paletteKey] ?? CHORO_RAMPS.greens;
  const ratio = maxVal > 0 ? Math.min(1, Math.max(0, val / maxVal)) : 0;
  const idx = Math.min(ramp.length - 1, Math.floor(ratio * ramp.length));
  const [r, g, b] = ramp[idx];
  return `rgb(${r}, ${g}, ${b})`;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

interface TooltipState {
  x: number;
  y: number;
  title: string;
  lines: string[];
}

type Padding = { top: number; right: number; bottom: number; left: number };

// Reduz a margem para caber no mapa, deixando pelo menos 40% de cada lado livre para o enquadramento.
function fitPadding(p: Padding, el: HTMLElement): Padding {
  const w = Math.max(1, el.clientWidth);
  const h = Math.max(1, el.clientHeight);
  const sx = Math.min(1, (w * 0.6) / Math.max(1, p.left + p.right));
  const sy = Math.min(1, (h * 0.6) / Math.max(1, p.top + p.bottom));
  return {
    top: Math.floor(p.top * sy),
    bottom: Math.floor(p.bottom * sy),
    left: Math.floor(p.left * sx),
    right: Math.floor(p.right * sx),
  };
}

export const MapCanvas: React.FC = () => {
  const {
    camera,
    cameraCommand,
    territorySelection,
    activeMeasurement,
    layers,
    pipelineLayers,
    highlightCodes,
    pipelineHealth,
    updateCameraFromMap,
    setRasterStatus,
    setSelectedAlert,
    windows,
    layoutMode,
  } = useWorkspace();

  // Espaço ocupado pelas janelas abertas (modo Livre): o foco do mapa vai para o meio do espaço
  // livre entre elas, e não para baixo de uma janela.
  const windowsRef = useRef({ windows, layoutMode });
  windowsRef.current = { windows, layoutMode };
  const freeAreaPadding = (base: { top: number; right: number; bottom: number; left: number }) => {
    const stageW = containerRef.current?.clientWidth ?? window.innerWidth;
    const { windows: wins, layoutMode: mode } = windowsRef.current;
    let left = base.left;
    let right = base.right;
    if (mode !== "grid" && stageW > 768) {
      for (const w of wins) {
        if (w.minimized) continue;
        const r = w.freeRect;
        if (r.x + r.width / 2 < stageW / 2) left = Math.max(left, r.x + r.width + 24);
        else right = Math.max(right, stageW - r.x + 24);
      }
      // Sobra pelo menos 280 px de mapa; se não sobrar, divide a falta entre os dois lados.
      const excess = left + right + 280 - stageW;
      if (excess > 0) {
        left = Math.max(base.left, left - excess / 2);
        right = Math.max(base.right, right - excess / 2);
      }
    }
    return { ...base, left, right };
  };

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [basemapReady, setBasemapReady] = useState(false);
  const basemapIds = useRef<{ base: string[]; labels: string[] }>({ base: [], labels: [] });
  // Só muda ao cruzar o zoom 5,5 (marcador do município). Antes um estado de zoom mudava a cada quadro
  // do movimento e reconstruía todas as camadas de dados ~60 vezes por segundo: era o travamento.
  const [zoomedIn, setZoomedIn] = useState(camera.zoom >= 5.5);
  const zoomedInRef = useRef(camera.zoom >= 5.5);
  const [brazilGeo, setBrazilGeo] = useState<GeoJSON.FeatureCollection | null>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const lastHandledSeqRef = useRef<number>(0);

  // Lazily fetch 5,570-municipality GeoJSON when needed by live layers or non-snapshot selection
  const needsFullGeo =
    pipelineLayers.choropleth.enabled ||
    highlightCodes.length > 0 ||
    (territorySelection != null && !getTerritoryByCode(territorySelection.code));

  useEffect(() => {
    if (!needsFullGeo || brazilGeo || !pipelineHealth.online) return;
    let active = true;
    fetchBrazilGeoJson()
      .then((fc) => {
        if (active) setBrazilGeo(fc);
      })
      .catch(() => {
        // Ignore if backend unavailable
      });
    return () => {
      active = false;
    };
  }, [needsFullGeo, brazilGeo, pipelineHealth.online]);

  // Territorial selection GeoJSON (local 12-city snapshot OR full Brazil GeoJSON)
  const selectionGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
    if (!territorySelection || !layers.municipalitySelection) return EMPTY_FC;
    const local = getTerritoryByCode(territorySelection.code);
    if (local) {
      return {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: { code: local.code, name: local.name, uf: local.uf },
            geometry: local.geometry,
          },
        ],
      };
    }
    if (brazilGeo) {
      const feat = brazilGeo.features.find(
        (f) => String(f.properties?.codarea ?? "") === territorySelection.code,
      );
      if (feat) {
        return { type: "FeatureCollection", features: [feat] };
      }
    }
    return EMPTY_FC;
  }, [territorySelection, layers.municipalitySelection, brazilGeo]);

  // AI SQL highlight codes GeoJSON
  const highlightGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
    if (highlightCodes.length === 0 || !brazilGeo) return EMPTY_FC;
    const set = new Set(highlightCodes);
    return {
      type: "FeatureCollection",
      features: brazilGeo.features.filter((f) => set.has(String(f.properties?.codarea ?? ""))),
    };
  }, [highlightCodes, brazilGeo]);

  // Live Choropleth GeoJSON (properties carry precomputed fillColor)
  const choroplethGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
    const ch = pipelineLayers.choropleth;
    if (!ch.enabled || !ch.data || !brazilGeo) return EMPTY_FC;
    const vals = ch.data.values;
    const scaleMax = ch.data.p95 || ch.data.max || 1;
    const palette = ch.data.meta?.palette || "greens";
    const features: GeoJSON.Feature[] = [];
    for (const f of brazilGeo.features) {
      const code = String(f.properties?.codarea ?? "");
      const v = vals[code];
      if (v === undefined || v === null) continue;
      features.push({
        type: "Feature",
        properties: {
          codarea: code,
          val: v,
          fillColor: rampColorForValue(v, scaleMax, palette),
        },
        geometry: f.geometry,
      });
    }
    return { type: "FeatureCollection", features };
  }, [pipelineLayers.choropleth, brazilGeo]);

  // Municipal measurement GeoJSON (MapBiomas Sorriso / active series)
  const measurementInfo = useMemo(() => {
    if (!activeMeasurement || !layers.measurementChoropleth) {
      return { geojson: EMPTY_FC, color: "#f59e0b", hasValue: false, valueHa: null as number | null };
    }
    const local = getTerritoryByCode(activeMeasurement.territoryCode);
    const featGeometry =
      local?.geometry ??
      brazilGeo?.features.find(
        (f) => String(f.properties?.codarea ?? "") === activeMeasurement.territoryCode,
      )?.geometry;
    if (!featGeometry) {
      return { geojson: EMPTY_FC, color: "#f59e0b", hasValue: false, valueHa: null as number | null };
    }
    const point = activeMeasurement.series.find(
      (pt) => pt.year === activeMeasurement.selectedYear,
    );
    const val = point?.value ?? null;
    return {
      geojson: {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: {
              code: activeMeasurement.territoryCode,
              name: activeMeasurement.territoryName,
              uf: activeMeasurement.uf,
              year: activeMeasurement.selectedYear,
              valueHa: val,
            },
            geometry: featGeometry,
          },
        ],
      } as GeoJSON.FeatureCollection,
      color: getMeasurementColor(val),
      hasValue: val !== null,
      valueHa: val,
    };
  }, [activeMeasurement, layers.measurementChoropleth, brazilGeo]);

  // Initialize MapLibre v5 Globe + deck.gl MapboxOverlay once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const isMobile = window.innerWidth <= 768;
    const isDefaultCamera =
      Math.abs(camera.center[0] - DEFAULT_GLOBE_CAMERA.center[0]) < 0.01 &&
      Math.abs(camera.center[1] - DEFAULT_GLOBE_CAMERA.center[1]) < 0.01 &&
      Math.abs(camera.zoom - DEFAULT_GLOBE_CAMERA.zoom) < 0.01;
    const initialZoom = isMobile && isDefaultCamera ? 1.45 : camera.zoom;

    const style: maplibregl.StyleSpecification = {
      version: 8,
      projection: { type: "globe" },
      // Espaço: o fundo preto com estrelas (StarfieldBackdrop) aparece em volta do globo;
      // a atmosfera vira um halo azul fino na borda.
      sky: {
        "sky-color": "#0b1d3a",
        "horizon-color": "#8fc4ff",
        "fog-color": "#0b1d3a",
        "sky-horizon-blend": 0.5,
        "horizon-fog-blend": 0.6,
        "fog-ground-blend": 0.6,
        "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 0.9, 5, 0.4, 7, 0],
      },
      sources: {
        "ufs-source": {
          type: "geojson",
          data: ufsData as GeoJSON.GeoJSON,
        },
        "choropleth-source": {
          type: "geojson",
          data: EMPTY_FC,
        },
        "highlight-source": {
          type: "geojson",
          data: EMPTY_FC,
        },
        "selection-source": {
          type: "geojson",
          data: EMPTY_FC,
        },
        "measurement-source": {
          type: "geojson",
          data: EMPTY_FC,
        },
      },
      layers: [
        {
          id: "choropleth-fill",
          type: "fill",
          source: "choropleth-source",
          paint: {
            "fill-color": ["coalesce", ["get", "fillColor"], "#dcf2e4"],
            "fill-opacity": 0.64,
          },
        },
        {
          id: "choropleth-line",
          type: "line",
          source: "choropleth-source",
          paint: {
            "line-color": "rgba(14, 36, 25, 0.22)",
            "line-width": 0.6,
          },
        },
        {
          id: "ufs-line",
          type: "line",
          source: "ufs-source",
          paint: {
            "line-color": "rgba(30, 60, 45, 0.38)",
            "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.8, 7, 1.4],
          },
        },
        {
          id: "highlight-fill",
          type: "fill",
          source: "highlight-source",
          paint: {
            "fill-color": "#0d9488",
            "fill-opacity": 0.25,
          },
        },
        {
          id: "highlight-line",
          type: "line",
          source: "highlight-source",
          paint: {
            "line-color": "#14b8a6",
            "line-width": 2.2,
          },
        },
        {
          id: "measurement-fill",
          type: "fill",
          source: "measurement-source",
          paint: {
            "fill-color": "#f59e0b",
            "fill-opacity": 0.5,
          },
        },
        {
          id: "measurement-line",
          type: "line",
          source: "measurement-source",
          paint: {
            "line-color": "#78350f",
            "line-width": 3,
            "line-dasharray": [3, 1.5],
          },
        },
        {
          id: "selection-fill",
          type: "fill",
          source: "selection-source",
          paint: {
            "fill-color": "#165B3A",
            "fill-opacity": 0.12,
          },
        },
        {
          id: "selection-halo",
          type: "line",
          source: "selection-source",
          paint: {
            "line-color": "rgba(255, 255, 255, 0.9)",
            "line-width": 5,
          },
        },
        {
          id: "selection-line",
          type: "line",
          source: "selection-source",
          paint: {
            "line-color": "#165B3A",
            "line-width": 2.5,
          },
        },
        // No 3D o município da pergunta sobe como um bloco e se destaca dos vizinhos.
        {
          id: "selection-extrusion",
          type: "fill-extrusion",
          source: "selection-source",
          layout: { visibility: "none" },
          paint: {
            "fill-extrusion-color": "#c2620c",
            "fill-extrusion-height": 9000,
            "fill-extrusion-base": 0,
            "fill-extrusion-opacity": 0.88,
          },
        },
      ],
    };

    const map = new maplibregl.Map({
      container: el,
      style,
      center: camera.center,
      zoom: initialZoom,
      bearing: camera.bearing,
      pitch: camera.pitch,
      minZoom: 1.1,
      maxZoom: 15,
      attributionControl: false,
      // Tela retina desenhava 4x mais pixels; 1,5x fica nítido e bem mais leve.
      pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
      // 3D: botão "3D" ou botão direito/Ctrl + arrastar para inclinar e girar.
      maxPitch: 65,
    });
    // Sensibilidade um pouco menor que a padrão (zoom ~1,3x mais lento e menos inércia ao soltar).
    map.scrollZoom.setWheelZoomRate(1 / 600);
    map.scrollZoom.setZoomRate(1 / 140);
    map.dragPan.disable();
    map.dragPan.enable({ linearity: 0.3, maxSpeed: 1100, deceleration: 3000 });

    const overlay = new MapboxOverlay({
      interleaved: false,
      useDevicePixels: Math.min(window.devicePixelRatio || 1, 1.5),
      layers: [],
    });

    map.addControl(overlay);
    mapRef.current = map;
    overlayRef.current = overlay;

    registerLiveCameraGetter(() => {
      const currentMap = mapRef.current;
      if (!currentMap) return null;
      const c = currentMap.getCenter();
      return {
        center: [Number(c.lng.toFixed(4)), Number(c.lat.toFixed(4))],
        zoom: Number(currentMap.getZoom().toFixed(2)),
        bearing: Number(currentMap.getBearing().toFixed(1)),
        pitch: Number(currentMap.getPitch().toFixed(1)),
      };
    });

    const cancelFlight = () => {
      map.stop();
    };
    const canvas = map.getCanvas();
    canvas.addEventListener("pointerdown", cancelFlight, { passive: true });
    canvas.addEventListener("wheel", cancelFlight, { passive: true });
    canvas.addEventListener("touchstart", cancelFlight, { passive: true });

    // Avisa a chegada vinda da landing (LandingHandoff) quando o mapa já está desenhado.
    const announceDrawn = () => {
      map.once("idle", () => {
        (window as Window & { __ambianceMapDrawn?: boolean }).__ambianceMapDrawn = true;
        window.dispatchEvent(new Event("ambiance:map-drawn"));
      });
    };

    map.on("load", () => {
      setMapReady(true);
      addLightBasemap(map, basemapIds.current)
        .then(() => setBasemapReady(true))
        .catch(() => {
          // Sem o mapa de fundo, as camadas de dados continuam funcionando sobre o globo liso.
        })
        .finally(announceDrawn);
    });

    const syncExtrusion = () => {
      if (!map.getLayer("selection-extrusion")) return;
      const on = map.getPitch() > 8;
      if ((map.getLayoutProperty("selection-extrusion", "visibility") === "visible") !== on) {
        map.setLayoutProperty("selection-extrusion", "visibility", on ? "visible" : "none");
      }
    };
    map.on("pitchend", syncExtrusion);
    map.on("load", syncExtrusion);

    map.on("move", () => {
      const next = map.getZoom() >= 5.5;
      if (next !== zoomedInRef.current) {
        zoomedInRef.current = next;
        setZoomedIn(next);
      }
    });

    map.on("moveend", () => {
      const c = map.getCenter();
      updateCameraFromMap({
        center: [Number(c.lng.toFixed(4)), Number(c.lat.toFixed(4))],
        zoom: Number(map.getZoom().toFixed(2)),
        bearing: Number(map.getBearing().toFixed(1)),
        pitch: Number(map.getPitch().toFixed(1)),
      });
    });

    const ro = new ResizeObserver(() => {
      map.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      canvas.removeEventListener("pointerdown", cancelFlight);
      canvas.removeEventListener("wheel", cancelFlight);
      canvas.removeEventListener("touchstart", cancelFlight);
      registerLiveCameraGetter(null);
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
      setMapReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Execute camera commands
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !cameraCommand || cameraCommand.seq === lastHandledSeqRef.current) return;
    lastHandledSeqRef.current = cameraCommand.seq;

    const instant = prefersReducedMotion();
    if (cameraCommand.kind === "fitBounds" && cameraCommand.bbox) {
      const [minLon, minLat, maxLon, maxLat] = cameraCommand.bbox;
      const isMobile = window.innerWidth <= 768;
      const wanted = isMobile
        ? { top: 88, right: 32, bottom: 260, left: 32 }
        : freeAreaPadding({ top: 72, right: 56, bottom: 96, left: 56 });
      // A margem nunca pode ser maior que o mapa: em janela estreita (ou painel escondido) a
      // biblioteca do mapa falhava e derrubava a página inteira (tela branca).
      const padding = fitPadding(wanted, map.getContainer());
      try {
        map.fitBounds(
          [
            [minLon, minLat],
            [maxLon, maxLat],
          ],
          {
            padding,
            maxZoom: 10,
            pitch: cameraCommand.pitch ?? map.getPitch(),
            bearing: cameraCommand.bearing ?? map.getBearing(),
            duration: instant ? 0 : 1400,
            essential: false,
          },
        );
      } catch {
        map.jumpTo({ center: [(minLon + maxLon) / 2, (minLat + maxLat) / 2] });
      }
      return;
    }

    if (cameraCommand.kind === "flyTo") {
      map.flyTo({
        center: cameraCommand.center ?? camera.center,
        zoom: cameraCommand.zoom ?? camera.zoom,
        bearing: cameraCommand.bearing ?? map.getBearing(),
        pitch: cameraCommand.pitch ?? map.getPitch(),
        padding: fitPadding(freeAreaPadding({ top: 0, right: 0, bottom: 0, left: 0 }), map.getContainer()),
        duration: instant ? 0 : 1100,
        essential: false,
      });
      return;
    }

    map.jumpTo({
      center: cameraCommand.center ?? camera.center,
      zoom: cameraCommand.zoom ?? camera.zoom,
      bearing: cameraCommand.bearing ?? map.getBearing(),
      pitch: cameraCommand.pitch ?? map.getPitch(),
    });
  }, [cameraCommand, camera]);

  // Sync GeoJSON sources, paint, and visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    (map.getSource("selection-source") as maplibregl.GeoJSONSource | undefined)?.setData(
      selectionGeoJson,
    );
    (map.getSource("highlight-source") as maplibregl.GeoJSONSource | undefined)?.setData(
      highlightGeoJson,
    );
    (map.getSource("choropleth-source") as maplibregl.GeoJSONSource | undefined)?.setData(
      choroplethGeoJson,
    );
    (map.getSource("measurement-source") as maplibregl.GeoJSONSource | undefined)?.setData(
      measurementInfo.geojson,
    );

    if (map.getLayer("measurement-fill")) {
      map.setPaintProperty("measurement-fill", "fill-color", measurementInfo.color);
      map.setPaintProperty(
        "measurement-fill",
        "fill-opacity",
        measurementInfo.hasValue ? 0.52 : 0.28,
      );
    }
    if (map.getLayer("selection-extrusion")) {
      // Laranja-terra contrasta com os verdes do indicador; com medição, usa a cor da legenda.
      map.setPaintProperty(
        "selection-extrusion",
        "fill-extrusion-color",
        measurementInfo.hasValue ? measurementInfo.color : "#c2620c",
      );
    }

    for (const id of basemapIds.current.base) {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", layers.satellite ? "visible" : "none");
    }
    for (const id of basemapIds.current.labels) {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", layers.labels ? "visible" : "none");
    }
    if (map.getLayer("ufs-line")) {
      map.setLayoutProperty("ufs-line", "visibility", layers.ufBorders ? "visible" : "none");
    }
  }, [
    mapReady,
    selectionGeoJson,
    highlightGeoJson,
    choroplethGeoJson,
    measurementInfo,
    layers.satellite,
    layers.labels,
    layers.ufBorders,
    basemapReady,
  ]);

  const in3D = camera.pitch > 5;
  const deterHex = useMemo(
    () => binDeterHexagons(pipelineLayers.deter.data?.points ?? []),
    [pipelineLayers.deter.data],
  );

  // Sync deck.gl MapboxOverlay layers (flows, DETER, recent fires, facilities, anchor)
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay || !mapReady) return;

    const deckLayers: unknown[] = [];

    if (pipelineLayers.flows.enabled && pipelineLayers.flows.data?.arcs?.length) {
      const isSoy = pipelineLayers.flows.product === "soja";
      deckLayers.push(
        new ArcLayer<FlowArc>({
          id: "trase-flows",
          data: pipelineLayers.flows.data.arcs,
          pickable: true,
          getSourcePosition: (d) => d.source,
          getTargetPosition: (d) => d.target,
          // Rota pela superfície do planeta e quase colada nele: com a altura padrão, vistas de longe
          // as curvas subiam em laços enormes para fora do globo.
          greatCircle: true,
          getHeight: 0.08,
          getSourceColor: isSoy ? [217, 119, 6, 200] : [22, 163, 74, 200],
          getTargetColor: isSoy ? [251, 191, 36, 175] : [52, 211, 153, 175],
          getWidth: (d) => Math.max(1.5, Math.min(6, Math.sqrt(d.volume_t / 65000))),
          onHover: (info) => {
            if (!info.object) {
              setTooltip(null);
              return;
            }
            const arc = info.object;
            setTooltip({
              x: info.x,
              y: info.y,
              title: `${arc.origin_name} → ${arc.target_name}`,
              lines: [
                `Volume: ${formatCompactHa(arc.volume_t)} t`,
                arc.exposicao_ha ? `Exposição: ${formatCompactHa(arc.exposicao_ha)} ha` : "",
              ].filter(Boolean),
            });
          },
        }),
      );
    }

    if (pipelineLayers.deter.enabled && pipelineLayers.deter.mode === "hex" && deterHex.bins.length) {
      const { bins, radiusKm, extentKm, maxCount } = deterHex;
      // Coluna mais alta ~ 1/3 da largura da região: dá para comparar sem tapar o mapa.
      const maxElevation = Math.max(20000, extentKm * 1000 * 0.33);
      deckLayers.push(
        new ColumnLayer<DeterHexBin>({
          id: "inpe-deter-hex",
          data: bins,
          pickable: true,
          diskResolution: 6,
          angle: 30,
          radius: radiusKm * 1000,
          coverage: 0.9,
          // 2D: hexágonos planos, na cor exata da escala; 3D: colunas iluminadas que sobem.
          extruded: in3D,
          getPosition: (d) => d.position,
          getFillColor: (d) => hexColor(Math.sqrt(d.count / (maxCount || 1))),
          // No 2D as células ficam chapadas; no 3D sobem com a quantidade de alertas.
          getElevation: (d) => (in3D ? (d.count / (maxCount || 1)) * maxElevation : 0),
          updateTriggers: { getElevation: [in3D, maxCount, maxElevation] },
          transitions: { getElevation: { duration: 700, easing: (t: number) => 1 - Math.pow(1 - t, 3) } },
          material: { ambient: 0.55, diffuse: 0.55, shininess: 24, specularColor: [255, 236, 210] },
          onHover: (info) => {
            if (!info.object) {
              setTooltip(null);
              return;
            }
            const bin = info.object;
            setTooltip({
              x: info.x,
              y: info.y,
              title: `${bin.count.toLocaleString("pt-BR")} alerta${bin.count === 1 ? "" : "s"} DETER`,
              lines: [
                `${bin.areaKm2.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km² desmatados`,
                bin.municipios.join(", "),
              ].filter(Boolean),
            });
          },
        }),
      );
    } else if (pipelineLayers.deter.enabled && pipelineLayers.deter.data?.points?.length) {
      deckLayers.push(
        new ScatterplotLayer<DeterPoint>({
          id: "inpe-deter-alerts",
          data: pipelineLayers.deter.data.points,
          pickable: true,
          radiusUnits: "pixels",
          getPosition: (d) => [d.lon, d.lat],
          getRadius: (d) => Math.max(4, Math.min(11, Math.sqrt((d.area_km2 || 0.2) * 18))),
          getFillColor: [220, 38, 38, 210],
          stroked: true,
          lineWidthMinPixels: 1,
          getLineColor: [255, 255, 255, 200],
          onHover: (info) => {
            if (!info.object) {
              setTooltip(null);
              return;
            }
            const pt = info.object;
            setTooltip({
              x: info.x,
              y: info.y,
              title: `Alerta DETER · ${pt.municipio} (${pt.uf})`,
              lines: [
                `${pt.classname} · ${pt.area_km2?.toFixed(2) ?? "?"} km²`,
                `Data: ${pt.view_date} · Clique para comparar Sentinel-2`,
              ],
            });
          },
          onClick: (info) => {
            if (info.object) {
              setSelectedAlert(info.object);
            }
          },
        }),
      );
    }

    if (pipelineLayers.recentFires.enabled && pipelineLayers.recentFires.data?.points?.length) {
      deckLayers.push(
        new ScatterplotLayer<RecentFirePoint>({
          id: "inpe-recent-fires",
          data: pipelineLayers.recentFires.data.points,
          pickable: true,
          radiusUnits: "pixels",
          getPosition: (d) => [d.lon, d.lat],
          getRadius: 5,
          getFillColor: [249, 115, 22, 230],
          stroked: true,
          lineWidthMinPixels: 1.5,
          getLineColor: [254, 240, 138, 230],
          onHover: (info) => {
            if (!info.object) {
              setTooltip(null);
              return;
            }
            const f = info.object;
            setTooltip({
              x: info.x,
              y: info.y,
              title: `Foco de calor · ${f.municipality || "Brasil"} ${f.uf ? `(${f.uf})` : ""}`,
              lines: [`Satélite: ${f.satellite}`, `Detecção: ${f.detected_at}`],
            });
          },
        }),
      );
    }

    if (pipelineLayers.facilities.enabled && pipelineLayers.facilities.data?.points?.length) {
      const isSoy = pipelineLayers.facilities.chain === "soja";
      deckLayers.push(
        new ScatterplotLayer<FacilityPoint>({
          id: "agro-facilities",
          data: pipelineLayers.facilities.data.points,
          pickable: true,
          radiusUnits: "pixels",
          getPosition: (d) => [d.lon, d.lat],
          getRadius: 5.5,
          getFillColor: isSoy ? [202, 138, 4, 225] : [15, 118, 110, 225],
          stroked: true,
          lineWidthMinPixels: 1.5,
          getLineColor: [255, 255, 255, 240],
          onHover: (info) => {
            if (!info.object) {
              setTooltip(null);
              return;
            }
            const fac = info.object;
            setTooltip({
              x: info.x,
              y: info.y,
              title: fac.empresa,
              lines: [
                `${fac.tipo} · ${fac.municipio} (${fac.uf})`,
                fac.capacidade_valor
                  ? `Capacidade: ${formatCompactHa(fac.capacidade_valor)} ${fac.capacidade_unidade ?? ""}`
                  : fac.nivel_inspecao || "",
              ].filter(Boolean),
            });
          },
        }),
      );
    }

    const anchorTerritory = territorySelection
      ? getTerritoryByCode(territorySelection.code)
      : undefined;
    const anchorPos = anchorTerritory?.centroid ?? territorySelection?.centroid;
    const showAnchor = Boolean(anchorPos) && zoomedIn;
    const isMeasured =
      Boolean(activeMeasurement) &&
      activeMeasurement?.territoryCode === territorySelection?.code &&
      layers.measurementChoropleth;

    if (showAnchor && anchorPos) {
      deckLayers.push(
        new ScatterplotLayer({
          id: "territory-anchor",
          data: [{ position: anchorPos }],
          getPosition: (d: { position: [number, number] }) => d.position,
          getRadius: 7,
          radiusUnits: "pixels",
          stroked: true,
          lineWidthMinPixels: 2.5,
          getFillColor: isMeasured ? [217, 119, 6, 235] : [22, 91, 58, 225],
          getLineColor: [255, 255, 255, 255],
          pickable: false,
        }),
      );
    }

    overlay.setProps({ layers: deckLayers as never });
  }, [
    mapReady,
    zoomedIn,
    territorySelection,
    activeMeasurement,
    layers.measurementChoropleth,
    pipelineLayers.flows,
    pipelineLayers.deter,
    deterHex,
    in3D,
    pipelineLayers.recentFires,
    pipelineLayers.facilities,
    setSelectedAlert,
  ]);

  // Contextual MapBiomas 30m raster layer (only inside active investigation)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const shouldShow = Boolean(activeMeasurement) && layers.mapbiomasRaster;
    if (!shouldShow || !activeMeasurement) {
      if (map.getLayer("mapbiomas-raster-layer")) {
        map.removeLayer("mapbiomas-raster-layer");
      }
      if (map.getSource("mapbiomas-raster-source")) {
        map.removeSource("mapbiomas-raster-source");
      }
      setRasterStatus({ loading: false, error: null });
      return;
    }

    const controller = new AbortController();
    const year = Math.min(2025, Math.max(1985, activeMeasurement.selectedYear || 2025));
    const classes = layers.mapbiomasRasterMode === "soy" ? "39" : "";

    setRasterStatus({ loading: true, error: null });

    fetch(`/api/agro/mapbiomas-tiles?year=${year}&classes=${classes}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = (await res.json()) as { url?: string; error?: string };
        if (!res.ok || !body.url) {
          throw new Error(body.error || "Camada de uso da terra indisponível.");
        }
        if (!mapRef.current) return;

        if (map.getLayer("mapbiomas-raster-layer")) {
          map.removeLayer("mapbiomas-raster-layer");
        }
        if (map.getSource("mapbiomas-raster-source")) {
          map.removeSource("mapbiomas-raster-source");
        }

        map.addSource("mapbiomas-raster-source", {
          type: "raster",
          tiles: [body.url],
          tileSize: 256,
          maxzoom: 14,
          bounds: [-74, -34, -34, 6],
        });

        map.addLayer(
          {
            id: "mapbiomas-raster-layer",
            type: "raster",
            source: "mapbiomas-raster-source",
            paint: {
              "raster-opacity": layers.mapbiomasOpacity,
              "raster-fade-duration": 160,
            },
          },
          "selection-halo",
        );

        setRasterStatus({ loading: false, error: null });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setRasterStatus({
          loading: false,
          error:
            err instanceof Error
              ? err.message
              : "Não foi possível carregar a camada de uso da terra do MapBiomas.",
        });
      });

    return () => {
      controller.abort();
    };
  }, [
    mapReady,
    activeMeasurement?.territoryCode,
    activeMeasurement?.selectedYear,
    layers.mapbiomasRaster,
    layers.mapbiomasRasterMode,
    setRasterStatus,
  ]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (map.getLayer("mapbiomas-raster-layer")) {
      map.setPaintProperty("mapbiomas-raster-layer", "raster-opacity", layers.mapbiomasOpacity);
    }
  }, [mapReady, layers.mapbiomasOpacity]);

  return (
    <>
      <StarfieldBackdrop />
      <div
        ref={containerRef}
        className="map-canvas"
        aria-label="Globo e mapa geoespacial interativo do Ambiance"
      />
      {tooltip && (
        <div
          className="map-hover-tooltip"
          style={{ left: `${tooltip.x + 12}px`, top: `${tooltip.y + 12}px` }}
          role="status"
        >
          <strong>{tooltip.title}</strong>
          {tooltip.lines.map((line, idx) => (
            <div key={idx}>{line}</div>
          ))}
        </div>
      )}
    </>
  );
};
