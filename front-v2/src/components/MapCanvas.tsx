import React, { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { StarfieldBackdrop } from "./StarfieldBackdrop";
import { loadCountries, runProjectionMorph } from "./projectionMorph";
import { LayerExtension } from "@deck.gl/core";
import { MapboxOverlay } from "@deck.gl/mapbox";
import type { Layer } from "@deck.gl/core";
import { ArcLayer, ColumnLayer, IconLayer, PathLayer, ScatterplotLayer } from "@deck.gl/layers";
import "maplibre-gl/dist/maplibre-gl.css";
import { fetchBrazilGeoJson, fetchTerritoryNames } from "../api/ambianceClient";
import ufsData from "../data/ufs.json";
import { formatCompactHa, getMeasurementColor } from "../data/analytics";
import { DEFAULT_GLOBE_CAMERA, getTerritoryByCode, TERRITORIES } from "../data/demoDatasets";
import { registerLiveCameraGetter } from "../state/storage";
import { useWorkspace, VIEW_3D_BEARING, VIEW_3D_PITCH } from "../state/useWorkspaceStore";
import {
  BRAZIL_BBOX,
  createBrazilLoadingWave,
  type LoadingWave,
} from "./brazilLoadingWave";
import type { DeterPoint, FacilityPoint, FlowArc, RecentFirePoint } from "../types";

// Alturas (m) das extrusões no modo 3D.
const CHOROPLETH_MIN_HEIGHT = 1500;
const CHOROPLETH_MAX_HEIGHT = 45000;
const SELECTION_HEIGHT = 9000;
const HIGHLIGHT_HEIGHT = 12000;
const EXTRUSION_LAYERS = ["choropleth-extrusion", "highlight-extrusion", "selection-extrusion"];

// Transição 2D ⇄ 3D: a altura das extrusões acompanha a inclinação da câmera (0 no plano, cheia
// a partir de ~40°). Cada município tem um pequeno atraso próprio, tirado do código IBGE, para
// eles subirem e descerem um após o outro, e não como um bloco só.
const LIFT_PITCH_START = 4;
const LIFT_PITCH_FULL = 40;
const LIFT_SPREAD = 0.7; // fração da transição usada para espalhar os atrasos.

function liftFromPitch(pitch: number): number {
  return Math.min(1, Math.max(0, (pitch - LIFT_PITCH_START) / (LIFT_PITCH_FULL - LIFT_PITCH_START)));
}

/** Expressão 0..1 (com suavização) do quanto cada município já subiu, para o progresso `p`. */
function staggeredLift(p: number): maplibregl.ExpressionSpecification {
  const delay = [
    "/",
    ["%", ["to-number", ["coalesce", ["get", "codarea"], ["get", "code"], 0], 0], 97],
    96,
  ];
  const x = ["max", 0, ["min", 1, ["-", p * (1 + LIFT_SPREAD), ["*", delay, LIFT_SPREAD]]]];
  return ["*", x, x, ["-", 3, ["*", 2, x]]] as unknown as maplibregl.ExpressionSpecification;
}

const DETER_HEX_LAYER_ID = "inpe-deter-hex";
// Entrada dos hexágonos: quando chegam dados novos, as colunas nascem do chão, escalonadas.
const HEX_INTRO_MS = 1400;

type DeterHexScale = { maxCount: number; maxElevation: number };

/** Atraso fixo (0 a 1) de cada hexágono, tirado da posição: sempre o mesmo para a mesma célula. */
function hexDelay(position: [number, number]): number {
  const v = Math.sin(position[0] * 12.9898 + position[1] * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

/** Quanto (0 a 1, suavizado) um elemento com esse atraso já subiu, no progresso `p`. */
function staggeredEase(p: number, delay: number): number {
  const x = Math.min(1, Math.max(0, p * (1 + LIFT_SPREAD) - delay * LIFT_SPREAD));
  return x * x * (3 - 2 * x);
}

/**
 * Props dos hexágonos do DETER (deck.gl) para o progresso `p` da transição 2D ⇄ 3D: cada coluna
 * sobe com o seu próprio atraso, como os municípios. A altura é recalculada a cada quadro da
 * inclinação (são no máximo alguns milhares de células).
 */
function hexMaterial(p: number) {
  const e = p * p * (3 - 2 * p);
  return {
    ambient: 1 - 0.45 * e,
    diffuse: 0.55 * e,
    shininess: 24,
    specularColor: [Math.round(255 * e), Math.round(236 * e), Math.round(210 * e)] as [number, number, number],
  };
}

function deterHexLiftProps(p: number, scale: DeterHexScale) {
  return {
    // No plano ficam chapados, na cor exata da escala; inclinando viram colunas iluminadas.
    extruded: p > 0.001,
    // A luz entra aos poucos: com ambiente 1 e sem luz direcional a cor é a mesma do plano, então
    // a troca de chapado para coluna não dá um salto de cor no primeiro quadro.
    material: hexMaterial(p),
    getElevation: (d: DeterHexBin) =>
      (d.count / (scale.maxCount || 1)) * scale.maxElevation * staggeredEase(p, hexDelay(d.position)),
    updateTriggers: { getElevation: [scale.maxCount, scale.maxElevation, p] },
  };
}

// Espessura mínima (m) das extrusões visíveis. Rente ao chão, o topo das colunas disputava a
// profundidade com a superfície do globo e o mapa listrava em zebra (coluna × preenchimento plano).
const LIFT_FLOOR_M = 3000;
// Até esse progresso da transição as colunas aparecem e o preenchimento plano some (troca suave).
const LIFT_CROSSFADE = 0.15;
// Opacidade cheia de cada extrusão e de cada preenchimento plano que ela substitui no 3D.
const EXTRUSION_OPACITY: Record<string, number> = {
  "choropleth-extrusion": 0.9,
  "highlight-extrusion": 0.85,
  "selection-extrusion": 0.88,
};
const FLAT_FILL_OPACITY: Record<string, number> = {
  "choropleth-fill": 0.64,
  "highlight-fill": 0.25,
  "selection-fill": 0.12,
};

function applyExtrusionLift(
  map: maplibregl.Map,
  p: number,
  selectionBase: number,
  measurementOpacity: number,
): void {
  const visible = p > 0.001;
  // Troca suave: as colunas ganham opacidade enquanto o plano embaixo delas some.
  const fade = Math.min(1, p / LIFT_CROSSFADE);
  for (const id of EXTRUSION_LAYERS) {
    if (!map.getLayer(id)) continue;
    if ((map.getLayoutProperty(id, "visibility") === "visible") !== visible) {
      map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
    }
    if (visible) map.setPaintProperty(id, "fill-extrusion-opacity", EXTRUSION_OPACITY[id] * fade);
  }
  for (const [id, opacity] of Object.entries(FLAT_FILL_OPACITY)) {
    if (map.getLayer(id)) map.setPaintProperty(id, "fill-opacity", opacity * (1 - fade));
  }
  if (map.getLayer("measurement-fill")) {
    map.setPaintProperty("measurement-fill", "fill-opacity", measurementOpacity * (1 - fade));
  }
  if (!visible) return;
  const lift = staggeredLift(p);
  const floored = (full: unknown) =>
    ["max", LIFT_FLOOR_M, ["*", full, lift]] as unknown as maplibregl.ExpressionSpecification;
  if (map.getLayer("choropleth-extrusion")) {
    map.setPaintProperty(
      "choropleth-extrusion",
      "fill-extrusion-height",
      floored(["coalesce", ["get", "height"], CHOROPLETH_MIN_HEIGHT]),
    );
  }
  if (map.getLayer("highlight-extrusion")) {
    map.setPaintProperty("highlight-extrusion", "fill-extrusion-height", floored(HIGHLIGHT_HEIGHT));
  }
  if (map.getLayer("selection-extrusion")) {
    // A tampa do município selecionado usa o mesmo atraso da coluna dele (o atraso sai do código
    // IBGE) e começa exatamente no topo dela (que também respeita a espessura mínima): sobe
    // colada, sem afundar na coluna nem flutuar.
    const base =
      selectionBase > 0 ? ["max", LIFT_FLOOR_M, ["*", selectionBase, lift]] : 0;
    map.setPaintProperty(
      "selection-extrusion",
      "fill-extrusion-base",
      base as unknown as maplibregl.ExpressionSpecification,
    );
    map.setPaintProperty("selection-extrusion", "fill-extrusion-height", [
      "max",
      ["+", base, LIFT_FLOOR_M],
      ["*", selectionBase + SELECTION_HEIGHT, lift],
    ] as unknown as maplibregl.ExpressionSpecification);
  }
}

// Tempo mínimo da onda de carregamento: respostas rápidas (gravadas) não fazem a tela piscar.
const LOADER_MIN_MS = 2500;
// Mundo claro (o mesmo mapa Positron do Explorar), no lugar da imagem de satélite. As imagens
// prontas (raster) do Carto pedem chave; o estilo vetorial é livre e é o que o Explorar usa.
const POSITRON_STYLE = "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";

function localizeTextFieldExpr(expr: unknown): unknown {
  if (!Array.isArray(expr)) return expr;
  if (expr.length === 2 && expr[0] === "get" && expr[1] === "name:en") {
    return ["coalesce", ["get", "name:pt"], ["get", "name:en"]];
  }
  const out: unknown[] = [];
  for (const item of expr) {
    if (
      expr[0] === "coalesce" &&
      Array.isArray(item) &&
      item.length === 2 &&
      item[0] === "get" &&
      item[1] === "name:en"
    ) {
      out.push(["get", "name:pt"], ["get", "name:en"]);
    } else {
      out.push(localizeTextFieldExpr(item));
    }
  }
  return out;
}

function localizeSymbolLayer(layer: maplibregl.LayerSpecification): maplibregl.LayerSpecification {
  if (layer.type !== "symbol" || !layer.layout || !("text-field" in layer.layout)) return layer;
  const rawField = (layer.layout as Record<string, unknown>)["text-field"];
  if (rawField === undefined) return layer;
  let localized = localizeTextFieldExpr(rawField);
  if (!JSON.stringify(localized).includes('"name:pt"')) {
    localized = ["coalesce", ["get", "name:pt"], localized];
  }
  return {
    ...layer,
    layout: {
      ...(layer.layout as Record<string, unknown>),
      "text-field": localized,
    },
  } as maplibregl.LayerSpecification;
}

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
  const firstOwn = map.getLayer("ufs-hover") ? "ufs-hover" : undefined;
  for (const original of style.layers) {
    if (map.getLayer(original.id)) continue;
    const layer = localizeSymbolLayer(recolorBasemapLayer(original));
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

// Extensão de shader GPU que aplica interseção exata raio-esfera (câmera -> vértice do arco vs
// esfera terrestre) em cada frame. Qualquer trecho do arco cuja linha de visão passe por trás do
// globo é descartado no fragment shader em tempo real conforme o usuário gira o mapa.
class GlobeOcclusionExtension extends LayerExtension {
  static extensionName = "GlobeOcclusionExtension";

  getShaders() {
    return {
      inject: {
        "vs:#decl": /* glsl */ `
out float vGlobeClearance;
`,
        "vs:DECKGL_FILTER_GL_POSITION": /* glsl */ `
if (project.projectionMode == PROJECTION_MODE_GLOBE) {
  vec3 _eye = project.cameraPosition;
  vec3 _pos = geometry.position.xyz;
  vec3 _ray = _pos - _eye;
  float _rayLen2 = dot(_ray, _ray);
  float _clearance = 100.0;
  if (_rayLen2 > 0.0) {
    float _t = clamp(-dot(_eye, _ray) / _rayLen2, 0.0, 1.0);
    if (_t < 0.999) {
      vec3 _closest = _eye + _ray * _t;
      _clearance = length(_closest) - GLOBE_RADIUS * 0.997;
    }
  }
  vGlobeClearance = _clearance;
} else {
  vGlobeClearance = 100.0;
}
`,
        "fs:#decl": /* glsl */ `
in float vGlobeClearance;
`,
        "fs:DECKGL_FILTER_COLOR": /* glsl */ `
if (vGlobeClearance < 0.0) {
  discard;
}
`,
      },
    };
  }
}

const GLOBE_OCCLUSION_EXTENSIONS = [new GlobeOcclusionExtension()];

// Módulo de shader GPU para animar pulsos direcionais (cometa com cauda) saindo da origem
// (uv.x = 0) em direção ao destino (uv.x = 1) ao longo de cada arco de exportação.
const flowAnimationModule = {
  name: "flowAnimation",
  fs: /* glsl */ `uniform flowAnimationUniforms { float phase; } flowAnimation;`,
  uniformTypes: { phase: "f32" as const },
  inject: {
    "fs:DECKGL_FILTER_COLOR": /* glsl */ `
if (picking.isActive < 0.5) {
  float wave = fract(geometry.uv.x * 2.0 - flowAnimation.phase);
  // Cauda longa atrás (0..0.85) e frente brilhante apontando para o destino (0.85..1.0)
  float tail = smoothstep(0.15, 0.86, wave) * smoothstep(1.0, 0.88, wave);
  color.rgb = mix(color.rgb, vec3(1.0, 0.97, 0.86), tail * 0.62);
  color.a = mix(color.a * 0.48, min(1.0, color.a * 1.25 + 0.18), tail);
}
`,
  },
};

class AnimatedFlowArcLayer<DataT = FlowArc> extends ArcLayer<DataT, { phase?: number }> {
  static layerName = "AnimatedFlowArcLayer";
  static defaultProps = {
    ...ArcLayer.defaultProps,
    phase: 0,
  };

  getShaders() {
    const shaders = super.getShaders();
    return {
      ...shaders,
      modules: [...(shaders.modules || []), flowAnimationModule],
    };
  }

  draw(options: Parameters<ArcLayer<DataT>["draw"]>[0]) {
    const model = (this.state as { model?: { shaderInputs?: { setProps: (p: unknown) => void } } }).model;
    model?.shaderInputs?.setProps({ flowAnimation: { phase: this.props.phase ?? 0 } });
    super.draw(options);
  }
}

// Satélite minimalista de observação terrestre em órbita inclinada ao redor do globo.
const SAT_ALTITUDE_M = 900_000;
const SAT_INCLINATION_RAD = (58 * Math.PI) / 180;
const SAT_ORBIT_PERIOD_MS = 56_000;
const SAT_BASE_SIZE = 40;
const SAT_ICON_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
    <g transform="rotate(-24 32 32)">
      <rect x="4" y="25" width="18" height="14" rx="2" fill="#2563eb" stroke="#dbeafe" stroke-width="1.6"/>
      <line x1="10" y1="25" x2="10" y2="39" stroke="#93c5fd" stroke-width="1"/>
      <line x1="16" y1="25" x2="16" y2="39" stroke="#93c5fd" stroke-width="1"/>
      <line x1="4" y1="32" x2="22" y2="32" stroke="#93c5fd" stroke-width="1"/>
      <rect x="42" y="25" width="18" height="14" rx="2" fill="#2563eb" stroke="#dbeafe" stroke-width="1.6"/>
      <line x1="48" y1="25" x2="48" y2="39" stroke="#93c5fd" stroke-width="1"/>
      <line x1="54" y1="25" x2="54" y2="39" stroke="#93c5fd" stroke-width="1"/>
      <line x1="42" y1="32" x2="60" y2="32" stroke="#93c5fd" stroke-width="1"/>
      <line x1="22" y1="32" x2="42" y2="32" stroke="#e2e8f0" stroke-width="2.4"/>
      <rect x="26" y="24" width="12" height="16" rx="2.5" fill="#f8fafc" stroke="#475569" stroke-width="1.6"/>
      <rect x="28.5" y="27" width="7" height="5" rx="1" fill="#f59e0b"/>
      <circle cx="32" cy="36.5" r="2.2" fill="#38bdf8"/>
    </g>
  </svg>`,
)}`;

function satellitePositionAt(timeMs: number): [number, number, number] {
  const phase = (timeMs / SAT_ORBIT_PERIOD_MS) * Math.PI * 2;
  const nodeLon = -0.95 + (timeMs / (SAT_ORBIT_PERIOD_MS * 18)) * Math.PI * 2;
  const cosP = Math.cos(phase);
  const sinP = Math.sin(phase);
  const xOrb = cosP;
  const yOrb = sinP * Math.cos(SAT_INCLINATION_RAD);
  const zOrb = sinP * Math.sin(SAT_INCLINATION_RAD);
  const lat = (Math.asin(Math.max(-1, Math.min(1, zOrb))) * 180) / Math.PI;
  let lon = ((Math.atan2(yOrb, xOrb) + nodeLon) * 180) / Math.PI;
  lon = ((((lon + 180) % 360) + 360) % 360) - 180;
  return [lon, lat, SAT_ALTITUDE_M];
}

function buildSatelliteLayers(timeMs: number, showTrail: boolean, sizePx = SAT_BASE_SIZE): unknown[] {
  const pos = satellitePositionAt(timeMs);
  const layers: unknown[] = [];

  if (showTrail) {
    const trailPoints: [number, number, number][] = [];
    const steps = 22;
    const spanMs = 7500;
    for (let i = steps; i >= 0; i--) {
      trailPoints.push(satellitePositionAt(timeMs - (i / steps) * spanMs));
    }
    const segments: [number, number, number][][] = [];
    let current: [number, number, number][] = [trailPoints[0]];
    for (let i = 1; i < trailPoints.length; i++) {
      if (Math.abs(trailPoints[i][0] - trailPoints[i - 1][0]) > 180) {
        if (current.length > 1) segments.push(current);
        current = [trailPoints[i]];
      } else {
        current.push(trailPoints[i]);
      }
    }
    if (current.length > 1) segments.push(current);

    if (segments.length > 0) {
      layers.push(
        new PathLayer<[number, number, number][]>({
          id: "orbiting-satellite-trail",
          data: segments,
          pickable: false,
          getPath: (d) => d,
          getColor: [147, 197, 253, 115],
          getWidth: 1.6,
          widthUnits: "pixels",
          capRounded: true,
          extensions: GLOBE_OCCLUSION_EXTENSIONS,
          parameters: {
            depthCompare: "less-equal",
            depthWriteEnabled: false,
          },
        }),
      );
    }
  }

  layers.push(
    new IconLayer<{ position: [number, number, number] }>({
      id: "orbiting-satellite",
      data: [{ position: pos }],
      pickable: false,
      billboard: true,
      getPosition: (d) => d.position,
      getIcon: () => ({
        url: SAT_ICON_URL,
        width: 64,
        height: 64,
        anchorX: 32,
        anchorY: 32,
      }),
      sizeUnits: "pixels",
      getSize: sizePx,
      getColor: [255, 255, 255, 240],
      parameters: {
        depthCompare: "less-equal",
        depthWriteEnabled: false,
      },
    }),
  );

  return layers;
}

function arcAngularDegrees(source: [number, number], target: [number, number]): number {
  const rad = Math.PI / 180;
  const lat1 = source[1] * rad;
  const lat2 = target[1] * rad;
  const dLon = (target[0] - source[0]) * rad;
  const cosD = Math.sin(lat1) * Math.sin(lat2) + Math.cos(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return Math.acos(Math.max(-1, Math.min(1, cosD))) / rad;
}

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

const territoryValueFormat = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 });

function indicatorLines(label: string, year: number | string, unit: string, value: number | null): string[] {
  return [
    `${label} · ${year}`,
    value === null ? "Sem dados neste recorte" : `${territoryValueFormat.format(value)} ${unit}`.trim(),
  ];
}

function geometryBounds(geom: GeoJSON.Geometry): {
  bbox?: [number, number, number, number];
  centroid?: [number, number];
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const visit = (coords: unknown): void => {
    if (!Array.isArray(coords) || coords.length === 0) return;
    if (typeof coords[0] === "number" && typeof coords[1] === "number") {
      minX = Math.min(minX, coords[0]);
      minY = Math.min(minY, coords[1]);
      maxX = Math.max(maxX, coords[0]);
      maxY = Math.max(maxY, coords[1]);
      return;
    }
    for (const item of coords) visit(item);
  };
  if ("coordinates" in geom) visit(geom.coordinates);
  if (!Number.isFinite(minX)) return {};
  return {
    bbox: [minX, minY, maxX, maxY],
    centroid: [(minX + maxX) / 2, (minY + maxY) / 2],
  };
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
    agroMeta,
    evolution,
    selectionTool,
    selectedTerritories,
    toggleTerritoryInSelection,
    updateCameraFromMap,
    setRasterStatus,
    setMunicipalityGeoLoading,
    setSelectedAlert,
    windows,
    layoutMode,
    mapProjection,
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
  const satActiveRef = useRef(false);
  const showSatTrailRef = useRef(true);
  const [mapReady, setMapReady] = useState(false);
  const [basemapReady, setBasemapReady] = useState(false);
  const basemapIds = useRef<{ base: string[]; labels: string[] }>({ base: [], labels: [] });
  // Só muda ao cruzar o zoom 5,5 (marcador do município). Antes um estado de zoom mudava a cada quadro
  // do movimento e reconstruía todas as camadas de dados ~60 vezes por segundo: era o travamento.
  const [zoomedIn, setZoomedIn] = useState(camera.zoom >= 5.5);
  const zoomedInRef = useRef(camera.zoom >= 5.5);
  const [brazilGeo, setBrazilGeo] = useState<GeoJSON.FeatureCollection | null>(null);
  const [territoryNames, setTerritoryNames] = useState<Awaited<ReturnType<typeof fetchTerritoryNames>> | null>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const [territoryTooltip, setTerritoryTooltip] = useState<TooltipState | null>(null);
  const [projAnim, setProjAnim] = useState<
    | null
    | { kind: "to-flat"; phase: "folding" | "settling" }
    | { kind: "to-globe"; phase: "folding" | "settling" }
  >(null);
  const prevProjectionRef = useRef(mapProjection);
  // Transição com os países voando: contornos (carregados em segundo plano) e a camada de desenho.
  const countriesRef = useRef<Awaited<ReturnType<typeof loadCountries>> | null>(null);
  const morphCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [morphPhase, setMorphPhase] = useState<null | "flying" | "revealing">(null);
  useEffect(() => {
    let alive = true;
    loadCountries()
      .then((countries) => {
        if (alive) countriesRef.current = countries;
      })
      .catch(() => {
        // Sem os contornos, a troca de projeção usa a transição antiga.
      });
    return () => {
      alive = false;
    };
  }, []);
  const lastHandledSeqRef = useRef<number>(0);

  const temporal = evolution?.visible ? evolution.temporal : null;
  const temporalFrame = temporal && evolution ? temporal.frames[evolution.index] : null;

  // Carregamento: enquanto alguma pergunta espera a resposta, o mapa mostra o Brasil com os
  // estados subindo e descendo (brazilLoadingWave). Os comandos de câmera que chegam nesse meio
  // tempo esperam a onda terminar; o último deles enquadra a resposta.
  const answerPending = useMemo(
    () => windows.some((w) => w.chat?.messages[w.chat.messages.length - 1]?.pending),
    [windows],
  );
  const [loaderActive, setLoaderActive] = useState(false);
  const loaderActiveRef = useRef(false);
  loaderActiveRef.current = loaderActive;
  const loaderStartedAtRef = useRef(0);
  const waveRef = useRef<LoadingWave | null>(null);
  // Inclinação e giro de antes do carregamento, devolvidos quando ele termina.
  const restoreViewRef = useRef<{ pitch: number; bearing: number } | null>(null);
  // Transição 2D ⇄ 3D: último progresso aplicado e a base da tampa do município selecionado.
  const liftRef = useRef(-1);
  const selectionBaseRef = useRef(0);
  // Opacidade do preenchimento da medição no 2D (muda com a resposta; some no 3D).
  const measurementOpacityRef = useRef(0.5);
  // Camadas do deck.gl desenhadas por último (sem o satélite), para trocar só os hexágonos a cada
  // quadro da inclinação sem refazer todas; o loop de animação também parte delas.
  const deckLayersRef = useRef<Layer[]>([]);
  /** Junta o satélite decorativo (quando ativo) às camadas de dados. */
  const withSatellite = (layers: Layer[]): unknown[] =>
    satActiveRef.current ? [...layers, ...buildSatelliteLayers(performance.now(), showSatTrailRef.current)] : layers;
  const deterHexScaleRef = useRef<DeterHexScale>({ maxCount: 1, maxElevation: 0 });
  const currentLift = (map: maplibregl.Map) =>
    loaderActiveRef.current ? 0 : Math.round(liftFromPitch(map.getPitch()) * 100) / 100;
  // Entrada dos hexágonos: início da animação (null = parada) e o quadro agendado.
  const hexIntroStartRef = useRef<number | null>(null);
  const hexIntroRafRef = useRef(0);
  const lastDeterHexRef = useRef<unknown>(null);
  /** Progresso dos hexágonos: o da inclinação, limitado pela entrada enquanto ela corre. */
  const hexLift = (map: maplibregl.Map) => {
    const p = currentLift(map);
    const start = hexIntroStartRef.current;
    if (start === null) return p;
    return Math.min(p, Math.min(1, (performance.now() - start) / HEX_INTRO_MS));
  };
  const updateDeterHex = (map: maplibregl.Map) => {
    const overlay = overlayRef.current;
    if (!overlay || !deckLayersRef.current.some((layer) => layer.id === DETER_HEX_LAYER_ID)) return;
    const p = hexLift(map);
    deckLayersRef.current = deckLayersRef.current.map((layer) =>
      layer.id === DETER_HEX_LAYER_ID
        ? (layer as ColumnLayer<DeterHexBin>).clone(deterHexLiftProps(p, deterHexScaleRef.current))
        : layer,
    );
    overlay.setProps({ layers: withSatellite(deckLayersRef.current) as never });
  };
  const startHexIntro = (map: maplibregl.Map) => {
    cancelAnimationFrame(hexIntroRafRef.current);
    if (prefersReducedMotion()) {
      hexIntroStartRef.current = null;
      return;
    }
    hexIntroStartRef.current = performance.now();
    const tick = () => {
      const start = hexIntroStartRef.current;
      if (start === null || mapRef.current !== map) return;
      // No plano não há o que subir: a entrada para, e quem faz as colunas subirem depois é a
      // própria inclinação (já escalonada).
      const done = currentLift(map) === 0 || performance.now() - start >= HEX_INTRO_MS;
      if (done) hexIntroStartRef.current = null;
      updateDeterHex(map);
      if (!done) hexIntroRafRef.current = requestAnimationFrame(tick);
    };
    hexIntroRafRef.current = requestAnimationFrame(tick);
  };
  const syncLift = (map: maplibregl.Map, force = false) => {
    const p = currentLift(map);
    if (!force && p === liftRef.current) return;
    liftRef.current = p;
    applyExtrusionLift(map, p, selectionBaseRef.current, measurementOpacityRef.current);
    updateDeterHex(map);
  };

  // Lazily fetch 5,570-municipality GeoJSON when needed by live layers or non-snapshot selection
  const needsFullGeo =
    (temporal?.mode === "areas" && temporal.grain === "municipality") ||
    pipelineLayers.choropleth.enabled ||
    highlightCodes.length > 0 ||
    (territorySelection != null && !getTerritoryByCode(territorySelection.code)) ||
    (selectionTool.active && selectionTool.granularity === "municipality") ||
    Boolean(layers.municipalityBorders) ||
    selectedTerritories.some((t) => t.kind === "municipality");

  useEffect(() => {
    if (!pipelineHealth.agroPostgres) return;
    const controller = new AbortController();
    fetchTerritoryNames(controller.signal)
      .then((names) => {
        if (!controller.signal.aborted) setTerritoryNames(names);
      })
      .catch(() => {
        // The geometry remains available when the names index is offline.
      });
    return () => controller.abort();
  }, [pipelineHealth.agroPostgres]);

  useEffect(() => {
    if (!needsFullGeo || brazilGeo || !pipelineHealth.online) return;
    let active = true;
    setMunicipalityGeoLoading(true);
    fetchBrazilGeoJson()
      .then((fc) => {
        if (active) setBrazilGeo(fc);
      })
      .catch(() => {
        // Ignore if backend unavailable
      })
      .finally(() => {
        if (active) setMunicipalityGeoLoading(false);
      });
    return () => {
      active = false;
      setMunicipalityGeoLoading(false);
    };
  }, [needsFullGeo, brazilGeo, pipelineHealth.online, setMunicipalityGeoLoading]);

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

  // Interactive pick layer for municipality selection tool and manual borders toggle
  const pickMunicipalitiesGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
    if ((!selectionTool.active || selectionTool.granularity !== "municipality") && !layers.municipalityBorders) {
      return EMPTY_FC;
    }
    if (brazilGeo) return brazilGeo;
    return {
      type: "FeatureCollection",
      features: TERRITORIES.map((t) => ({
        type: "Feature",
        properties: { codarea: t.code, name: t.name, uf: t.uf },
        geometry: t.geometry,
      })),
    };
  }, [selectionTool.active, selectionTool.granularity, layers.municipalityBorders, brazilGeo]);

  // Multi-territory selection GeoJSON (municipalities and/or states)
  const multiSelectionGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
    if (selectedTerritories.length === 0) return EMPTY_FC;
    const features: GeoJSON.Feature[] = [];
    const stateSet = new Set(selectedTerritories.filter((t) => t.kind === "state").map((t) => t.code));
    const munSet = new Set(selectedTerritories.filter((t) => t.kind === "municipality").map((t) => t.code));
    if (stateSet.size > 0) {
      for (const f of (ufsData as GeoJSON.FeatureCollection).features) {
        const sigla = String(f.properties?.sigla ?? "");
        if (stateSet.has(sigla)) {
          features.push({
            type: "Feature",
            properties: { kind: "state", code: sigla, name: String(f.properties?.nome ?? sigla) },
            geometry: f.geometry,
          });
        }
      }
    }
    if (munSet.size > 0) {
      if (brazilGeo) {
        for (const f of brazilGeo.features) {
          const code = String(f.properties?.codarea ?? "");
          if (munSet.has(code)) features.push(f);
        }
      } else {
        for (const code of munSet) {
          const local = getTerritoryByCode(code);
          if (local) {
            features.push({
              type: "Feature",
              properties: { codarea: local.code, name: local.name, uf: local.uf },
              geometry: local.geometry,
            });
          }
        }
      }
    }
    return { type: "FeatureCollection", features };
  }, [selectedTerritories, brazilGeo]);

  // Live Choropleth GeoJSON (properties carry precomputed fillColor)
  const choroplethGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
    if (temporal && temporalFrame) {
      const max = temporal.max || 1;
      const palette = agroMeta?.metrics[temporal.metric]?.palette
        || (temporal.mode === "cells" ? "reds" : "greens");
      if (temporal.mode === "cells") {
        const half = (temporal.grid_degrees ?? 0.25) / 2;
        return {
          type: "FeatureCollection",
          features: (temporalFrame.cells ?? []).flatMap(({ position: [lon, lat], value }) => value === null ? [] : [{
            type: "Feature",
            properties: { val: value, fillColor: rampColorForValue(value, max, palette) },
            geometry: { type: "Polygon", coordinates: [[
              [lon - half, lat - half], [lon + half, lat - half],
              [lon + half, lat + half], [lon - half, lat + half], [lon - half, lat - half],
            ]] },
          }]),
        };
      }
      if (temporal.mode === "areas") {
        const areas = new Map(temporalFrame.areas?.map((area) => [String(area.code), area]));
        const shapes = temporal.grain === "state" ? (ufsData as GeoJSON.FeatureCollection) : brazilGeo;
        return {
          type: "FeatureCollection",
          features: (shapes?.features ?? []).flatMap((shape) => {
            const code = String(temporal.grain === "state" ? shape.properties?.sigla : shape.properties?.codarea);
            const area = areas.get(code);
            if (!area) return [];
            return [{
              type: "Feature",
              geometry: shape.geometry,
              properties: { code, name: area.name, val: area.value, fillColor: rampColorForValue(area.value, max, palette) },
            }];
          }),
        };
      }
      return EMPTY_FC;
    }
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
          // Altura no 3D: mesma escala da cor (cortada no p95), com um mínimo para todo colorido subir.
          height: CHOROPLETH_MIN_HEIGHT + Math.min(1, Math.max(0, v / scaleMax)) * (CHOROPLETH_MAX_HEIGHT - CHOROPLETH_MIN_HEIGHT),
        },
        geometry: f.geometry,
      });
    }
    return { type: "FeatureCollection", features };
  }, [pipelineLayers.choropleth, brazilGeo, temporal, temporalFrame, agroMeta]);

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
      color: getMeasurementColor(val, activeMeasurement.unit),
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
        "pick-municipalities-source": {
          type: "geojson",
          data: EMPTY_FC,
        },
        "pick-hover-source": {
          type: "geojson",
          data: EMPTY_FC,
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
        "multi-selection-source": {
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
          id: "ufs-hover",
          type: "fill",
          source: "ufs-source",
          paint: { "fill-opacity": 0 },
        },
        {
          id: "pick-municipalities-fill",
          type: "fill",
          source: "pick-municipalities-source",
          paint: { "fill-opacity": 0.01 },
        },
        {
          id: "choropleth-fill",
          type: "fill",
          source: "choropleth-source",
          paint: {
            "fill-color": ["coalesce", ["get", "fillColor"], "#dcf2e4"],
            "fill-opacity": 0.64,
            // Opacidade muda a cada quadro da transição 2D ⇄ 3D; sem atraso.
            "fill-opacity-transition": { duration: 0 },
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
          id: "pick-municipalities-line",
          type: "line",
          source: "pick-municipalities-source",
          layout: { visibility: "none" },
          paint: {
            "line-color": "rgba(15, 68, 43, 0.55)",
            "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.45, 5, 0.85, 8, 1.35, 11, 1.8],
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
            "fill-opacity-transition": { duration: 0 },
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
            "fill-opacity-transition": { duration: 0 },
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
          id: "pick-hover-fill",
          type: "fill",
          source: "pick-hover-source",
          paint: {
            "fill-color": "#165b3a",
            "fill-opacity": 0.14,
          },
        },
        {
          id: "pick-hover-line",
          type: "line",
          source: "pick-hover-source",
          paint: {
            "line-color": "#165b3a",
            "line-width": 2,
          },
        },
        {
          id: "selection-fill",
          type: "fill",
          source: "selection-source",
          paint: {
            "fill-color": "#165B3A",
            "fill-opacity": 0.12,
            "fill-opacity-transition": { duration: 0 },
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
        {
          id: "multi-selection-fill",
          type: "fill",
          source: "multi-selection-source",
          paint: {
            "fill-color": "#165b3a",
            "fill-opacity": 0.24,
          },
        },
        {
          id: "multi-selection-halo",
          type: "line",
          source: "multi-selection-source",
          paint: {
            "line-color": "rgba(255, 255, 255, 0.92)",
            "line-width": 5,
          },
        },
        {
          id: "multi-selection-line",
          type: "line",
          source: "multi-selection-source",
          paint: {
            "line-color": "#0f442b",
            "line-width": 2.6,
          },
        },
        // No 3D todos os municípios coloridos do indicador sobem, com altura proporcional ao valor.
        {
          id: "choropleth-extrusion",
          type: "fill-extrusion",
          source: "choropleth-source",
          layout: { visibility: "none" },
          paint: {
            "fill-extrusion-color": ["coalesce", ["get", "fillColor"], "#dcf2e4"],
            "fill-extrusion-height": ["coalesce", ["get", "height"], CHOROPLETH_MIN_HEIGHT],
            "fill-extrusion-base": 0,
            "fill-extrusion-opacity": 0.9,
            // A altura muda a cada quadro da inclinação; a transição padrão a deixaria atrasada.
            "fill-extrusion-height-transition": { duration: 0 },
            "fill-extrusion-base-transition": { duration: 0 },
            "fill-extrusion-opacity-transition": { duration: 0 },
          },
        },
        // No 3D os municípios destacados pela resposta do chat também sobem (sem valor: altura única).
        {
          id: "highlight-extrusion",
          type: "fill-extrusion",
          source: "highlight-source",
          layout: { visibility: "none" },
          paint: {
            "fill-extrusion-color": "#0d9488",
            "fill-extrusion-height": HIGHLIGHT_HEIGHT,
            "fill-extrusion-base": 0,
            "fill-extrusion-opacity": 0.85,
            "fill-extrusion-height-transition": { duration: 0 },
            "fill-extrusion-base-transition": { duration: 0 },
            "fill-extrusion-opacity-transition": { duration: 0 },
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
            "fill-extrusion-height": SELECTION_HEIGHT,
            "fill-extrusion-base": 0,
            "fill-extrusion-opacity": 0.88,
            "fill-extrusion-height-transition": { duration: 0 },
            "fill-extrusion-base-transition": { duration: 0 },
            "fill-extrusion-opacity-transition": { duration: 0 },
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
    // Não dá para esperar só o "idle": com a onda de carregamento animando, o mapa nunca fica
    // parado e as nuvens ficavam na tela até o tempo limite. Basta os tiles estarem carregados.
    const announceDrawn = () => {
      let fired = false;
      const fire = () => {
        if (fired) return;
        fired = true;
        map.off("render", onRender);
        map.off("idle", fire);
        (window as Window & { __ambianceMapDrawn?: boolean }).__ambianceMapDrawn = true;
        window.dispatchEvent(new Event("ambiance:map-drawn"));
      };
      const onRender = () => {
        if (map.areTilesLoaded()) fire();
      };
      map.on("idle", fire);
      map.on("render", onRender);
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

    // Os municípios sobem e descem junto com a inclinação (botão 3D/2D ou Ctrl + arrastar).
    // Durante o carregamento só os estados da onda sobem.
    const syncExtrusion = () => syncLift(map);
    map.on("pitch", syncExtrusion);
    map.on("pitchend", syncExtrusion);
    map.on("load", () => syncLift(map, true));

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

    // Coalesce resize em 1 requestAnimationFrame e redesenha no mesmo quadro (map.redraw())
    // para evitar frames WebGL limpos/piscando ao arrastar o divisor do modo grade.
    let resizeRaf = 0;
    let lastW = el.clientWidth;
    let lastH = el.clientHeight;
    const ro = new ResizeObserver(() => {
      const nextW = el.clientWidth;
      const nextH = el.clientHeight;
      if (!nextW || !nextH || (nextW === lastW && nextH === lastH)) return;
      lastW = nextW;
      lastH = nextH;
      cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        if (!mapRef.current) return;
        map.resize();
        map.redraw();
      });
    });
    ro.observe(el);

    return () => {
      cancelAnimationFrame(resizeRaf);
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

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const choropleth = pipelineLayers.choropleth;
    const comparison = !temporal && choropleth.enabled && !choropleth.loading && !choropleth.error ? choropleth.data : null;
    const measurement = !temporal && layers.measurementChoropleth ? activeMeasurement : null;
    const layerIds = [
      ...(selectionTool.active && selectionTool.granularity === "municipality" ? ["pick-municipalities-fill"] : []),
      "measurement-fill",
      "choropleth-fill",
      "selection-extrusion",
      "selection-fill",
      "highlight-fill",
      "ufs-hover",
    ];

    function setHoverPolygon(fc: GeoJSON.FeatureCollection) {
      if (!map) return;
      (map.getSource("pick-hover-source") as maplibregl.GeoJSONSource | undefined)?.setData(fc);
    }

    function showTerritory(event: maplibregl.MapMouseEvent) {
      if (!map || map.isMoving()) return;
      const features = map.queryRenderedFeatures(event.point, { layers: layerIds });
      const feature = layerIds
        .map((id) => features.find((item) => item.layer.id === id))
        .find(Boolean);
      if (!feature) {
        setTerritoryTooltip(null);
        if (selectionTool.active) setHoverPolygon(EMPTY_FC);
        return;
      }

      const { properties } = feature;
      const x = event.point.x;
      const y = event.point.y;
      const hintLine = selectionTool.active
        ? "Clique para selecionar · Shift/Ctrl para múltiplos"
        : null;
      if (feature.layer.id === "ufs-hover") {
        const uf = String(properties.sigla);
        if (selectionTool.active && selectionTool.granularity === "state") {
          const stateShape = (ufsData as GeoJSON.FeatureCollection).features.find(
            (f) => String(f.properties?.sigla ?? "") === uf,
          );
          setHoverPolygon(
            stateShape ? { type: "FeatureCollection", features: [stateShape] } : EMPTY_FC,
          );
        } else if (selectionTool.active) {
          setHoverPolygon(EMPTY_FC);
        }
        setTerritoryTooltip({
          x,
          y,
          title: territoryNames?.states[uf] ?? String(properties.nome ?? uf),
          lines: hintLine ? [hintLine] : [],
        });
        return;
      }

      if (temporal && temporalFrame && feature.layer.id === "choropleth-fill") {
        const code = String(properties.code ?? "");
        const uf = territoryNames?.municipalities[code]?.[1];
        const title = properties.name ? (uf ? `${properties.name} · ${uf}` : properties.name) : temporal.scope;
        setTerritoryTooltip({
          x, y, title,
          lines: indicatorLines(temporal.label, temporalFrame.period, temporal.unit, properties.val),
        });
        return;
      }

      const code = String(properties.codarea ?? properties.code ?? "");
      if (selectionTool.active && selectionTool.granularity === "municipality") {
        const fullFeat = brazilGeo?.features.find((f) => String(f.properties?.codarea ?? "") === code);
        const localFeat = !fullFeat ? getTerritoryByCode(code) : undefined;
        setHoverPolygon(
          fullFeat
            ? { type: "FeatureCollection", features: [fullFeat] }
            : localFeat
              ? {
                  type: "FeatureCollection",
                  features: [{ type: "Feature", properties: { codarea: localFeat.code }, geometry: localFeat.geometry }],
                }
              : EMPTY_FC,
        );
      }
      const indexed = territoryNames?.municipalities[code];
      const local = indexed ? undefined : getTerritoryByCode(code);
      const name = indexed?.[0] ?? properties.name ?? local?.name ?? `Município IBGE ${code}`;
      const uf = indexed?.[1] ?? properties.uf ?? local?.uf;
      let lines: string[] = [];
      if (measurement?.territoryCode === code && feature.layer.id === "measurement-fill") {
        const value = measurement.series.find((point) => point.year === measurement.selectedYear)?.value ?? null;
        lines = indicatorLines(measurement.metricLabel, measurement.selectedYear, measurement.unit, value);
      } else if (comparison && Object.hasOwn(comparison.values, code)) {
        lines = indicatorLines(comparison.meta.label, comparison.year, comparison.meta.unit, comparison.values[code]);
      }
      if (hintLine) lines.push(hintLine);
      setTerritoryTooltip({ x, y, title: uf ? `${name} · ${uf}` : name, lines });
    }

    function clearHover() {
      setTerritoryTooltip(null);
      setTooltip(null);
      setHoverPolygon(EMPTY_FC);
    }

    map.on("mousemove", showTerritory);
    map.on("mouseout", clearHover);
    map.on("movestart", clearHover);
    setTerritoryTooltip(null);
    return () => {
      map.off("mousemove", showTerritory);
      map.off("mouseout", clearHover);
      map.off("movestart", clearHover);
    };
  }, [mapReady, territoryNames, brazilGeo, pipelineLayers.choropleth, activeMeasurement, layers.measurementChoropleth, temporal, temporalFrame, selectionTool.active, selectionTool.granularity]);

  // Interactive territory click selection (single or multi-select with Shift/Ctrl/Cmd)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const canvas = map.getCanvas();
    if (!selectionTool.active) {
      canvas.style.cursor = "";
      map.boxZoom.enable();
      return;
    }

    canvas.style.cursor = "crosshair";
    map.boxZoom.disable();

    const handleSelectionClick = (event: maplibregl.MapMouseEvent) => {
      const orig = event.originalEvent;
      const additive = orig.shiftKey || orig.ctrlKey || orig.metaKey || selectionTool.multiMode;

      if (selectionTool.granularity === "state") {
        const hits = map.queryRenderedFeatures(event.point, { layers: ["ufs-hover"] });
        const feat = hits[0];
        if (!feat) return;
        const sigla = String(feat.properties?.sigla ?? "").trim().toUpperCase();
        if (!sigla) return;
        const name = territoryNames?.states[sigla] ?? String(feat.properties?.nome ?? sigla);
        const stateShape = (ufsData as GeoJSON.FeatureCollection).features.find(
          (f) => String(f.properties?.sigla ?? "") === sigla,
        );
        const bounds = stateShape ? geometryBounds(stateShape.geometry) : {};
        toggleTerritoryInSelection(
          { kind: "state", code: sigla, name, uf: sigla, ...bounds },
          additive,
        );
        return;
      }

      const hits = map.queryRenderedFeatures(event.point, { layers: ["pick-municipalities-fill"] });
      const feat = hits[0];
      if (!feat) return;
      const code = String(feat.properties?.codarea ?? feat.properties?.code ?? "").trim();
      if (!code) return;
      const indexed = territoryNames?.municipalities[code];
      const local = indexed ? undefined : getTerritoryByCode(code);
      const name = indexed?.[0] ?? String(feat.properties?.name ?? local?.name ?? `Município ${code}`);
      const uf = indexed?.[1] ?? String(feat.properties?.uf ?? local?.uf ?? "");
      const fullFeature = brazilGeo?.features.find((f) => String(f.properties?.codarea ?? "") === code);
      const bounds = fullFeature
        ? geometryBounds(fullFeature.geometry)
        : local
          ? { bbox: local.bbox, centroid: local.centroid }
          : {};
      toggleTerritoryInSelection(
        { kind: "municipality", code, name, uf, ...bounds },
        additive,
      );
    };

    map.on("click", handleSelectionClick);
    return () => {
      canvas.style.cursor = "";
      map.boxZoom.enable();
      map.off("click", handleSelectionClick);
    };
  }, [mapReady, selectionTool.active, selectionTool.granularity, selectionTool.multiMode, territoryNames, brazilGeo, toggleTerritoryInSelection]);

  // Liga o carregamento quando uma pergunta fica pendente e desliga quando a resposta chega,
  // respeitando o tempo mínimo. (As nuvens ficam só na entrada vinda da landing: LandingHandoff.)
  useEffect(() => {
    if (answerPending) {
      if (!loaderActive) {
        loaderStartedAtRef.current = performance.now();
        setLoaderActive(true);
      }
      return;
    }
    if (!loaderActive) return;
    const elapsed = performance.now() - loaderStartedAtRef.current;
    const timer = window.setTimeout(
      () => setLoaderActive(false),
      Math.max(0, LOADER_MIN_MS - elapsed),
    );
    return () => window.clearTimeout(timer);
  }, [answerPending, loaderActive]);

  // Onda dos estados + câmera no Brasil. Fica antes do efeito dos comandos de câmera, que roda
  // logo depois quando o carregamento termina.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) {
      waveRef.current = null;
      return;
    }
    const instant = prefersReducedMotion();
    if (loaderActive) {
      if (!waveRef.current) waveRef.current = createBrazilLoadingWave(map, instant);
      if (!restoreViewRef.current) {
        restoreViewRef.current = { pitch: map.getPitch(), bearing: map.getBearing() };
      }
      syncLift(map, true);
      waveRef.current.start();
      const [minLon, minLat, maxLon, maxLat] = BRAZIL_BBOX;
      const isMobile = window.innerWidth <= 768;
      const wanted = isMobile
        ? { top: 72, right: 16, bottom: 200, left: 16 }
        : freeAreaPadding({ top: 72, right: 48, bottom: 140, left: 48 });
      try {
        map.fitBounds(
          [
            [minLon, minLat],
            [maxLon, maxLat],
          ],
          {
            padding: fitPadding(wanted, map.getContainer()),
            // Mesma câmera da visão 3D.
            pitch: VIEW_3D_PITCH,
            bearing: VIEW_3D_BEARING,
            duration: instant ? 0 : 1600,
            essential: false,
          },
        );
      } catch {
        map.jumpTo({ center: [-53.5, -14], pitch: VIEW_3D_PITCH, bearing: VIEW_3D_BEARING });
      }
      return;
    }

    if (!restoreViewRef.current) return;
    waveRef.current?.stop();
    syncLift(map, true);
    // Sem comando de câmera novo (pergunta sem lugar no mapa): só desfaz a inclinação.
    const hasNewCommand = cameraCommand != null && cameraCommand.seq !== lastHandledSeqRef.current;
    if (!hasNewCommand) {
      const restore = restoreViewRef.current;
      restoreViewRef.current = null;
      map.easeTo({
        pitch: restore.pitch,
        bearing: restore.bearing,
        duration: instant ? 0 : 1000,
        essential: false,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaderActive, mapReady]);

  useEffect(
    () => () => {
      waveRef.current?.dispose();
      waveRef.current = null;
    },
    [],
  );

  // Execute camera commands
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !cameraCommand || cameraCommand.seq === lastHandledSeqRef.current) return;
    // Durante o carregamento a câmera fica no Brasil; o comando roda quando a onda termina.
    if (loaderActive) return;
    lastHandledSeqRef.current = cameraCommand.seq;
    // Depois do carregamento, volta à inclinação de antes (a não ser que o comando peça outra).
    const restore = restoreViewRef.current;
    restoreViewRef.current = null;

    const instant = prefersReducedMotion();
    if (cameraCommand.kind === "fitBounds" && cameraCommand.bbox) {
      const [minLon, minLat, maxLon, maxLat] = cameraCommand.bbox;
      const isMobile = window.innerWidth <= 768;
      const wanted = isMobile
        ? { top: 88, right: 32, bottom: temporal ? 480 : 260, left: 32 }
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
            pitch: cameraCommand.pitch ?? restore?.pitch ?? map.getPitch(),
            bearing: cameraCommand.bearing ?? restore?.bearing ?? map.getBearing(),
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
        bearing: cameraCommand.bearing ?? restore?.bearing ?? map.getBearing(),
        pitch: cameraCommand.pitch ?? restore?.pitch ?? map.getPitch(),
        padding: fitPadding(freeAreaPadding({ top: 0, right: 0, bottom: 0, left: 0 }), map.getContainer()),
        duration: instant ? 0 : 1100,
        essential: false,
      });
      return;
    }

    map.jumpTo({
      center: cameraCommand.center ?? camera.center,
      zoom: cameraCommand.zoom ?? camera.zoom,
      bearing: cameraCommand.bearing ?? restore?.bearing ?? map.getBearing(),
      pitch: cameraCommand.pitch ?? restore?.pitch ?? map.getPitch(),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraCommand, camera, loaderActive]);

  // Sync GeoJSON sources, paint, and visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    (map.getSource("selection-source") as maplibregl.GeoJSONSource | undefined)?.setData(
      temporal ? EMPTY_FC : selectionGeoJson,
    );
    (map.getSource("multi-selection-source") as maplibregl.GeoJSONSource | undefined)?.setData(
      temporal ? EMPTY_FC : multiSelectionGeoJson,
    );
    (map.getSource("pick-municipalities-source") as maplibregl.GeoJSONSource | undefined)?.setData(
      temporal ? EMPTY_FC : pickMunicipalitiesGeoJson,
    );
    (map.getSource("highlight-source") as maplibregl.GeoJSONSource | undefined)?.setData(
      temporal ? EMPTY_FC : highlightGeoJson,
    );
    (map.getSource("choropleth-source") as maplibregl.GeoJSONSource | undefined)?.setData(
      choroplethGeoJson,
    );
    (map.getSource("measurement-source") as maplibregl.GeoJSONSource | undefined)?.setData(
      temporal ? EMPTY_FC : measurementInfo.geojson,
    );

    if (map.getLayer("pick-municipalities-line")) {
      map.setLayoutProperty(
        "pick-municipalities-line",
        "visibility",
        !temporal && ((selectionTool.active && selectionTool.granularity === "municipality") || Boolean(layers.municipalityBorders))
          ? "visible"
          : "none",
      );
    }
    if (!selectionTool.active) {
      (map.getSource("pick-hover-source") as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
    }

    if (map.getLayer("measurement-fill")) {
      map.setPaintProperty("measurement-fill", "fill-color", measurementInfo.color);
      measurementOpacityRef.current = measurementInfo.hasValue ? 0.52 : 0.28;
      syncLift(map, true);
    }
    if (map.getLayer("highlight-extrusion")) {
      // Município destacado que já tem coluna do indicador não ganha um segundo bloco no mesmo
      // lugar: as paredes coincidiam e a cor piscava entre o verde da coluna e o do destaque.
      const columnCodes = choroplethGeoJson.features
        .map((f) => String(f.properties?.codarea ?? ""))
        .filter(Boolean);
      // O mesmo vale para o preenchimento plano: o verde-azulado por cima do vermelho do
      // indicador virava um marrom. Nesses municípios o destaque fica só no contorno.
      const withoutColumns = columnCodes.length
        ? (["!", ["in", ["to-string", ["get", "codarea"]], ["literal", columnCodes]]] as unknown as maplibregl.FilterSpecification)
        : null;
      map.setFilter("highlight-extrusion", withoutColumns);
      if (map.getLayer("highlight-fill")) map.setFilter("highlight-fill", withoutColumns);
    }
    if (map.getLayer("selection-extrusion")) {
      // O município selecionado vira uma tampa em cima da própria coluna (coroplético ou destaque do chat).
      const selProps = selectionGeoJson.features[0]?.properties;
      const selCode = String(selProps?.code ?? selProps?.codarea ?? "");
      const selColumn = selCode
        ? choroplethGeoJson.features.find((f) => f.properties?.codarea === selCode)
        : undefined;
      const selHighlighted =
        Boolean(selCode) &&
        highlightGeoJson.features.some((f) => String(f.properties?.codarea ?? "") === selCode);
      // Com coluna do indicador, o bloco do destaque não é desenhado (filtro acima): a tampa
      // fica em cima da coluna. Sem coluna, fica em cima do bloco do destaque.
      const selBase = selColumn
        ? Number(selColumn.properties?.height ?? CHOROPLETH_MIN_HEIGHT)
        : selHighlighted
          ? HIGHLIGHT_HEIGHT
          : 0;
      selectionBaseRef.current = selBase;
      syncLift(map, true);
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
    multiSelectionGeoJson,
    pickMunicipalitiesGeoJson,
    selectionTool.active,
    selectionTool.granularity,
    highlightGeoJson,
    choroplethGeoJson,
    temporal,
    measurementInfo,
    layers.satellite,
    layers.labels,
    layers.ufBorders,
    layers.municipalityBorders,
    basemapReady,
  ]);

  // Alterna projeção entre Globo e Mapa Plano (Mercator). Com os contornos dos países carregados,
  // cada país descola de uma projeção e voa até o lugar dele na outra (projectionMorph); sem eles,
  // fica a transição antiga, que dobra e desdobra o mapa inteiro.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (prevProjectionRef.current === mapProjection) {
      try {
        map.setProjection({ type: mapProjection });
      } catch {
        // Ignora se o estilo ainda estiver carregando
      }
      return;
    }
    prevProjectionRef.current = mapProjection;

    if (prefersReducedMotion()) {
      try {
        map.setProjection({ type: mapProjection });
        map.redraw();
      } catch {
        // Ignora se o estilo ainda estiver carregando
      }
      return;
    }

    const targetZoom = (z: number) => (mapProjection === "mercator" ? Math.max(z, 1.85) : z);
    const canvas = morphCanvasRef.current;
    if (countriesRef.current && canvas) {
      const countries = countriesRef.current;
      let stop: (() => void) | null = null;
      let finished = false;
      let cancelled = false;
      let raf = 0;
      // Antes da troca a câmera vai para a vista de cima e longe da Terra (2D e o planeta inteiro à
      // vista), para ver os países voando; depois volta à inclinação e à aproximação de antes.
      const OVERVIEW_ZOOM = 2.2;
      const before = { zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
      const tilted = before.pitch > 5;
      const zoomedIn = before.zoom > OVERVIEW_ZOOM + 0.2;
      const ease = (t: number) => 1 - Math.pow(1 - t, 3);
      const zoomMs = (dz: number) => Math.min(1600, 600 + 160 * Math.abs(dz));
      const onFlat = () => {
        if (cancelled) return;
        setMorphPhase("flying");
        // Espera o canvas da animação aparecer (display) antes de medir e desenhar.
        raf = requestAnimationFrame(() => {
          stop = runProjectionMorph({
            map,
            canvas,
            countries,
            to: mapProjection,
            swap: () => {
              const z = map.getZoom();
              map.setProjection({ type: mapProjection });
              map.jumpTo({ center: map.getCenter(), zoom: targetZoom(z), pitch: map.getPitch(), bearing: map.getBearing() });
              map.redraw();
            },
            onReveal: () => setMorphPhase("revealing"),
            onDone: () => {
              finished = true;
              setMorphPhase(null);
              if ((tilted || zoomedIn) && !cancelled) {
                map.easeTo({
                  ...(zoomedIn ? { zoom: before.zoom } : {}),
                  ...(tilted ? { pitch: before.pitch, bearing: before.bearing } : {}),
                  duration: zoomedIn ? zoomMs(before.zoom - map.getZoom()) : 900,
                  easing: ease,
                });
              }
            },
          });
        });
      };
      if (tilted || zoomedIn) {
        map.once("moveend", onFlat);
        map.easeTo({
          ...(zoomedIn ? { zoom: OVERVIEW_ZOOM } : {}),
          ...(tilted ? { pitch: 0, bearing: 0 } : {}),
          duration: zoomedIn ? zoomMs(before.zoom - OVERVIEW_ZOOM) : 700,
          easing: ease,
        });
      } else {
        onFlat();
      }
      return () => {
        cancelled = true;
        map.off("moveend", onFlat);
        cancelAnimationFrame(raf);
        stop?.();
        if (!finished && !stop) {
          try {
            map.setProjection({ type: mapProjection });
          } catch {
            // Ignora se o estilo ainda estiver carregando
          }
        }
        setMorphPhase(null);
      };
    }

    const timers: number[] = [];
    const rafs: number[] = [];
    const kind = mapProjection === "mercator" ? "to-flat" : "to-globe";
    const foldMs = mapProjection === "mercator" ? 320 : 480;
    const settleTotalMs = mapProjection === "mercator" ? 900 : 1280;

    setProjAnim({ kind, phase: "folding" });

    timers.push(
      window.setTimeout(() => {
        if (mapRef.current) {
          try {
            const currentZoom = map.getZoom();
            map.setProjection({ type: mapProjection });
            map.redraw();
            map.easeTo({
              center: map.getCenter(),
              zoom: targetZoom(currentZoom),
              pitch: map.getPitch(),
              bearing: map.getBearing(),
              duration: mapProjection === "mercator" ? 600 : 900,
              easing: (t) => 1 - Math.pow(1 - t, 3),
            });
          } catch {
            // Ignora se o estilo ainda estiver carregando
          }
        }
        rafs.push(
          requestAnimationFrame(() => {
            setProjAnim({ kind, phase: "settling" });
          }),
        );
      }, foldMs),
    );

    timers.push(
      window.setTimeout(() => {
        setProjAnim(null);
      }, settleTotalMs),
    );

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      rafs.forEach((id) => cancelAnimationFrame(id));
      setProjAnim(null);
    };
  }, [mapReady, mapProjection]);

  const deterHex = useMemo(
    () => binDeterHexagons(pipelineLayers.deter.data?.points ?? []),
    [pipelineLayers.deter.data],
  );

  // Sync deck.gl MapboxOverlay layers (flows, DETER, recent fires, facilities, anchor)
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay || !mapReady) return;

    const deckLayers: unknown[] = [];

    const arcs = temporal
      ? temporalFrame?.arcs
      : pipelineLayers.flows.enabled
        ? pipelineLayers.flows.data?.arcs
        : undefined;
    if (arcs?.length) {
      const isSoy = temporal ? temporal.metric === "flows_soja" : pipelineLayers.flows.product === "soja";
      const validArcs = arcs
        .filter(
          (arc) =>
            Array.isArray(arc.source) &&
            Array.isArray(arc.target) &&
            Number.isFinite(arc.source[0]) &&
            Number.isFinite(arc.source[1]) &&
            Number.isFinite(arc.target[0]) &&
            Number.isFinite(arc.target[1]) &&
            (Math.abs(arc.source[0] - arc.target[0]) > 0.05 ||
              Math.abs(arc.source[1] - arc.target[1]) > 0.05),
        )
        .sort((a, b) => (b.volume_t || 0) - (a.volume_t || 0))
        .slice(0, 15)
        .reverse();
      const maxVol = validArcs.reduce((max, arc) => Math.max(max, arc.volume_t || 0), 1);
      const logMax = Math.log1p(maxVol);

      if (validArcs.length) {
        deckLayers.push(
          new AnimatedFlowArcLayer<FlowArc>({
            id: "trase-flows",
            data: validArcs,
            phase: 0,
            pickable: true,
            getSourcePosition: (arc) => arc.source,
            getTargetPosition: (arc) => arc.target,
            greatCircle: true,
            numSegments: 96,
            getHeight: (arc) => Math.max(0.16, Math.min(0.32, 0.14 + (arcAngularDegrees(arc.source, arc.target) / 180) * 0.18)),
            getSourceColor: (arc) => {
              const weight = logMax > 0 ? Math.log1p(Math.max(0, arc.volume_t || 0)) / logMax : 1;
              return isSoy ? [217, 119, 6, Math.round(95 + weight * 145)] : [22, 163, 74, Math.round(95 + weight * 145)];
            },
            getTargetColor: (arc) => {
              const weight = logMax > 0 ? Math.log1p(Math.max(0, arc.volume_t || 0)) / logMax : 1;
              return isSoy ? [251, 191, 36, Math.round(80 + weight * 135)] : [52, 211, 153, Math.round(80 + weight * 135)];
            },
            getWidth: (arc) => {
              const weight = logMax > 0 ? Math.log1p(Math.max(0, arc.volume_t || 0)) / logMax : 0.5;
              return 1.6 + weight * 3.8;
            },
            widthUnits: "pixels",
            autoHighlight: true,
            highlightColor: [255, 255, 255, 240],
            extensions: GLOBE_OCCLUSION_EXTENSIONS,
            parameters: { depthCompare: "less-equal", depthWriteEnabled: false },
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
                  temporalFrame ? `Período: ${temporalFrame.period}` : "",
                  arc.exposicao_ha ? `Exposição: ${formatCompactHa(arc.exposicao_ha)} ha` : "",
                ].filter(Boolean),
              });
            },
          }),
        );

        const destinations = new Map<string, { target: [number, number]; name: string; volume_t: number; exposicao_ha: number }>();
        for (const arc of validArcs) {
          const key = arc.target_id || arc.target_name;
          const destination = destinations.get(key);
          if (destination) {
            destination.volume_t += arc.volume_t || 0;
            destination.exposicao_ha += arc.exposicao_ha || 0;
          } else {
            destinations.set(key, {
              target: arc.target,
              name: arc.target_name,
              volume_t: arc.volume_t || 0,
              exposicao_ha: arc.exposicao_ha || 0,
            });
          }
        }
        deckLayers.push(
          new ScatterplotLayer({
            id: "trase-flow-targets",
            data: [...destinations.values()],
            pickable: true,
            billboard: true,
            radiusUnits: "pixels",
            getPosition: (destination: { target: [number, number] }) => destination.target,
            getRadius: (destination: { volume_t: number }) => {
              const weight = logMax > 0 ? Math.log1p(Math.max(0, destination.volume_t)) / logMax : 0.5;
              return 3.5 + weight * 4.5;
            },
            getFillColor: isSoy ? [245, 158, 11, 230] : [16, 185, 129, 230],
            stroked: true,
            lineWidthMinPixels: 1.5,
            getLineColor: [255, 255, 255, 235],
            parameters: { depthCompare: "less-equal" },
            onHover: (info) => {
              const destination = info.object as { name: string; volume_t: number; exposicao_ha: number } | undefined;
              if (!destination) {
                setTooltip(null);
                return;
              }
              setTooltip({
                x: info.x,
                y: info.y,
                title: `Destino · ${destination.name}`,
                lines: [
                  `Volume: ${formatCompactHa(destination.volume_t)} t`,
                  destination.exposicao_ha ? `Exposição: ${formatCompactHa(destination.exposicao_ha)} ha` : "",
                ].filter(Boolean),
              });
            },
          }),
        );
      }
    }

    if (!temporal && pipelineLayers.deter.enabled && pipelineLayers.deter.mode === "hex" && deterHex.bins.length) {
      const { bins, radiusKm, extentKm, maxCount } = deterHex;
      // Coluna mais alta ~ 1/3 da largura da região: dá para comparar sem tapar o mapa.
      const maxElevation = Math.max(20000, extentKm * 1000 * 0.33);
      deterHexScaleRef.current = { maxCount, maxElevation };
      // Dados novos: as colunas começam no chão e sobem (startHexIntro, logo abaixo).
      const isNewData = lastDeterHexRef.current !== deterHex;
      if (isNewData && mapRef.current) {
        hexIntroStartRef.current = performance.now();
      }
      deckLayers.push(
        new ColumnLayer<DeterHexBin>({
          id: DETER_HEX_LAYER_ID,
          data: bins,
          pickable: true,
          diskResolution: 6,
          angle: 30,
          radius: radiusKm * 1000,
          coverage: 0.9,
          getPosition: (d) => d.position,
          getFillColor: (d) => hexColor(Math.sqrt(d.count / (maxCount || 1))),
          // Altura (proporcional aos alertas) e relevo seguem a inclinação da câmera, com atraso
          // por célula (deterHexLiftProps / syncLift).
          ...deterHexLiftProps(mapRef.current ? hexLift(mapRef.current) : 0, deterHexScaleRef.current),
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
    } else if (!temporal && pipelineLayers.deter.enabled && pipelineLayers.deter.data?.points?.length) {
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

    if (!temporal && pipelineLayers.recentFires.enabled && pipelineLayers.recentFires.data?.points?.length) {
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

    if (!temporal && pipelineLayers.facilities.enabled && pipelineLayers.facilities.data?.points?.length) {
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
    const showAnchor = !temporal && Boolean(anchorPos) && zoomedIn;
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

    deckLayersRef.current = deckLayers as Layer[];
    overlay.setProps({ layers: withSatellite(deckLayersRef.current) as never });
    const hasHex = deckLayersRef.current.some((layer) => layer.id === DETER_HEX_LAYER_ID);
    if (hasHex && lastDeterHexRef.current !== deterHex && mapRef.current) startHexIntro(mapRef.current);
    lastDeterHexRef.current = hasHex ? deterHex : null;
  }, [
    mapReady,
    zoomedIn,
    territorySelection,
    activeMeasurement,
    layers.measurementChoropleth,
    pipelineLayers.flows,
    temporal,
    temporalFrame,
    pipelineLayers.deter,
    deterHex,
    pipelineLayers.recentFires,
    pipelineLayers.facilities,
    setSelectedAlert,
  ]);

  // Loop leve de animação na GPU: satélite em órbita (no modo globo) + fluxo animado nos arcos de exportação.
  useEffect(() => {
    const overlay = overlayRef.current;
    const flowsActive = Boolean(pipelineLayers.flows.enabled && pipelineLayers.flows.data?.arcs?.length);
    const shouldShowSat = mapReady && mapProjection === "globe" && !zoomedIn;
    satActiveRef.current = shouldShowSat;
    showSatTrailRef.current = !flowsActive;

    const buildAnimatedLayers = (now: number) => {
      const phase = prefersReducedMotion() ? 0 : (now / 2600) % 1;
      const base = flowsActive
        ? deckLayersRef.current.map((layer) =>
            layer instanceof AnimatedFlowArcLayer ? layer.clone({ phase }) : layer,
          )
        : deckLayersRef.current;
      const sat = shouldShowSat ? buildSatelliteLayers(prefersReducedMotion() ? 0 : now, showSatTrailRef.current) : [];
      return [...base, ...sat];
    };

    if (!overlay || (!shouldShowSat && !flowsActive)) {
      if (overlay && mapReady) {
        overlay.setProps({ layers: [...deckLayersRef.current] as never });
      }
      return;
    }

    if (prefersReducedMotion()) {
      overlay.setProps({ layers: buildAnimatedLayers(0) as never });
      return;
    }

    let rafId = 0;
    let lastTick = 0;
    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (document.hidden || now - lastTick < 28) return;
      lastTick = now;
      const ov = overlayRef.current;
      if (!ov) return;
      ov.setProps({ layers: buildAnimatedLayers(now) as never });
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [mapReady, mapProjection, zoomedIn, pipelineLayers.flows.enabled, pipelineLayers.flows.data]);


  // MapBiomas raster uses the requested year, land_cover temporal frame, or active investigation year.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const isLandCoverTemporal = temporal?.metric === "land_cover";
    const temporalYear =
      isLandCoverTemporal && temporalFrame && /^\d{4}$/.test(temporalFrame.period)
        ? Number(temporalFrame.period)
        : undefined;
    const requestedYear = temporalYear ?? layers.mapbiomasRasterYear ?? activeMeasurement?.selectedYear ?? 2025;
    if (map.getLayer("mapbiomas-raster-layer")) map.removeLayer("mapbiomas-raster-layer");
    if (map.getSource("mapbiomas-raster-source")) map.removeSource("mapbiomas-raster-source");
    if ((temporal && !isLandCoverTemporal) || !layers.mapbiomasRaster || !requestedYear) {
      setRasterStatus({ loading: false, error: null });
      return;
    }

    const controller = new AbortController();
    const year = Math.min(2025, Math.max(1985, requestedYear));
    const classes = isLandCoverTemporal && temporal?.classes?.length
      ? temporal.classes.join(",")
      : layers.mapbiomasRasterClasses && layers.mapbiomasRasterClasses.length > 0
        ? layers.mapbiomasRasterClasses.join(",")
        : layers.mapbiomasRasterMode === "soy"
          ? "39"
          : "";

    setRasterStatus({ loading: true, error: null });

    fetch(`/api/agro/mapbiomas-tiles?year=${year}&classes=${classes}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = (await res.json()) as { url?: string; error?: string };
        if (!res.ok || !body.url) {
          throw new Error(body.error || "Camada raster indisponível.");
        }
        if (controller.signal.aborted || mapRef.current !== map) return;

        map.addSource("mapbiomas-raster-source", {
          type: "raster",
          tiles: [body.url],
          tileSize: 256,
          maxzoom: 14,
          bounds: [-74, -34, -34, 6],
        });

        const beforeLayer = map.getLayer("pick-municipalities-line")
          ? "pick-municipalities-line"
          : map.getLayer("ufs-line")
            ? "ufs-line"
            : "selection-halo";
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
          beforeLayer,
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
              : "Não foi possível carregar os tiles 30 m do MapBiomas.",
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
    layers.mapbiomasRasterYear,
    layers.mapbiomasRasterClasses,
    temporal,
    temporalFrame,
    setRasterStatus,
  ]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (map.getLayer("mapbiomas-raster-layer")) {
      map.setPaintProperty("mapbiomas-raster-layer", "raster-opacity", layers.mapbiomasOpacity);
    }
  }, [mapReady, layers.mapbiomasOpacity]);

  const hover = tooltip ?? territoryTooltip;
  const stageW = containerRef.current?.clientWidth ?? window.innerWidth;
  const stageH = containerRef.current?.clientHeight ?? window.innerHeight;
  const hoverTipW = Math.min(280, Math.max(180, stageW - 24));
  const hoverOnLeft = hover && hover.x + hoverTipW + 16 > stageW;
  const hoverLeft = hover
    ? Math.max(12, Math.min(stageW - hoverTipW - 12, hoverOnLeft ? hover.x - hoverTipW - 12 : hover.x + 12))
    : 0;
  const hoverAbove = hover && hover.y + 125 > stageH;
  const mapCanvasClass = morphPhase
    ? `map-canvas is-morph-${morphPhase}`
    : projAnim
      ? `map-canvas is-${projAnim.kind}-${projAnim.phase}`
      : "map-canvas";

  return (
    <>
      <div className={`map-starfield-wrap ${mapProjection === "mercator" ? "is-hidden" : ""}`} aria-hidden="true">
        <StarfieldBackdrop />
      </div>
      <div
        ref={containerRef}
        className={mapCanvasClass}
        aria-label="Globo e mapa geoespacial interativo do Ambiance"
      />
      <canvas
        ref={morphCanvasRef}
        className={`map-morph-canvas ${morphPhase ? "is-active" : ""}`}
        aria-hidden="true"
      />
      {loaderActive && (
        <div className="map-loading-banner" role="status" aria-live="polite">
          <span>Carregando</span>
          <span className="map-loading-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </div>
      )}
      {hover && (
        <div
          className="map-hover-tooltip"
          style={{
            left: hoverLeft,
            top: hover.y + (hoverAbove ? -12 : 12),
            maxWidth: `${hoverTipW}px`,
            transform: `translate(0, ${hoverAbove ? "-100%" : "0"})`,
          }}
          role="status"
        >
          <strong>{hover.title}</strong>
          {hover.lines.map((line, idx) => (
            <div key={idx}>{line}</div>
          ))}
        </div>
      )}
    </>
  );
};
