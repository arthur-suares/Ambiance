import type { DeterPoint } from "../types";

// Alertas DETER agrupados numa grade hexagonal: cada célula vira um cilindro, com altura e cor
// pela quantidade de alertas. O tamanho da célula acompanha a área coberta pelos alertas.
export interface DeterHexBin {
  position: [number, number];
  count: number;
  areaKm2: number;
  municipios: string[];
}

/** Limites e passo do ajuste de grossura dos cilindros (multiplica o tamanho da célula). */
export const DETER_COLUMN_SCALE_MIN = 0.1;
export const DETER_COLUMN_SCALE_MAX = 2.5;
export const DETER_COLUMN_SCALE_STEP = 0.05;

/**
 * Agrupa os alertas. `sizeScale` engrossa ou afina os cilindros: muda o tamanho da célula da
 * grade (e, com ele, quantos alertas cada cilindro reúne), para eles nunca se sobreporem.
 */
export function binDeterHexagons(points: DeterPoint[], sizeScale = 1): { bins: DeterHexBin[]; radiusKm: number; extentKm: number; maxCount: number } {
  const valid = points.filter((p) => Number.isFinite(p.lon) && Number.isFinite(p.lat));
  if (valid.length === 0) return { bins: [], radiusKm: 10, extentKm: 0, maxCount: 0 };
  const lat0 = valid.reduce((sum, p) => sum + p.lat, 0) / valid.length;
  const kmPerLon = 111.32 * Math.cos((lat0 * Math.PI) / 180);
  const kmPerLat = 110.57;
  const xs = valid.map((p) => p.lon * kmPerLon);
  const ys = valid.map((p) => p.lat * kmPerLat);
  const extentKm = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const radiusKm = Math.min(60, Math.max(4, extentKm / 40)) * sizeScale;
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
export const HEX_RAMP: [number, number, number][] = [
  [254, 224, 139],
  [253, 174, 97],
  [244, 109, 67],
  [215, 48, 39],
  [165, 0, 38],
];

export function hexColor(ratio: number): [number, number, number, number] {
  const t = Math.min(1, Math.max(0, ratio)) * (HEX_RAMP.length - 1);
  const i = Math.min(HEX_RAMP.length - 2, Math.floor(t));
  const f = t - i;
  const a = HEX_RAMP[i];
  const b = HEX_RAMP[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, 225];
}

/** Valor (0 a 1) que dá a cor de uma célula: raiz da fração, para as células pequenas não sumirem. */
export function hexColorRatio(count: number, maxCount: number): number {
  return Math.sqrt(count / (maxCount || 1));
}

/**
 * UF do mapa de cilindros: a do filtro ou, sem filtro, a única UF presente nos alertas. Com
 * alertas de mais de um estado, não há estado único (null).
 */
export function deterSingleUf(filterUf: string | null | undefined, points: DeterPoint[]): string | null {
  if (filterUf) return filterUf.trim().toUpperCase();
  let uf: string | null = null;
  for (const p of points) {
    const cur = (p.uf || "").trim().toUpperCase();
    if (!cur) continue;
    if (uf && cur !== uf) return null;
    uf = cur;
  }
  return uf;
}

/** Ponto dentro de um anel (raio cruzando as arestas). */
function inRing(x: number, y: number, ring: GeoJSON.Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Ponto [lon, lat] dentro de um polígono ou multipolígono (respeita os buracos). */
export function pointInGeometry(point: [number, number], geometry: GeoJSON.Geometry): boolean {
  const polygons =
    geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
  const [x, y] = point;
  return polygons.some(
    (rings) => rings.length > 0 && inRing(x, y, rings[0]) && !rings.slice(1).some((hole) => inRing(x, y, hole)),
  );
}

/**
 * Só os cilindros cujo centro cai dentro da área (modo foco). Sem área, todos. A escala (máximo e
 * cores) continua a do recorte inteiro, para a legenda e as cores não mudarem ao focar.
 */
export function binsInside(bins: DeterHexBin[], geometry: GeoJSON.Geometry | null): DeterHexBin[] {
  if (!geometry) return bins;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const polygons =
    geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
  for (const rings of polygons) {
    for (const [x, y] of rings[0] ?? []) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return bins.filter(({ position: [x, y] }) =>
    x >= minX && x <= maxX && y >= minY && y <= maxY && pointInGeometry([x, y], geometry),
  );
}
