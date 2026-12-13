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
import { binDeterHexagons, binsInside, deterSingleUf, pointInGeometry, hexColor, hexColorRatio, type DeterHexBin } from "./deterHex";

// Alturas (m) das extrusões no modo 3D.
const CHOROPLETH_MIN_HEIGHT = 1500;
const CHOROPLETH_MAX_HEIGHT = 45000;
const SELECTION_HEIGHT = 9000;
const HIGHLIGHT_HEIGHT = 12000;
const EXTRUSION_LAYERS = ["choropleth-extrusion", "highlight-extrusion", "selection-extrusion"];
// Camadas planas da resposta, escondidas enquanto o Bob pensa (as colunas já descem durante a onda).
// A seleção feita pela pessoa não entra: ela continua à vista.
const ANSWER_FLAT_LAYERS = [
  "choropleth-fill",
  "choropleth-line",
  "highlight-fill",
  "highlight-line",
  "measurement-fill",
  "measurement-line",
  "mapbiomas-raster-layer",
];
// Únicas camadas do deck.gl que continuam à vista durante o carregamento (o satélite decorativo).
const SATELLITE_LAYER_IDS = new Set(["orbiting-satellite", "orbiting-satellite-trail"]);

// Transição 2D ⇄ 3D: a altura das extrusões acompanha a inclinação da câmera (0 no plano, cheia
// a partir de ~40°). Cada município tem um pequeno atraso próprio, tirado do código IBGE, para
// eles subirem e descerem um após o outro, e não como um bloco só.
const LIFT_PITCH_START = 4;
// Tempo máximo que a câmera espera o mapa processar os dados novos de uma resposta.
const MAP_DATA_WAIT_MAX_MS = 8000;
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
// Troca de grossura: os cilindros antigos encolhem até sumir e, em seguida, os novos crescem.
// Em sequência e sem transparência: sobrepostos e translúcidos, os dois disputavam a frente e o
// topo iluminado (quase branco no 3D) piscava.
const HEX_RESIZE_MS = 900;
// Fração da transição em que os antigos encolhem / a partir da qual os novos crescem.
const HEX_RESIZE_OUT_END = 0.5;
const HEX_RESIZE_IN_START = 0.45;
const HEX_COVERAGE = 0.9;
const DETER_HEX_PREV_LAYER_ID = "inpe-deter-hex-prev";
// Troca de foco: cilindros que saem do foco (somem por transparência, parados na altura deles).
const DETER_HEX_OUT_LAYER_ID = "inpe-deter-hex-focus-out";
// Tempo para os cilindros que saem do foco sumirem (metade da subida dos que entram).
const HEX_FOCUS_OUT_MS = 1000;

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

function deterHexLiftProps(p: number, scale: DeterHexScale, rising?: { bins: Set<DeterHexBin>; t: number }) {
  const riseT = rising ? rising.t : 1;
  return {
    // No plano ficam chapados, na cor exata da escala; inclinando viram colunas iluminadas.
    extruded: p > 0.001,
    // A luz entra aos poucos: com ambiente 1 e sem luz direcional a cor é a mesma do plano, então
    // a troca de chapado para coluna não dá um salto de cor no primeiro quadro.
    material: hexMaterial(p),
    // Troca de foco: os cilindros que entram no foco sobem do chão (riseT de 0 a 1).
    getElevation: (d: DeterHexBin) =>
      (d.count / (scale.maxCount || 1)) *
      scale.maxElevation *
      staggeredEase(p, hexDelay(d.position)) *
      (rising && rising.bins.has(d) ? riseT : 1),
    updateTriggers: { getElevation: [scale.maxCount, scale.maxElevation, p, riseT] },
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
  focusT = 1,
  focusTransition = false,
  focusGen = 0,
): void {
  const visible = p > 0.001;
  // Modo foco: só o lugar em foco vira coluna (inFocus). Sem foco as propriedades não existem e
  // tudo vira coluna. Na troca de foco, as colunas do foco anterior (wasFocus) ficam numa camada
  // à parte, paradas na altura delas, e vão ficando transparentes até sumir (FOCUS_OUT_LAYER).
  const inFocus = ["==", ["coalesce", ["get", "inFocus"], 1], 1];
  const wasFocus = ["==", ["coalesce", ["get", "wasFocus"], 1], 1];
  // Só os dados da troca atual animam: enquanto eles não chegam ao mapa, os de antes ficam como
  // estavam (sem isso, o município novo aparecia inteiro por um instante antes de subir).
  const isNew = ["==", ["coalesce", ["get", "focusGen"], -1], focusGen];
  const extruded = inFocus;
  const outVisible = visible && focusTransition && focusT < 1;
  if (map.getLayer(FOCUS_OUT_LAYER)) {
    if ((map.getLayoutProperty(FOCUS_OUT_LAYER, "visibility") === "visible") !== outVisible) {
      map.setLayoutProperty(FOCUS_OUT_LAYER, "visibility", outVisible ? "visible" : "none");
    }
    if (outVisible) {
      map.setFilter(FOCUS_OUT_LAYER, ["all", isNew, wasFocus, ["!", inFocus]] as unknown as maplibregl.FilterSpecification);
      map.setPaintProperty(
        FOCUS_OUT_LAYER,
        "fill-extrusion-opacity",
        EXTRUSION_OPACITY["choropleth-extrusion"] * Math.min(1, p / LIFT_CROSSFADE) * (1 - focusT),
      );
      map.setPaintProperty(FOCUS_OUT_LAYER, "fill-extrusion-height", [
        "max",
        LIFT_FLOOR_M,
        ["*", ["coalesce", ["get", "height"], CHOROPLETH_MIN_HEIGHT], staggeredLift(p)],
      ] as unknown as maplibregl.ExpressionSpecification);
    }
  }
  if (map.getLayer("choropleth-extrusion")) {
    map.setFilter("choropleth-extrusion", extruded as maplibregl.FilterSpecification);
    // Troca de foco: a cor vai junto com a altura (a que desce clareia até o tom do plano).
    map.setPaintProperty(
      "choropleth-extrusion",
      "fill-extrusion-color",
      (focusTransition
        ? [
            "case",
            isNew,
            [
              "interpolate",
              ["linear"],
              focusT,
              0,
              ["to-color", ["coalesce", ["get", "colorFrom"], ["get", "fillColor"], "#dcf2e4"]],
              1,
              ["to-color", ["coalesce", ["get", "colorTo"], ["get", "fillColor"], "#dcf2e4"]],
            ],
            ["to-color", ["coalesce", ["get", "fillColor"], "#dcf2e4"]],
          ]
        : ["coalesce", ["get", "fillColor"], "#dcf2e4"]) as maplibregl.DataDrivenPropertyValueSpecification<string>,
    );
  }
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
    if (!map.getLayer(id)) continue;
    // Modo foco: o que não vira coluna continua plano, em cinza.
    const value =
      id === "choropleth-fill" ? ["case", extruded, opacity * (1 - fade), opacity] : opacity * (1 - fade);
    map.setPaintProperty(id, "fill-opacity", value as maplibregl.DataDrivenPropertyValueSpecification<number>);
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
      // Troca de foco: cada coluna vai da altura de antes (wasFocus) à de agora (inFocus).
      focusTransition
        ? floored([
            "*",
            ["coalesce", ["get", "height"], CHOROPLETH_MIN_HEIGHT],
            [
              "case",
              isNew,
              [
                "+",
                ["coalesce", ["get", "wasFocus"], 1],
                ["*", ["-", ["coalesce", ["get", "inFocus"], 1], ["coalesce", ["get", "wasFocus"], 1]], focusT],
              ],
              1,
            ],
          ])
        : floored(["coalesce", ["get", "height"], CHOROPLETH_MIN_HEIGHT]),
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

// O estilo é pedido assim que este módulo carrega, em paralelo com a criação do mapa, e não só
// depois do "load" dele: uma ida à rede a menos antes da névoa da chegada poder sair.
let positronStyle: Promise<maplibregl.StyleSpecification | null> | null = null;
function fetchPositronStyle(): Promise<maplibregl.StyleSpecification | null> {
  if (!positronStyle) {
    positronStyle = fetch(POSITRON_STYLE)
      .then((res) => (res.ok ? (res.json() as Promise<maplibregl.StyleSpecification>) : null))
      .catch(() => null);
    // Falhou: a próxima montagem do mapa tenta de novo.
    positronStyle.then((style) => {
      if (!style) positronStyle = null;
    });
  }
  return positronStyle;
}
if (typeof window !== "undefined") void fetchPositronStyle();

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
  const fetched = await fetchPositronStyle();
  if (!fetched) return;
  // Cópia: as camadas são recoloridas e o mesmo objeto serve a uma nova montagem do mapa.
  const style = structuredClone(fetched);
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

/** Alvo do modo foco: um estado ou um município, com o código IBGE da UF a que pertence. */
type FocusTarget = {
  kind: "state" | "municipality";
  code: string;
  name: string;
  uf: string;
  ufCode: string;
  geometry: GeoJSON.Geometry;
};

const FOCUS_SOURCE = "focus-mode-source";
const FOCUS_MASK_LAYER = "focus-mode-mask";
const FOCUS_LINE_LAYER = "focus-mode-line";
// Troca de foco no 3D: as colunas do foco anterior somem aos poucos (transparência) e as do novo
// sobem nesse tempo.
const FOCUS_LIFT_MS = 2000;
// Camada das colunas que estão saindo do foco (mesma fonte do mapa coroplético).
const FOCUS_OUT_LAYER = "choropleth-extrusion-out";

/** Diz se um ponto [lon, lat] está no alvo do foco (com pré-teste pelo retângulo). Sem alvo: sim. */
function makeFocusTest(target: FocusTarget | null): (pos: [number, number]) => boolean {
  if (!target) return () => true;
  const { bbox } = geometryBounds(target.geometry);
  if (!bbox) return () => true;
  const geometry = target.geometry;
  return ([x, y]) =>
    x >= bbox[0] && x <= bbox[2] && y >= bbox[1] && y <= bbox[3] && pointInGeometry([x, y], geometry);
}

/**
 * Só as feições do lugar em foco: municípios pelo código IBGE (o do estado é o começo do código
 * do município) e estados pela sigla. Sem alvo, tudo.
 */
function featureInFocus(f: GeoJSON.Feature, target: FocusTarget): boolean {
  const code = String(f.properties?.codarea ?? f.properties?.code ?? "");
  if (code.length >= 7) return target.kind === "state" ? code.startsWith(target.ufCode) : code === target.code;
  const sigla = String(f.properties?.sigla ?? f.properties?.uf ?? "").toUpperCase();
  if (sigla) return target.kind === "state" && sigla === target.uf;
  return true;
}

function filterToFocus(fc: GeoJSON.FeatureCollection, target: FocusTarget | null): GeoJSON.FeatureCollection {
  if (!target || fc.features.length === 0) return fc;
  return { ...fc, features: fc.features.filter((f) => featureInFocus(f, target)) };
}

/** Cor em tons de cinza (mesma luminosidade, clareada), para o que fica fora do foco. */
function parseRgb(color: unknown): [number, number, number] {
  const m = String(color ?? "").match(/rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/);
  const hex = String(color ?? "").match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i);
  return m
    ? [Number(m[1]), Number(m[2]), Number(m[3])]
    : hex
      ? [parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16)]
      : [220, 220, 220];
}

