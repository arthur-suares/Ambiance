// Transição Globo ⇄ Mapa plano com os países "descolando": cada país sai da posição que ocupa
// numa projeção, levanta um pouco (sombra, escala e giro leves) e pousa no lugar dele na outra.
// Desenhado num <canvas> por cima do mapa, que fica escondido enquanto as peças voam e reaparece
// por baixo quando elas pousam.
import type maplibregl from "maplibre-gl";
import type { Topology, GeometryCollection } from "topojson-specification";

type Ring = [number, number][];

interface CountryShape {
  id: string;
  /** Polígonos do país; cada um é um anel externo em [lng, lat]. */
  polygons: Ring[];
}

let countriesPromise: Promise<CountryShape[]> | null = null;

/** Contornos dos países (Natural Earth 1:110m), carregados sob demanda e guardados. */
export function loadCountries(): Promise<CountryShape[]> {
  if (!countriesPromise) {
    countriesPromise = Promise.all([
      import("world-atlas/countries-110m.json"),
      import("topojson-client"),
    ])
      .then(([atlas, topojson]) => {
        const topo = (atlas.default ?? atlas) as unknown as Topology<{ countries: GeometryCollection }>;
        const fc = topojson.feature(topo, topo.objects.countries) as unknown as GeoJSON.FeatureCollection;
        const shapes: CountryShape[] = [];
        fc.features.forEach((feature, index) => {
          const g = feature.geometry;
          if (!g) return;
          const polys =
            g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
          const polygons = polys
            .map((poly) => poly[0] as Ring)
            .filter((ring) => ring && ring.length >= 4);
          if (polygons.length) shapes.push({ id: String(feature.id ?? index), polygons });
        });
        return shapes;
      })
      .catch((err) => {
        countriesPromise = null;
        throw err;
      });
  }
  return countriesPromise;
}

const DEG = Math.PI / 180;
const BRAZIL_ID = "076";
const LAND = "#f2f0ea";
const LAND_BRAZIL = "#e4ecdf";
const BORDER = "#b9ad9b";
const WATER = "#a7c6db";

function toVec(lng: number, lat: number): [number, number, number] {
  const cl = Math.cos(lat * DEG);
  return [cl * Math.cos(lng * DEG), cl * Math.sin(lng * DEG), Math.sin(lat * DEG)];
}

function fromVec(v: [number, number, number]): [number, number] {
  return [Math.atan2(v[1], v[0]) / DEG, Math.asin(Math.max(-1, Math.min(1, v[2]))) / DEG];
}

/** Projeta um vértice no globo; o que está no lado de trás é empurrado para a borda (o horizonte). */
function projectGlobe(
  map: maplibregl.Map,
  c: [number, number, number],
  lng: number,
  lat: number,
): { x: number; y: number; visible: boolean } {
  const p = toVec(lng, lat);
  const dot = p[0] * c[0] + p[1] * c[1] + p[2] * c[2];
  if (dot >= 0.02) {
    const s = map.project([lng, lat]);
    return { x: s.x, y: s.y, visible: true };
  }
  // Componente perpendicular ao centro: aponta para o ponto da borda mais próximo.
  let q: [number, number, number] = [p[0] - dot * c[0], p[1] - dot * c[1], p[2] - dot * c[2]];
  const n = Math.hypot(q[0], q[1], q[2]);
  if (n < 1e-6) q = [-c[1], c[0], 0];
  else q = [q[0] / n, q[1] / n, q[2] / n];
  const h = 0.02;
  const k = Math.sqrt(1 - h * h);
  const edge: [number, number, number] = [h * c[0] + k * q[0], h * c[1] + k * q[1], h * c[2] + k * q[2]];
  const [elng, elat] = fromVec(edge);
  const s = map.project([elng, elat]);
  return { x: s.x, y: s.y, visible: false };
}

function projectFlat(map: maplibregl.Map, lng: number, lat: number): { x: number; y: number } {
  const s = map.project([lng, Math.max(-85, Math.min(85, lat))]);
  return { x: s.x, y: s.y };
}

interface Snapshot {
  /** Por país, por polígono: [x0, y0, x1, y1, ...] na tela. */
  points: Float32Array[][];
  /** Fração dos vértices do país visíveis (1 no plano; 0 = país todo atrás do globo). */
  visible: number[];
  /** Fundo (oceano): no globo é um disco; no plano cobre a tela inteira. */
  disk: { x: number; y: number; r: number };
}

function wrapNear(lng: number, ref: number): number {
  let d = lng - ref;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return ref + d;
}

