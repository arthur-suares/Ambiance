import type maplibregl from "maplibre-gl";
import ufsData from "../data/ufs.json";

/**
 * Carregamento no mapa: enquanto a resposta não chega, os 27 estados sobem e descem em 3D,
 * numa onda de ida e volta: a crista sai do centro do país até as bordas e, na passada seguinte,
 * volta das bordas para o centro.
 *
 * A altura de cada UF vem do feature-state "lift" (0 a 1), atualizado a cada quadro; assim a
 * geometria não é reenviada ao mapa, só um número por estado.
 */

const SOURCE_ID = "loading-wave-source";
const LAYER_ID = "loading-wave-extrusion";

const BASE_HEIGHT = 18000; // m: os estados nunca somem por completo, ficam como placas.
const MAX_HEIGHT = 320000; // m: altura do pico da onda (o Brasil inteiro aparece no zoom ~3,5).
const PASS_MS = 2400; // uma passada da onda (centro → bordas, ou bordas → centro).
const CREST_HALF_WIDTH_DEG = 6; // meia largura da crista: estados a mais que isso dela ficam baixos.
const FADE_IN_MS = 600;
const FADE_OUT_MS = 700;
const WAVE_ORIGIN: [number, number] = [-53.5, -12.5]; // centro aproximado do Brasil.

/** Enquadramento do Brasil usado pelo carregamento. */
export const BRAZIL_BBOX: [number, number, number, number] = [-74, -33.8, -34.8, 5.3];

type UfFeature = { properties: { sigla: string; label: [number, number] } };

const UFS = (ufsData as unknown as { features: UfFeature[] }).features.map((f) => {
  const [lon, lat] = f.properties.label;
  return { id: f.properties.sigla, dist: Math.hypot(lon - WAVE_ORIGIN[0], lat - WAVE_ORIGIN[1]) };
});
// A crista começa e termina fora do país (antes do centro e além das bordas), para os estados das
// pontas subirem e descerem por inteiro antes de ela dar meia-volta.
const REACH_MIN = -CREST_HALF_WIDTH_DEG;
const REACH_MAX = Math.max(...UFS.map((uf) => uf.dist)) + CREST_HALF_WIDTH_DEG;

/**
 * Altura (0 a 1) de um estado a `dist` graus do centro no instante `elapsed`: a crista anda em
 * velocidade constante, numa passada do centro às bordas e na seguinte das bordas ao centro.
 */
function waveLift(elapsed: number, dist: number): number {
  const pass = Math.floor(elapsed / PASS_MS);
  const progress = (elapsed % PASS_MS) / PASS_MS;
  const outward = pass % 2 === 0;
  const front = REACH_MIN + (outward ? progress : 1 - progress) * (REACH_MAX - REACH_MIN);
  const offset = Math.abs(dist - front) / CREST_HALF_WIDTH_DEG;
  return offset >= 1 ? 0 : Math.cos((offset * Math.PI) / 2) ** 1.6;
}

export interface LoadingWave {
  start(): void;
  /** Baixa os estados e remove a camada; `onDone` roda quando eles terminam de descer. */
  stop(onDone?: () => void): void;
  dispose(): void;
}

export function createBrazilLoadingWave(map: maplibregl.Map, reducedMotion: boolean): LoadingWave {
  let raf = 0;
  let startedAt = 0;
  let stoppingAt = 0;
  let onStopped: (() => void) | undefined;
  let running = false;

  const ensureLayer = () => {
    if (!map.getSource(SOURCE_ID)) {
      map.addSource(SOURCE_ID, {
        type: "geojson",
        data: ufsData as GeoJSON.GeoJSON,
        promoteId: "sigla",
      });
    }
    if (!map.getLayer(LAYER_ID)) {
      const lift = ["coalesce", ["feature-state", "lift"], 0];
      map.addLayer({
        id: LAYER_ID,
        type: "fill-extrusion",
        source: SOURCE_ID,
        paint: {
          "fill-extrusion-color": [
            "interpolate",
            ["linear"],
            lift,
            0,
            "#d7ebe0",
            0.5,
            "#5fb38d",
            1,
            "#0f766e",
          ] as unknown as maplibregl.ExpressionSpecification,
          "fill-extrusion-height": [
            "+",
            BASE_HEIGHT,
            ["*", lift, MAX_HEIGHT],
          ] as unknown as maplibregl.ExpressionSpecification,
          "fill-extrusion-base": 0,
          "fill-extrusion-opacity": 0.9,
          "fill-extrusion-vertical-gradient": true,
        },
      });
    }
  };

  const removeLayer = () => {
    if (map.getLayer(LAYER_ID)) map.removeLayer(LAYER_ID);
    if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);
  };

  const frame = (now: number) => {
    if (!map.getSource(SOURCE_ID)) {
      running = false;
      return;
    }
    // Envelope: a onda cresce ao começar e se acalma ao terminar.
    let envelope = Math.min(1, (now - startedAt) / FADE_IN_MS);
    if (stoppingAt) envelope *= Math.max(0, 1 - (now - stoppingAt) / FADE_OUT_MS);
    const ease = envelope * envelope * (3 - 2 * envelope);

    const elapsed = now - startedAt;
    for (const uf of UFS) {
      const wave = reducedMotion ? 0.12 : waveLift(elapsed, uf.dist);
      map.setFeatureState({ source: SOURCE_ID, id: uf.id }, { lift: wave * ease });
    }

    if (stoppingAt && now - stoppingAt >= FADE_OUT_MS) {
      running = false;
      removeLayer();
      const done = onStopped;
      onStopped = undefined;
      done?.();
      return;
    }
    raf = requestAnimationFrame(frame);
  };

  return {
    start() {
      ensureLayer();
      stoppingAt = 0;
      onStopped = undefined;
      if (running) return;
      running = true;
      startedAt = performance.now();
      raf = requestAnimationFrame(frame);
    },
    stop(onDone) {
      if (!running) {
        removeLayer();
        onDone?.();
        return;
      }
      if (!stoppingAt) stoppingAt = performance.now();
      onStopped = onDone;
    },
    dispose() {
      cancelAnimationFrame(raf);
      running = false;
      try {
        removeLayer();
      } catch {
        // O mapa pode já ter sido destruído.
      }
    },
  };
}