function focusGrayLevel(color: unknown): number {
  const [r, g, b] = parseRgb(color);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum + (255 - lum) * 0.25;
}

function toFocusGray(color: unknown): string {
  const v = Math.round(focusGrayLevel(color));
  return `rgb(${v}, ${v}, ${v})`;
}

// Como um município fora do foco aparece de fato no plano: o cinza dele (fill-opacity 0.64) sobre o
// mapa de fundo claro, com o véu do foco (#f3f5f4 a 0.62) por cima. A coluna que desce vai
// clareando até esse tom, para a troca final (coluna → plano) não piscar.
const FOCUS_GROUND_RGB: [number, number, number] = [242, 242, 239];
const FOCUS_VEIL_RGB: [number, number, number] = [243, 245, 244];
function focusFlatLook(color: unknown): string {
  const v = focusGrayLevel(color);
  const out = FOCUS_GROUND_RGB.map((g, i) => {
    const fill = g + (v - g) * FLAT_FILL_OPACITY["choropleth-fill"];
    return Math.round(fill + (FOCUS_VEIL_RGB[i] - fill) * 0.62);
  });
  return `rgb(${out[0]}, ${out[1]}, ${out[2]})`;
}

/**
 * Indicador por município no modo foco: dentro do foco, as cores de sempre (e, no 3D, as colunas);
 * fora, os mesmos tons em cinza e planos (inFocus = 0), para ainda dar para ver onde estão os
 * outros lugares sem competir com o foco.
 */
function grayOutsideFocus(
  fc: GeoJSON.FeatureCollection,
  target: FocusTarget | null,
  prevTarget: FocusTarget | null,
  gen: number,
): GeoJSON.FeatureCollection {
  if ((!target && !prevTarget) || fc.features.length === 0) return fc;
  return {
    ...fc,
    features: fc.features.map((f) => {
      const inFocus = !target || featureInFocus(f, target) ? 1 : 0;
      const wasFocus = !prevTarget || featureInFocus(f, prevTarget) ? 1 : 0;
      const original = f.properties?.fillColor;
      const fillColor = inFocus ? original : toFocusGray(original);
      // Cores da coluna na troca de foco: de onde parte e aonde chega (a cor normal ou o tom do
      // plano fora do foco), misturadas aos poucos pela animação.
      const outLook = target ? focusFlatLook(original) : original;
      const colorFrom = wasFocus ? original : prevTarget ? focusFlatLook(original) : original;
      const colorTo = inFocus ? original : outLook;
      return { ...f, properties: { ...f.properties, fillColor, inFocus, wasFocus, colorFrom, colorTo, focusGen: gen } };
    }),
  };
}