/** Desloca cada polígono em ±360° para que o país fique inteiro e na cópia do mundo mais perto do centro. */
function unwrapCountries(countries: CountryShape[], centerLng: number): Ring[][] {
  return countries.map((country) => {
    const mean = (ring: Ring) => ring.reduce((s, p) => s + p[0], 0) / ring.length;
    const largest = country.polygons.reduce((a, b) => (b.length > a.length ? b : a));
    const ref = wrapNear(mean(largest), centerLng);
    return country.polygons.map((ring) => {
      const shift = wrapNear(mean(ring), ref) - mean(ring);
      // Dentro do anel, mantém os vértices contínuos (sem salto em ±180°).
      const out: Ring = [];
      let prev = ring[0][0] + shift;
      for (const [lng, lat] of ring) {
        const x = wrapNear(lng + shift, prev);
        out.push([x, lat]);
        prev = x;
      }
      return out;
    });
  });
}

function globeDisk(map: maplibregl.Map): { x: number; y: number; r: number } {
  const center = map.getCenter();
  const c0 = map.project(center);
  const c = toVec(center.lng, center.lat);
  // Raio aparente: maior distância na tela entre o centro e pontos perto do horizonte.
  let r = 0;
  const axis: [number, number, number] = Math.abs(c[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
  // Direção perpendicular ao centro.
  let q: [number, number, number] = [
    axis[0] - (c[0] * axis[0] + c[1] * axis[1] + c[2] * axis[2]) * c[0],
    axis[1] - (c[0] * axis[0] + c[1] * axis[1] + c[2] * axis[2]) * c[1],
    axis[2] - (c[0] * axis[0] + c[1] * axis[1] + c[2] * axis[2]) * c[2],
  ];
  const n = Math.hypot(...q);
  q = [q[0] / n, q[1] / n, q[2] / n];
  for (let a = 70; a <= 90; a += 1) {
    const ca = Math.cos(a * DEG);
    const sa = Math.sin(a * DEG);
    const v: [number, number, number] = [ca * c[0] + sa * q[0], ca * c[1] + sa * q[1], ca * c[2] + sa * q[2]];
    const s = map.project(fromVec(v));
    r = Math.max(r, Math.hypot(s.x - c0.x, s.y - c0.y));
  }
  return { x: c0.x, y: c0.y, r };
}

function snapshot(map: maplibregl.Map, rings: Ring[][], mode: "globe" | "mercator"): Snapshot {
  const center = map.getCenter();
  const c = toVec(center.lng, center.lat);
  const points: Float32Array[][] = [];
  const visible: number[] = [];
  for (const country of rings) {
    let vis = 0;
    let total = 0;
    const polys = country.map((ring) => {
      const arr = new Float32Array(ring.length * 2);
      ring.forEach(([lng, lat], i) => {
        if (mode === "globe") {
          const s = projectGlobe(map, c, lng, lat);
          arr[i * 2] = s.x;
          arr[i * 2 + 1] = s.y;
          if (s.visible) vis += 1;
        } else {
          const s = projectFlat(map, lng, lat);
          arr[i * 2] = s.x;
          arr[i * 2 + 1] = s.y;
          vis += 1;
        }
        total += 1;
      });
      return arr;
    });
    points.push(polys);
    visible.push(total ? vis / total : 0);
  }
  const disk =
    mode === "globe"
      ? globeDisk(map)
      : (() => {
          const el = map.getContainer();
          const w = el.clientWidth;
          const h = el.clientHeight;
          return { x: w / 2, y: h / 2, r: Math.hypot(w, h) };
        })();
  return { points, visible, disk };
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

export interface MorphOptions {
  map: maplibregl.Map;
  canvas: HTMLCanvasElement;
  countries: CountryShape[];
  to: "globe" | "mercator";
  /** Troca a projeção e posiciona a câmera final, com o mapa ainda escondido. */
  swap: () => void;
  /** Chamado quando o mapa deve reaparecer (as peças estão pousando). */
  onReveal: () => void;
  onDone: () => void;
}

/** Roda a animação; devolve uma função que a interrompe. */
export function runProjectionMorph(opts: MorphOptions): () => void {
  const { map, canvas, countries, to } = opts;
  const from = to === "mercator" ? "globe" : "mercator";
  const el = map.getContainer();
  const w = el.clientWidth;
  const h = el.clientHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    opts.swap();
    opts.onReveal();
    opts.onDone();
    return () => {};
  }

  const rings = unwrapCountries(countries, map.getCenter().lng);
  const start = snapshot(map, rings, from);
  // A projeção só troca depois que a camada cobriu o mapa (FADE_IN); até lá, desenha a de saída.
  let end: Snapshot = start;

  // Ordem de saída: de dentro para fora a partir do centro da tela; os de trás do globo por último.
  const cx = w / 2;
  const cy = h / 2;
  const order = rings.map((_, i) => {
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (const poly of start.points[i]) {
      for (let k = 0; k < poly.length; k += 2) {
        sx += poly[k];
        sy += poly[k + 1];
        n += 1;
      }
    }
    const dist = Math.hypot(sx / n - cx, sy / n - cy) / Math.hypot(cx, cy);
    // Países atrás do globo (na saída) saem por último; na volta, os que vão para trás também.
    const hidden = from === "globe" ? (start.visible[i] === 0 ? 0.6 : 0) : 0;
    return dist + hidden + Math.random() * 0.15;
  });
  const sorted = order.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const delay = new Array<number>(rings.length);
  sorted.forEach(([, i], rank) => {
    delay[i] = rank / Math.max(1, rings.length - 1);
  });
  const spin = rings.map(() => (Math.random() * 2 - 1) * 9 * DEG);

  const FADE_IN = 140;
  const STAGGER = 650;
  const FLIGHT = 850;
  const FADE_OUT = 320;
  const flightEnd = FADE_IN + STAGGER + FLIGHT;
  const total = flightEnd + FADE_OUT;
  const t0 = performance.now();
  let raf = 0;
  let revealed = false;
  let stopped = false;
  let swapped = false;

  const draw = (now: number) => {
    const t = now - t0;
    if (!swapped && t >= FADE_IN) {
      swapped = true;
      opts.swap();
      end = snapshot(map, rings, to);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    canvas.style.opacity = String(t < FADE_IN ? t / FADE_IN : t > flightEnd ? 1 - clamp01((t - flightEnd) / FADE_OUT) : 1);

    // Oceano: o disco do globo cresce até cobrir a tela (ou encolhe até virar o globo).
    const g = easeInOut(clamp01((t - FADE_IN) / (STAGGER + FLIGHT)));
    const dx = start.disk.x + (end.disk.x - start.disk.x) * g;
    const dy = start.disk.y + (end.disk.y - start.disk.y) * g;
    const dr = start.disk.r + (end.disk.r - start.disk.r) * g;
    ctx.fillStyle = WATER;
    ctx.beginPath();
    ctx.arc(dx, dy, Math.max(0, dr), 0, Math.PI * 2);
    ctx.fill();

    const lifted: { i: number; e: number; lift: number }[] = [];
    for (let i = 0; i < rings.length; i += 1) {
      const local = clamp01((t - FADE_IN - delay[i] * STAGGER) / FLIGHT);
      const e = easeInOut(local);
      const lift = Math.sin(Math.PI * e);
      lifted.push({ i, e, lift });
    }
    // Os que estão no ar por cima dos que estão parados.
    lifted.sort((a, b) => a.lift - b.lift);

    for (const { i, e, lift } of lifted) {
      const alpha = start.visible[i] > 0 || end.visible[i] > 0
        ? start.visible[i] === 0
          ? clamp01(e * 2.5)
          : end.visible[i] === 0
            ? clamp01((1 - e) * 2.5)
            : 1
        : 0;
      if (alpha <= 0.01) continue;
      const scale = 1 + 0.1 * lift;
      const ang = spin[i] * lift;
      const cosA = Math.cos(ang) * scale;
      const sinA = Math.sin(ang) * scale;
      const rise = 14 * lift;
      const polys = start.points[i].map((sp, p) => {
        const ep = end.points[i][p];
        const out = new Float32Array(sp.length);
        let mx = 0;
        let my = 0;
        for (let k = 0; k < sp.length; k += 2) {
          out[k] = sp[k] + (ep[k] - sp[k]) * e;
          out[k + 1] = sp[k + 1] + (ep[k + 1] - sp[k + 1]) * e;
          mx += out[k];
          my += out[k + 1];
        }
        mx /= sp.length / 2;
        my /= sp.length / 2;
        return { out, mx, my };
      });

      const trace = (offsetY: number, transform: boolean) => {
        ctx.beginPath();
        for (const { out, mx, my } of polys) {
          for (let k = 0; k < out.length; k += 2) {
            let x = out[k];
            let y = out[k + 1];
            if (transform) {
              const rx = x - mx;
              const ry = y - my;
              x = mx + rx * cosA - ry * sinA;
              y = my + rx * sinA + ry * cosA - offsetY;
            }
            if (k === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.closePath();
        }
      };

      ctx.globalAlpha = alpha;
      if (lift > 0.02) {
        ctx.fillStyle = `rgba(20, 40, 60, ${0.22 * lift})`;
        trace(-rise * 0.5, false);
        ctx.fill();
      }
      trace(rise, true);
      ctx.fillStyle = countries[i].id === BRAZIL_ID ? LAND_BRAZIL : LAND;
      ctx.fill();
      ctx.lineWidth = 0.7 + 0.5 * lift;
      ctx.strokeStyle = BORDER;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    if (!revealed && t >= flightEnd - 120) {
      revealed = true;
      opts.onReveal();
    }
    if (t >= total && swapped) {
      stopped = true;
      opts.onDone();
      return;
    }
    raf = requestAnimationFrame(draw);
  };
  raf = requestAnimationFrame(draw);

  return () => {
    if (stopped) return;
    stopped = true;
    if (!swapped) opts.swap();
    cancelAnimationFrame(raf);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };
}