/** Mundo com um furo no formato do alvo: escurece tudo, menos o lugar em foco. */
function focusMaskGeoJson(target: FocusTarget | null): GeoJSON.FeatureCollection {
  if (!target) return { type: "FeatureCollection", features: [] };
  const world = [
    [-180, -85],
    [180, -85],
    [180, 85],
    [-180, 85],
    [-180, -85],
  ];
  const g = target.geometry;
  const outerRings =
    g.type === "Polygon" ? [g.coordinates[0]] : g.type === "MultiPolygon" ? g.coordinates.map((poly) => poly[0]) : [];
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { role: "mask" },
        geometry: { type: "Polygon", coordinates: [world, ...outerRings] },
      },
      { type: "Feature", properties: { role: "outline" }, geometry: g },
    ],
  };
}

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
    territorySelection: liveTerritorySelection,
    activeMeasurement: liveActiveMeasurement,
    layers: liveLayers,
    pipelineLayers: livePipelineLayers,
    highlightCodes: liveHighlightCodes,
    pipelineHealth,
    agroMeta: liveAgroMeta,
    evolution: liveEvolution,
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
    focusMode,
    toggleFocusMode,
    setFocusPlace,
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

  // Carregamento: enquanto alguma pergunta espera a resposta, o mapa mostra o Brasil com os
  // estados subindo e descendo (brazilLoadingWave). Os comandos de câmera que chegam nesse meio
  // tempo esperam a onda terminar; o último deles enquadra a resposta.
  const answerPending = useMemo(
    () => windows.some((w) => w.chat?.messages[w.chat.messages.length - 1]?.pending),
    [windows],
  );
  const [loaderActive, setLoaderActive] = useState(false);
  // Depois que a resposta chega, a onda ainda leva um tempo para os estados descerem. Só quando
  // ela some por completo os dados novos e a câmera entram: antes, tudo trocava junto e piscava.
  const [loaderSettling, setLoaderSettling] = useState(false);
  const loaderBusy = answerPending || loaderActive || loaderSettling;
  const loaderBusyRef = useRef(false);
  loaderBusyRef.current = loaderActive || loaderSettling;
  // Depois da onda, os dados novos entram no mapa com a câmera parada e só então ela se move.
  // Com os 5.570 municípios o mapa leva alguns segundos para reprocessar a camada; mover a câmera
  // antes disso (no 2D, de 55° para o plano) pedia blocos que ainda não existiam e o mapa ficava
  // sem cor até o fim. Parada, ela mostra os blocos antigos até os novos ficarem prontos.
  const [awaitingMapData, setAwaitingMapData] = useState(false);
  const cameraCommandRef = useRef(cameraCommand);
  cameraCommandRef.current = cameraCommand;

  // Dados mostrados no mapa: congelados enquanto o carregamento corre (inclusive a descida da
  // onda) e liberados de uma vez quando ele termina.
  const liveData = {
    territorySelection: liveTerritorySelection,
    activeMeasurement: liveActiveMeasurement,
    layers: liveLayers,
    pipelineLayers: livePipelineLayers,
    highlightCodes: liveHighlightCodes,
    agroMeta: liveAgroMeta,
    evolution: liveEvolution,
  };
  const shownDataRef = useRef(liveData);
  if (!loaderBusy) shownDataRef.current = liveData;
  const {
    territorySelection,
    activeMeasurement,
    layers,
    pipelineLayers,
    highlightCodes,
    agroMeta,
    evolution,
  } = shownDataRef.current;

  const temporal = evolution?.visible ? evolution.temporal : null;
  const temporalFrame = temporal && evolution ? temporal.frames[evolution.index] : null;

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
    loaderBusyRef.current ? 0 : Math.round(liftFromPitch(map.getPitch()) * 100) / 100;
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
  // Troca de grossura: início da transição (null = parada), quadro agendado e a camada antiga
  // (com a escala dela, para a altura não pular enquanto some).
  const hexResizeStartRef = useRef<number | null>(null);
  const hexResizeRafRef = useRef(0);
  const hexPrevRef = useRef<{ layer: ColumnLayer<DeterHexBin>; scale: DeterHexScale } | null>(null);
  const lastHexBinsRef = useRef<unknown>(null);
  const hexResizeProgress = () => {
    const start = hexResizeStartRef.current;
    if (start === null) return 1;
    return Math.min(1, (performance.now() - start) / HEX_RESIZE_MS);
  };
  const smooth = (x: number) => {
    const c = Math.min(1, Math.max(0, x));
    return c * c * (3 - 2 * c);
  };
  const hexResizeProps = (prev: boolean) => {
    const x = hexResizeProgress();
    const size = prev
      ? 1 - smooth(x / HEX_RESIZE_OUT_END)
      : smooth((x - HEX_RESIZE_IN_START) / (1 - HEX_RESIZE_IN_START));
    return { coverage: HEX_COVERAGE * size, visible: size > 0.001 };
  };
  // Troca de foco dos cilindros: início (null = parada), os que saem e os que entram.
  const hexFocusRef = useRef<{ start: number | null; out: DeterHexBin[]; incoming: Set<DeterHexBin> }>({
    start: null,
    out: [],
    incoming: new Set(),
  });
  const hexFocusRafRef = useRef(0);
  const lastVisibleHexBinsRef = useRef<DeterHexBin[] | null>(null);
  const hexFocusT = () => {
    const start = hexFocusRef.current.start;
    if (start === null) return 1;
    return smooth((performance.now() - start) / FOCUS_LIFT_MS);
  };
  // Os que saem somem na metade do tempo da subida dos que entram.
  const hexFocusOutT = () => {
    const start = hexFocusRef.current.start;
    if (start === null) return 1;
    return smooth((performance.now() - start) / HEX_FOCUS_OUT_MS);
  };
  const hexRising = () =>
    hexFocusRef.current.start !== null ? { bins: hexFocusRef.current.incoming, t: hexFocusT() } : undefined;
  const startHexFocus = (map: maplibregl.Map) => {
    cancelAnimationFrame(hexFocusRafRef.current);
    const finish = () => {
      hexFocusRef.current = { start: null, out: [], incoming: new Set() };
      deckLayersRef.current = deckLayersRef.current.filter((layer) => layer.id !== DETER_HEX_OUT_LAYER_ID);
      updateDeterHex(map);
      overlayRef.current?.setProps({ layers: withSatellite(deckLayersRef.current) as never });
    };
    if (prefersReducedMotion()) {
      finish();
      return;
    }
    const tick = () => {
      if (mapRef.current !== map || hexFocusRef.current.start === null) return;
      if (performance.now() - hexFocusRef.current.start >= FOCUS_LIFT_MS) {
        finish();
        return;
      }
      updateDeterHex(map);
      hexFocusRafRef.current = requestAnimationFrame(tick);
    };
    hexFocusRafRef.current = requestAnimationFrame(tick);
  };
  const updateDeterHex = (map: maplibregl.Map) => {
    const overlay = overlayRef.current;
    if (!overlay || !deckLayersRef.current.some((layer) => layer.id === DETER_HEX_LAYER_ID)) return;
    const p = hexLift(map);
    const prev = hexPrevRef.current;
    deckLayersRef.current = deckLayersRef.current.map((layer) => {
      if (layer.id === DETER_HEX_LAYER_ID) {
        return (layer as ColumnLayer<DeterHexBin>).clone({
          ...deterHexLiftProps(p, deterHexScaleRef.current, hexRising()),
          ...hexResizeProps(false),
        });
      }
      if (layer.id === DETER_HEX_OUT_LAYER_ID) {
        return (layer as ColumnLayer<DeterHexBin>).clone({
          ...deterHexLiftProps(p, deterHexScaleRef.current),
          opacity: 1 - hexFocusOutT(),
        });
      }
      if (layer.id === DETER_HEX_PREV_LAYER_ID && prev) {
        return (layer as ColumnLayer<DeterHexBin>).clone({
          ...deterHexLiftProps(p, prev.scale),
          ...hexResizeProps(true),
        });
      }
      return layer;
    });
    overlay.setProps({ layers: withSatellite(deckLayersRef.current) as never });
  };
  const startHexResize = (map: maplibregl.Map) => {
    cancelAnimationFrame(hexResizeRafRef.current);
    const finish = () => {
      hexResizeStartRef.current = null;
      hexPrevRef.current = null;
      deckLayersRef.current = deckLayersRef.current.filter((layer) => layer.id !== DETER_HEX_PREV_LAYER_ID);
      updateDeterHex(map);
      overlayRef.current?.setProps({ layers: withSatellite(deckLayersRef.current) as never });
    };
    if (prefersReducedMotion()) {
      finish();
      return;
    }
    hexResizeStartRef.current = performance.now();
    const tick = () => {
      if (mapRef.current !== map || hexResizeStartRef.current === null) return;
      if (performance.now() - hexResizeStartRef.current >= HEX_RESIZE_MS) {
        finish();
        return;
      }
      updateDeterHex(map);
      hexResizeRafRef.current = requestAnimationFrame(tick);
    };
    hexResizeRafRef.current = requestAnimationFrame(tick);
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
  // Troca de foco no 3D: as colunas do foco anterior descem e as do novo sobem.
  const focusLiftTRef = useRef(1);
  const focusTransitionRef = useRef(false);
  const focusLiftRafRef = useRef(0);
  const focusLiftTokenRef = useRef(0);
  const focusShownRef = useRef<FocusTarget | null>(null);
  // Foco de antes da última troca: as colunas dele descem durante a animação (wasFocus).
  const focusPrevRef = useRef<FocusTarget | null>(null);
  // No 3D o contorno do foco some (as colunas já mostram o lugar em foco); no plano ele aparece.
  const updateFocusLine = (map: maplibregl.Map) => {
    if (!map.getLayer(FOCUS_LINE_LAYER)) return;
    const visible = currentLift(map) < 0.001;
    if ((map.getLayoutProperty(FOCUS_LINE_LAYER, "visibility") !== "none") !== visible) {
      map.setLayoutProperty(FOCUS_LINE_LAYER, "visibility", visible ? "visible" : "none");
    }
  };

  const startFocusLift = (map: maplibregl.Map) => {
    cancelAnimationFrame(focusLiftRafRef.current);
    const finish = () => {
      focusLiftTRef.current = 1;
      focusTransitionRef.current = false;
      syncLift(map, true);
    };
    // No plano não há colunas para animar.
    if (prefersReducedMotion() || currentLift(map) === 0) {
      finish();
      return;
    }
    const start = performance.now();
    focusTransitionRef.current = true;
    focusLiftTRef.current = 0;
    const tick = () => {
      if (mapRef.current !== map) return;
      const x = Math.min(1, (performance.now() - start) / FOCUS_LIFT_MS);
      if (x >= 1) {
        finish();
        return;
      }
      focusLiftTRef.current = x * x * (3 - 2 * x);
      syncLift(map, true);
      focusLiftRafRef.current = requestAnimationFrame(tick);
    };
    focusLiftRafRef.current = requestAnimationFrame(tick);
  };

  const syncLift = (map: maplibregl.Map, force = false) => {
    const p = currentLift(map);
    if (!force && p === liftRef.current) return;
    liftRef.current = p;
    applyExtrusionLift(
      map,
      p,
      selectionBaseRef.current,
      measurementOpacityRef.current,
      focusLiftTRef.current,
      focusTransitionRef.current,
      focusLiftTokenRef.current,
    );
    updateDeterHex(map);
    updateFocusLine(map);
  };

  // Lazily fetch 5,570-municipality GeoJSON when needed by live layers or non-snapshot selection
  // Modo foco: alvo atual (estado ou município) e o estado dele, para mostrar as divisas.
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const focusUfCode = focusMode && focusTarget ? focusTarget.ufCode : null;

  // Mapa de cilindros do DETER num estado só: mostra as divisas dos municípios desse estado.
  const deterHexUfCode = useMemo(() => {
    const deter = pipelineLayers.deter;
    if (temporal || !deter.enabled || deter.mode !== "hex" || !deter.data?.points?.length) return null;
    const uf = deterSingleUf(deter.uf, deter.data.points);
    if (!uf) return null;
    const feature = (ufsData as GeoJSON.FeatureCollection).features.find(
      (f) => String(f.properties?.sigla ?? "") === uf,
    );
    return feature ? String(feature.properties?.codarea ?? "") || null : null;
  }, [temporal, pipelineLayers.deter]);

  const needsFullGeo =
    (temporal?.mode === "areas" && temporal.grain === "municipality") ||
    pipelineLayers.choropleth.enabled ||
    highlightCodes.length > 0 ||
    (territorySelection != null && !getTerritoryByCode(territorySelection.code)) ||
    (selectionTool.active && selectionTool.granularity === "municipality") ||
    Boolean(layers.municipalityBorders) ||
    deterHexUfCode != null ||
    focusMode ||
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
      // Só as divisas do estado em foco ou do mapa de cilindros (o código IBGE do município
      // começa pelo da UF).
      const ufCode = focusUfCode ?? deterHexUfCode;
      if (ufCode && brazilGeo) {
        return {
          type: "FeatureCollection",
          features: brazilGeo.features.filter((f) =>
            String(f.properties?.codarea ?? "").startsWith(ufCode),
          ),
        };
      }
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
  }, [selectionTool.active, selectionTool.granularity, layers.municipalityBorders, brazilGeo, deterHexUfCode, focusUfCode]);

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
          // Os 5.570 municípios em detalhe: blocos mais leves (simplificação de ~1 px e margem menor)
          // ficam prontos bem mais rápido quando os dados de uma resposta trocam.
          tolerance: 1,
          buffer: 32,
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
            "fill-extrusion-color-transition": { duration: 0 },
            "fill-extrusion-base": 0,
            "fill-extrusion-opacity": 0.9,
            // A altura muda a cada quadro da inclinação; a transição padrão a deixaria atrasada.
            "fill-extrusion-height-transition": { duration: 0 },
            "fill-extrusion-base-transition": { duration: 0 },
            "fill-extrusion-opacity-transition": { duration: 0 },
          },
        },
        // Colunas que saem do foco: paradas, com a cor delas, somem por transparência.
        {
          id: FOCUS_OUT_LAYER,
          type: "fill-extrusion",
          source: "choropleth-source",
          layout: { visibility: "none" },
          paint: {
            "fill-extrusion-color": ["coalesce", ["get", "colorFrom"], ["get", "fillColor"], "#dcf2e4"],
            "fill-extrusion-height": ["coalesce", ["get", "height"], CHOROPLETH_MIN_HEIGHT],
            "fill-extrusion-base": 0,
            "fill-extrusion-opacity": 0,
            "fill-extrusion-height-transition": { duration: 0 },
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
    // parado e as nuvens ficavam na tela até o tempo limite. Basta os tiles estarem carregados,
    // ou ANNOUNCE_TILES_MAX_MS depois do mapa de fundo: os tiles que faltam aparecem enquanto a névoa some.
    const ANNOUNCE_TILES_MAX_MS = 700;
    const announceDrawn = () => {
      let fired = false;
      const cap = window.setTimeout(() => fire(), ANNOUNCE_TILES_MAX_MS);
      const fire = () => {
        if (fired) return;
        fired = true;
        window.clearTimeout(cap);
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
      // Com o modo foco ligado, o clique é dele.
      if (focusModeRef.current) return;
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
        // A seleção que esse clique produzir é enquadrada no efeito logo abaixo.
        focusSelectionRef.current = true;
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
      focusSelectionRef.current = true;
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

  // Ao selecionar no mapa, a câmera enquadra o que ficou selecionado (todos juntos, se forem vários).
  const focusSelectionRef = useRef(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !focusSelectionRef.current) return;
    focusSelectionRef.current = false;
    // Durante o carregamento a câmera pertence à onda; a resposta enquadra o lugar depois.
    if (loaderBusyRef.current) return;
    let minLon = Infinity;
    let minLat = Infinity;
    let maxLon = -Infinity;
    let maxLat = -Infinity;
    for (const t of selectedTerritories) {
      if (!t.bbox) continue;
      minLon = Math.min(minLon, t.bbox[0]);
      minLat = Math.min(minLat, t.bbox[1]);
      maxLon = Math.max(maxLon, t.bbox[2]);
      maxLat = Math.max(maxLat, t.bbox[3]);
    }
    if (!Number.isFinite(minLon)) return;
    const onlyStates = selectedTerritories.every((t) => t.kind === "state");
    const isMobile = window.innerWidth <= 768;
    const wanted = isMobile
      ? { top: 88, right: 32, bottom: 260, left: 32 }
      : freeAreaPadding({ top: 72, right: 56, bottom: 96, left: 56 });
    try {
      map.fitBounds(
        [
          [minLon, minLat],
          [maxLon, maxLat],
        ],
        {
          padding: fitPadding(wanted, map.getContainer()),
          maxZoom: onlyStates ? 7 : 10,
          duration: prefersReducedMotion() ? 0 : 1100,
          essential: false,
        },
      );
    } catch {
      map.jumpTo({ center: [(minLon + maxLon) / 2, (minLat + maxLat) / 2] });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTerritories, mapReady]);

  // ── Modo foco ───────────────────────────────────────────────────────────────────────────────
  // Com o botão pressionado: no país inteiro, o clique foca num estado; dentro do estado em foco,
  // num município (e assim por diante; clicar em outro estado troca o foco). Soltar o botão volta
  // à câmera de quando ele foi ligado, isto é, à visão da resposta.
  const focusModeRef = useRef(focusMode);
  focusModeRef.current = focusMode;
  const focusTargetRef = useRef<FocusTarget | null>(null);
  focusTargetRef.current = focusTarget;
  // Lugar em foco para o resumo na legenda.
  useEffect(() => {
    const t = focusMode ? focusTarget : null;
    setFocusPlace(t ? { kind: t.kind, code: t.code, name: t.name, uf: t.uf, ufCode: t.ufCode } : null);
  }, [focusMode, focusTarget, setFocusPlace]);
  const focusSavedViewRef = useRef<{ center: maplibregl.LngLat; zoom: number; pitch: number; bearing: number } | null>(null);

  const flyToFocus = (map: maplibregl.Map, target: FocusTarget) => {
    const { bbox } = geometryBounds(target.geometry);
    if (!bbox) return;
    // Bem no meio da tela: margens iguais dos dois lados (sem desviar das janelas) e sem a margem
    // que outros movimentos de câmera deixam guardada no mapa (ela empurrava o lugar para o lado).
    const isMobile = window.innerWidth <= 768;
    const wanted = isMobile
      ? { top: 120, right: 32, bottom: 120, left: 32 }
      : target.kind === "state"
        ? { top: 110, right: 110, bottom: 110, left: 110 }
        : // Município: mais folga, para a coluna dele (no 3D) caber inteira na tela.
          { top: 190, right: 220, bottom: 190, left: 220 };
    try {
      const cam = map.cameraForBounds(
        [
          [bbox[0], bbox[1]],
          [bbox[2], bbox[3]],
        ],
        {
          padding: fitPadding(wanted, map.getContainer()),
          maxZoom: target.kind === "state" ? 7 : 11,
          bearing: map.getBearing(),
        },
      );
      if (!cam) throw new Error("sem enquadramento");
      map.easeTo({
        center: cam.center,
        zoom: cam.zoom,
        bearing: map.getBearing(),
        pitch: map.getPitch(),
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        duration: prefersReducedMotion() ? 0 : 1100,
        essential: false,
      });
    } catch {
      map.jumpTo({ center: [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2] });
    }
  };

  // Volta para a visão da resposta: reenquadra a área da resposta (a mesma do comando de câmera
  // dela, ou o estado/município da resposta, ou o Brasil) com a margem do painel de agora e a
  // inclinação atual. Antes voltava para a câmera guardada ao ligar o foco, que podia ter sido
  // pega no meio de um movimento ou com outro painel aberto, e o mapa ia parar de lado.
  const frameAnswer = (map: maplibregl.Map) => {
    const command = cameraCommandRef.current;
    let bbox: [number, number, number, number] | null = null;
    if (command?.kind === "fitBounds" && command.bbox) {
      bbox = command.bbox as [number, number, number, number];
    } else {
      const munCode = answerMunicipalityRef.current;
      const target =
        (munCode ? municipalityFocusTarget(munCode) : null) ??
        (answerUfRef.current ? stateFocusTarget(answerUfRef.current) : null);
      const b = target ? geometryBounds(target.geometry).bbox : null;
      bbox = (b as [number, number, number, number] | null) ?? (BRAZIL_BBOX as [number, number, number, number]);
    }
    const [minLon, minLat, maxLon, maxLat] = bbox;
    const isMobile = window.innerWidth <= 768;
    const wanted = isMobile
      ? { top: 88, right: 32, bottom: temporal ? 480 : 260, left: 32 }
      : freeAreaPadding({ top: 72, right: 56, bottom: 96, left: 56 });
    try {
      map.fitBounds(
        [
          [minLon, minLat],
          [maxLon, maxLat],
        ],
        {
          padding: fitPadding(wanted, map.getContainer()),
          maxZoom: 10,
          pitch: map.getPitch(),
          bearing: map.getBearing(),
          duration: prefersReducedMotion() ? 0 : 1100,
          essential: false,
        },
      );
    } catch {
      map.jumpTo({ center: [(minLon + maxLon) / 2, (minLat + maxLat) / 2] });
    }
  };

  const stateFocusTarget = (sigla: string): FocusTarget | null => {
    const shape = (ufsData as GeoJSON.FeatureCollection).features.find(
      (f) => String(f.properties?.sigla ?? "") === sigla,
    );
    if (!shape) return null;
    return {
      kind: "state",
      code: sigla,
      name: territoryNames?.states[sigla] ?? sigla,
      uf: sigla,
      ufCode: String(shape.properties?.codarea ?? ""),
      geometry: shape.geometry,
    };
  };

  // Estado da resposta: quando todas as camadas ligadas apontam para a mesma UF (filtro do
  // indicador, dos alertas, das rotas, do fogo, das instalações ou a única UF dos alertas), o
  // modo foco já começa nele e o primeiro clique vai direto para o município.
  const answerUf = useMemo(() => {
    const { choropleth, deter, flows, recentFires, facilities } = pipelineLayers;
    const ufs = new Set<string>();
    const add = (uf: string | null | undefined) => {
      const v = (uf ?? "").trim().toUpperCase();
      if (v) ufs.add(v);
    };
    if (choropleth.enabled) add(choropleth.uf);
    if (deter.enabled) add(deterSingleUf(deter.uf, deter.data?.points ?? []));
    if (flows.enabled) add(flows.uf);
    if (recentFires.enabled) add(recentFires.uf);
    if (facilities.enabled) add(facilities.uf);
    return ufs.size === 1 ? [...ufs][0] : null;
  }, [pipelineLayers]);
  const answerUfRef = useRef(answerUf);
  answerUfRef.current = answerUf;

  // Município da resposta: o único código de município entre os filtros das camadas ligadas e a
  // medição; sem nenhum, o município da pergunta (territorySelection). Com ele, o modo foco
  // começa direto no município.
  const answerMunicipality = useMemo(() => {
    const { choropleth, deter, flows, recentFires, facilities } = pipelineLayers;
    const codes = new Set<string>();
    const add = (code: string | null | undefined) => {
      const v = String(code ?? "").trim();
      if (/^\d{7}$/.test(v)) codes.add(v);
    };
    if (choropleth.enabled) add(choropleth.code);
    if (deter.enabled) add(deter.code);
    if (flows.enabled) add(flows.origin);
    if (recentFires.enabled) add(recentFires.code);
    if (facilities.enabled) add(facilities.code);
    if (activeMeasurement && layers.measurementChoropleth) add(activeMeasurement.territoryCode);
    if (codes.size === 0 && highlightCodes.length === 1) add(highlightCodes[0]);
    // O município da pergunta só vale quando a resposta não é de um estado inteiro (ele pode ter
    // sobrado de uma pergunta anterior).
    if (codes.size === 0 && territorySelection && !answerUf) add(territorySelection.code);
    return codes.size === 1 ? [...codes][0] : null;
  }, [pipelineLayers, activeMeasurement, layers.measurementChoropleth, highlightCodes, territorySelection, answerUf]);
  const answerMunicipalityRef = useRef(answerMunicipality);
  answerMunicipalityRef.current = answerMunicipality;
  // Município da resposta que espera as divisas (brazilGeo) chegarem para virar o foco.
  const pendingFocusMunicipalityRef = useRef<string | null>(null);

  /** Alvo de município pelo código IBGE (contorno completo ou, sem ele, o do recorte local). */
  const municipalityFocusTarget = (code: string): FocusTarget | null => {
    const ufCode = code.slice(0, 2);
    const ufShape = (ufsData as GeoJSON.FeatureCollection).features.find(
      (f) => String(f.properties?.codarea ?? "") === ufCode,
    );
    const uf = String(ufShape?.properties?.sigla ?? "");
    const full = brazilGeo?.features.find((f) => String(f.properties?.codarea ?? "") === code);
    const local = getTerritoryByCode(code);
    const geometry = full?.geometry ?? local?.geometry;
    if (!geometry || !uf) return null;
    const indexed = territoryNames?.municipalities[code];
    return {
      kind: "municipality",
      code,
      name: indexed?.[0] ?? String(full?.properties?.name ?? local?.name ?? `Município ${code}`),
      uf,
      ufCode,
      geometry,
    };
  };

  // Liga: guarda a câmera da resposta (e, se a resposta é de um estado só, já foca nele).
  // Desliga: tira o foco e volta para a câmera da resposta.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (focusMode) {
      if (!focusSavedViewRef.current) {
        focusSavedViewRef.current = {
          center: map.getCenter(),
          zoom: map.getZoom(),
          pitch: map.getPitch(),
          bearing: map.getBearing(),
        };
        // Resposta de um município: começa nele. Sem o contorno ainda, começa no estado dele e
        // passa ao município quando as divisas chegam (efeito abaixo).
        const munCode = answerMunicipalityRef.current;
        const munTarget = munCode ? municipalityFocusTarget(munCode) : null;
        pendingFocusMunicipalityRef.current = munCode && !munTarget ? munCode : null;
        const ufCode = munCode?.slice(0, 2);
        const munUf = ufCode
          ? String(
              (ufsData as GeoJSON.FeatureCollection).features.find(
                (f) => String(f.properties?.codarea ?? "") === ufCode,
              )?.properties?.sigla ?? "",
            )
          : "";
        const uf = munUf || answerUfRef.current;
        const target = munTarget ?? (uf ? stateFocusTarget(uf) : null);
        if (target) {
          setFocusTarget(target);
          flyToFocus(map, target);
        } else {
          // Resposta sem estado/município único (o Brasil, por exemplo): centraliza a resposta.
          frameAnswer(map);
        }
      }
      return;
    }
    setFocusTarget(null);
    pendingFocusMunicipalityRef.current = null;
    const saved = focusSavedViewRef.current;
    focusSavedViewRef.current = null;
    const hasNewCommand =
      cameraCommandRef.current != null && cameraCommandRef.current.seq !== lastHandledSeqRef.current;
    if (saved && !loaderBusyRef.current && !hasNewCommand) frameAnswer(map);
  }, [focusMode, mapReady]);

  // As divisas chegaram depois de ligar o modo foco: passa do estado ao município da resposta.
  useEffect(() => {
    const map = mapRef.current;
    const code = pendingFocusMunicipalityRef.current;
    if (!map || !focusMode || !code || !brazilGeo) return;
    pendingFocusMunicipalityRef.current = null;
    const current = focusTargetRef.current;
    if (current && current.kind === "state" && current.ufCode !== code.slice(0, 2)) return;
    const target = municipalityFocusTarget(code);
    if (!target) return;
    setFocusTarget(target);
    flyToFocus(map, target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brazilGeo, focusMode]);

  // Uma pergunta nova desliga o modo foco: a resposta assume a câmera.
  useEffect(() => {
    if (answerPending && focusModeRef.current) {
      focusSavedViewRef.current = null;
      toggleFocusMode(false);
    }
  }, [answerPending, toggleFocusMode]);

  // Cliques no mapa enquanto o modo foco está ligado.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !focusMode) return;
    const canvas = map.getCanvas();
    const prevCursor = canvas.style.cursor;
    canvas.style.cursor = "zoom-in";

    const handleFocusClick = (event: maplibregl.MapMouseEvent) => {
      if (loaderBusyRef.current) return;
      const stateHit = map.queryRenderedFeatures(event.point, { layers: ["ufs-hover"] })[0];
      const sigla = String(stateHit?.properties?.sigla ?? "").trim().toUpperCase();
      if (!sigla) return;
      const current = focusTargetRef.current;

      // Fora do estado em foco (ou sem foco ainda): foca no estado clicado.
      if (!current || current.uf !== sigla) {
        const target = stateFocusTarget(sigla);
        if (!target) return;
        setFocusTarget(target);
        flyToFocus(map, target);
        return;
      }

      // Dentro do estado em foco: foca no município clicado.
      const munHit = map.queryRenderedFeatures(event.point, { layers: ["pick-municipalities-fill"] })[0];
      const code = String(munHit?.properties?.codarea ?? "").trim();
      if (!code || (current.kind === "municipality" && current.code === code)) return;
      const full = brazilGeo?.features.find((f) => String(f.properties?.codarea ?? "") === code);
      if (!full) return;
      const indexed = territoryNames?.municipalities[code];
      const target: FocusTarget = {
        kind: "municipality",
        code,
        name: indexed?.[0] ?? String(full.properties?.name ?? `Município ${code}`),
        uf: sigla,
        ufCode: current.ufCode,
        geometry: full.geometry,
      };
      setFocusTarget(target);
      flyToFocus(map, target);
    };

    // Esc sobe um nível: do município para o estado; do estado para a visão da resposta.
    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const current = focusTargetRef.current;
      if (!current) return;
      focusStepBack(map, current);
    };

    map.on("click", handleFocusClick);
    window.addEventListener("keydown", handleKey);
    return () => {
      canvas.style.cursor = prevCursor === "zoom-in" ? "" : prevCursor;
      map.off("click", handleFocusClick);
      window.removeEventListener("keydown", handleKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, focusMode, brazilGeo, territoryNames]);

  const focusStepBack = (map: maplibregl.Map, current: FocusTarget) => {
    if (current.kind === "municipality") {
      const target = stateFocusTarget(current.uf);
      if (!target) return;
      setFocusTarget(target);
      flyToFocus(map, target);
      return;
    }
    setFocusTarget(null);
    if (focusSavedViewRef.current) frameAnswer(map);
  };

  // Escurece o que está fora do foco e contorna o lugar em foco.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const data = focusMaskGeoJson(focusMode ? focusTarget : null);
    const source = map.getSource(FOCUS_SOURCE) as maplibregl.GeoJSONSource | undefined;
    if (source) {
      source.setData(data);
      return;
    }
    if (!focusMode || !focusTarget) return;
    map.addSource(FOCUS_SOURCE, { type: "geojson", data });
    // Véu claro sobre o que está fora do foco: tira a força das cores sem esconder o mapa, para
    // ainda dar para achar e clicar em outro estado ou município. Fica abaixo das divisas, nomes,
    // destaques e colunas (as de fora já vêm em cinza), e acima do mapa de fundo e do MapBiomas.
    const before = map.getLayer("pick-municipalities-line") ? "pick-municipalities-line" : undefined;
    map.addLayer(
      {
        id: FOCUS_MASK_LAYER,
        type: "fill",
        source: FOCUS_SOURCE,
        filter: ["==", ["get", "role"], "mask"],
        paint: { "fill-color": "#f3f5f4", "fill-opacity": 0.62 },
      },
      before,
    );
    // Contorno do foco no chão, abaixo das colunas: no 3D elas o cobrem em vez de serem cortadas.
    map.addLayer(
      {
        id: FOCUS_LINE_LAYER,
        type: "line",
        source: FOCUS_SOURCE,
        filter: ["==", ["get", "role"], "outline"],
        paint: { "line-color": "#0f766e", "line-width": 2.4 },
      },
      map.getLayer("choropleth-extrusion") ? "choropleth-extrusion" : undefined,
    );
    updateFocusLine(map);
  }, [focusMode, focusTarget, mapReady]);

  // Enquanto o Bob pensa, a visualização da resposta anterior fica escondida (só oculta, sem
  // apagar os dados). Quando a resposta chega, aparece a visualização nova; se a resposta não
  // trouxe nenhuma, a anterior volta como estava. As colunas do 3D já descem durante a onda (syncLift).
  useEffect(() => {
    const map = mapRef.current;
    const overlay = overlayRef.current;
    if (!map || !mapReady) return;
    const hidden = loaderBusy;
    const apply = () => {
      for (const id of ANSWER_FLAT_LAYERS) {
        if (!map.getLayer(id)) continue;
        const want = hidden ? "none" : "visible";
        if (map.getLayoutProperty(id, "visibility") !== want) map.setLayoutProperty(id, "visibility", want);
      }
    };
    apply();
    overlay?.setProps({
      layerFilter: hidden ? ({ layer }: { layer: { id: string } }) => SATELLITE_LAYER_IDS.has(layer.id) : null,
    } as never);
    if (!hidden) return;
    // Uma camada recriada durante o carregamento (o raster do MapBiomas, por exemplo) nasce visível.
    map.on("styledata", apply);
    return () => {
      map.off("styledata", apply);
    };
  }, [loaderBusy, mapReady]);

  // Liga o carregamento quando uma pergunta fica pendente e desliga quando a resposta chega,
  // respeitando o tempo mínimo. (As nuvens ficam só na entrada vinda da landing: LandingHandoff.)
  useEffect(() => {
    if (answerPending) {
      if (!loaderActive) {
        loaderStartedAtRef.current = performance.now();
        setLoaderSettling(false);
        setLoaderActive(true);
      }
      return;
    }
    if (!loaderActive) return;
    const elapsed = performance.now() - loaderStartedAtRef.current;
    const timer = window.setTimeout(
      () => {
        setLoaderSettling(true);
        setLoaderActive(false);
      },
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
      setLoaderSettling(false);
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

    if (!restoreViewRef.current) {
      setLoaderSettling(false);
      return;
    }
    let cancelled = false;
    const finish = () => {
      if (cancelled) return;
      // A onda terminou de descer: libera os dados (loaderSettling); a câmera espera o mapa
      // terminar de processá-los (awaitingMapData).
      loaderBusyRef.current = false;
      syncLift(map, true);
      setAwaitingMapData(true);
      setLoaderSettling(false);
    };
    if (waveRef.current) waveRef.current.stop(finish);
    else finish();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaderActive, mapReady]);

  // Espera a camada dos municípios ficar pronta com os dados novos (ou MAP_DATA_WAIT_MAX_MS) e
  // libera a câmera: o comando da resposta, ou só a volta à inclinação de antes.
  useEffect(() => {
    const map = mapRef.current;
    if (!awaitingMapData || !map) return;
    let done = false;
    let raf = 0;
    const release = () => {
      if (done) return;
      done = true;
      map.off("sourcedata", check);
      window.clearTimeout(timer);
      cancelAnimationFrame(raf);
      // Outra pergunta começou nesse meio tempo: a câmera fica com o novo carregamento.
      if (!loaderBusyRef.current) {
        // Sem comando de câmera novo (pergunta sem lugar no mapa): só desfaz a inclinação.
        const command = cameraCommandRef.current;
        const hasNewCommand = command != null && command.seq !== lastHandledSeqRef.current;
        const restore = restoreViewRef.current;
        if (!hasNewCommand && restore) {
          restoreViewRef.current = null;
          map.easeTo({
            pitch: restore.pitch,
            bearing: restore.bearing,
            duration: prefersReducedMotion() ? 0 : 1000,
            essential: false,
          });
        }
      }
      setAwaitingMapData(false);
    };
    const check = () => {
      let ready = true;
      try {
        ready = map.isSourceLoaded("choropleth-source");
      } catch {
        // Sem a camada não há o que esperar.
      }
      if (ready) release();
    };
    const timer = window.setTimeout(release, MAP_DATA_WAIT_MAX_MS);
    map.on("sourcedata", check);
    // Dois quadros: os dados novos já foram entregues ao mapa (efeito de sincronização abaixo).
    raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(check);
    });
    return () => {
      done = true;
      map.off("sourcedata", check);
      window.clearTimeout(timer);
      cancelAnimationFrame(raf);
    };
  }, [awaitingMapData]);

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
    // Durante o carregamento a câmera fica no Brasil; o comando roda quando a onda some de vez e
    // o mapa terminou de processar os dados novos.
    if (loaderActive || loaderSettling || awaitingMapData) return;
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
  }, [cameraCommand, camera, loaderActive, loaderSettling, awaitingMapData]);

  // Sync GeoJSON sources, paint, and visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    // Modo foco: só o que está no estado ou município em foco.
    const shownFocus = focusMode ? focusTarget : null;
    (map.getSource("selection-source") as maplibregl.GeoJSONSource | undefined)?.setData(
      filterToFocus(temporal ? EMPTY_FC : selectionGeoJson, shownFocus),
    );
    (map.getSource("multi-selection-source") as maplibregl.GeoJSONSource | undefined)?.setData(
      filterToFocus(temporal ? EMPTY_FC : multiSelectionGeoJson, shownFocus),
    );
    (map.getSource("pick-municipalities-source") as maplibregl.GeoJSONSource | undefined)?.setData(
      temporal ? EMPTY_FC : pickMunicipalitiesGeoJson,
    );
    (map.getSource("highlight-source") as maplibregl.GeoJSONSource | undefined)?.setData(
      filterToFocus(temporal ? EMPTY_FC : highlightGeoJson, shownFocus),
    );
    // Troca de foco: o anterior desce e o novo sobe (no 3D). Com milhares de municípios os
    // dados levam um tempo para chegar ao mapa; a animação só começa quando eles chegam.
    const prevFocus = focusShownRef.current;
    const focusChanged = shownFocus !== prevFocus;
    focusShownRef.current = shownFocus;
    if (focusChanged) focusPrevRef.current = prevFocus;
    if (focusChanged) focusLiftTokenRef.current += 1;
    const token = focusLiftTokenRef.current;
    const choroData = grayOutsideFocus(choroplethGeoJson, shownFocus, focusPrevRef.current, token);
    const choroSource = map.getSource("choropleth-source") as maplibregl.GeoJSONSource | undefined;
    if (choroSource && focusChanged) {
      // Já entra no modo de transição, no ponto de partida (t = 0): quando os dados novos chegarem,
      // o município novo aparece rente ao chão e o antigo, inteiro, em vez da versão final.
      cancelAnimationFrame(focusLiftRafRef.current);
      focusTransitionRef.current = true;
      focusLiftTRef.current = 0;
      syncLift(map, true);
      void choroSource.setData(choroData, true).then(() => {
        if (token === focusLiftTokenRef.current && mapRef.current === map) startFocusLift(map);
      });
    } else {
      choroSource?.setData(choroData);
    }
    (map.getSource("measurement-source") as maplibregl.GeoJSONSource | undefined)?.setData(
      filterToFocus(temporal ? EMPTY_FC : measurementInfo.geojson, shownFocus),
    );

    if (map.getLayer("pick-municipalities-line")) {
      map.setLayoutProperty(
        "pick-municipalities-line",
        "visibility",
        !temporal &&
          ((selectionTool.active && selectionTool.granularity === "municipality") ||
            Boolean(layers.municipalityBorders) ||
            deterHexUfCode != null ||
            focusUfCode != null)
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
    deterHexUfCode,
    focusUfCode,
    focusMode,
    focusTarget,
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
    () => binDeterHexagons(pipelineLayers.deter.data?.points ?? [], layers.deterColumnScale ?? 1),
    [pipelineLayers.deter.data, layers.deterColumnScale],
  );
  // Modo foco: só os cilindros dentro do estado ou município em foco.
  const focusGeometry = focusMode && focusTarget ? focusTarget.geometry : null;
  const visibleHexBins = useMemo(() => binsInside(deterHex.bins, focusGeometry), [deterHex, focusGeometry]);
  // Pontos, rotas e instalações: só os que estão no lugar em foco.
  const inFocus = useMemo(() => makeFocusTest(focusMode ? focusTarget : null), [focusMode, focusTarget]);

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
            inFocus(arc.source) &&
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
      const { radiusKm, extentKm, maxCount } = deterHex;
      const bins = visibleHexBins;
      // Coluna mais alta ~ 1/3 da largura da região: dá para comparar sem tapar o mapa.
      const maxElevation = Math.max(20000, extentKm * 1000 * 0.33);
      // Mesma leva de alertas com outro agrupamento (mudou a grossura): a camada atual vira a
      // "antiga" da transição, que encolhe e some enquanto a nova cresce.
      const regrouped =
        lastHexBinsRef.current !== null &&
        lastHexBinsRef.current !== deterHex &&
        lastDeterHexRef.current === pipelineLayers.deter.data?.points;
      if (regrouped) {
        const current = deckLayersRef.current.find((layer) => layer.id === DETER_HEX_LAYER_ID) as
          | ColumnLayer<DeterHexBin>
          | undefined;
        hexPrevRef.current = current
          ? {
              layer: current.clone({ id: DETER_HEX_PREV_LAYER_ID, pickable: false, onHover: undefined }),
              scale: deterHexScaleRef.current,
            }
          : null;
        hexResizeStartRef.current = hexPrevRef.current ? performance.now() : null;
      }
      deterHexScaleRef.current = { maxCount, maxElevation };
      // Troca de foco (mesmos cilindros, outro recorte): os que saem somem aos poucos e os que
      // entram sobem do chão, como as colunas do mapa colorido.
      const lastVisible = lastVisibleHexBinsRef.current;
      if (lastVisible && lastVisible !== bins && lastHexBinsRef.current === deterHex && !regrouped) {
        const now = new Set(bins);
        const before = new Set(lastVisible);
        hexFocusRef.current = {
          start: performance.now(),
          out: lastVisible.filter((b) => !now.has(b)),
          incoming: new Set(bins.filter((b) => !before.has(b))),
        };
      }
      lastVisibleHexBinsRef.current = bins;
      const hexFocus = hexFocusRef.current;
      const hexFocusActive = hexFocus.start !== null;
      if (hexFocusActive && hexFocus.out.length) {
        deckLayers.push(
          new ColumnLayer<DeterHexBin>({
            id: DETER_HEX_OUT_LAYER_ID,
            data: hexFocus.out,
            pickable: false,
            diskResolution: 40,
            radius: radiusKm * 1000,
            getPosition: (d) => d.position,
            getFillColor: (d) => hexColor(hexColorRatio(d.count, maxCount)),
            ...deterHexLiftProps(mapRef.current ? hexLift(mapRef.current) : 0, deterHexScaleRef.current),
            coverage: HEX_COVERAGE,
            opacity: 1 - hexFocusOutT(),
          }),
        );
      }
      const prevHex = hexResizeStartRef.current !== null ? hexPrevRef.current : null;
      if (prevHex) {
        deckLayers.push(
          prevHex.layer.clone({
            ...deterHexLiftProps(mapRef.current ? hexLift(mapRef.current) : 0, prevHex.scale),
            ...hexResizeProps(true),
          }),
        );
      }
      // Dados novos: as colunas começam no chão e sobem (startHexIntro, logo abaixo).
      // Só dados novos fazem os cilindros nascerem do chão; mudar a grossura não reinicia a entrada.
      const isNewData = lastDeterHexRef.current !== pipelineLayers.deter.data?.points;
      if (isNewData && mapRef.current) {
        hexIntroStartRef.current = performance.now();
      }
      deckLayers.push(
        new ColumnLayer<DeterHexBin>({
          id: DETER_HEX_LAYER_ID,
          data: bins,
          pickable: true,
          // Cilindros (disco de muitos lados) sobre a grade hexagonal de agrupamento.
          diskResolution: 40,
          radius: radiusKm * 1000,
          getPosition: (d) => d.position,
          getFillColor: (d) => hexColor(hexColorRatio(d.count, maxCount)),
          // Altura (proporcional aos alertas) e relevo seguem a inclinação da câmera, com atraso
          // por célula (deterHexLiftProps / syncLift).
          ...deterHexLiftProps(mapRef.current ? hexLift(mapRef.current) : 0, deterHexScaleRef.current, hexRising()),
          ...hexResizeProps(false),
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
          data: pipelineLayers.deter.data.points.filter((d) => inFocus([d.lon, d.lat])),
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
          data: pipelineLayers.recentFires.data.points.filter((d) => inFocus([d.lon, d.lat])),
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
          data: pipelineLayers.facilities.data.points.filter((d) => inFocus([d.lon, d.lat])),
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
    const hexPoints = pipelineLayers.deter.data?.points;
    if (hasHex && lastDeterHexRef.current !== hexPoints && mapRef.current) startHexIntro(mapRef.current);
    const regroupedNow = hasHex && hexPrevRef.current !== null && lastHexBinsRef.current !== deterHex;
    if (regroupedNow && mapRef.current) startHexResize(mapRef.current);
    if (hasHex && hexFocusRef.current.start !== null && mapRef.current) startHexFocus(mapRef.current);
    if (!hasHex) {
      cancelAnimationFrame(hexIntroRafRef.current);
      cancelAnimationFrame(hexResizeRafRef.current);
      cancelAnimationFrame(hexFocusRafRef.current);
      hexIntroStartRef.current = null;
      hexResizeStartRef.current = null;
      hexPrevRef.current = null;
      hexFocusRef.current = { start: null, out: [], incoming: new Set() };
      lastVisibleHexBinsRef.current = null;
    }
    lastDeterHexRef.current = hasHex ? hexPoints : null;
    lastHexBinsRef.current = hasHex ? deterHex : null;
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
    visibleHexBins,
    inFocus,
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

        const beforeLayer = map.getLayer(FOCUS_MASK_LAYER)
          ? FOCUS_MASK_LAYER
          : map.getLayer("pick-municipalities-line")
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
