// Jornada imersiva da landing: Three.js + GSAP ScrollTrigger (+ Lenis, bloom e Tweakpane em ?debug).
// A rolagem conduz a câmera por um território procedural: nuvens -> floresta -> fronteira em
// "espinha de peixe" -> fogo -> pastagem e rebanho -> emissões -> frigorífico e exportação -> dados.
// Tudo é ligado à posição da rolagem (ida e volta); os capítulos em HTML aparecem por estado.

import * as THREE from "three";
import { gsap } from "gsap";

const section = document.querySelector("#jornada");
const stage = document.querySelector("#journey-stage");
const canvas = document.querySelector("#journey-canvas");

/* ------------------------------------------------------------------ */
/* Conteúdo dos capítulos                                              */
/* ------------------------------------------------------------------ */

const CHAPTERS = [
    {
        rail: "Aproximação",
        kicker: "APROXIMAÇÃO",
        lines: ["Tudo começa", "<em>visto de cima.</em>"],
        body: "Atravesse as nuvens até a Amazônia Legal. É assim que a Ambiance lê o território: do globo ao município, sem perder o contexto.",
        stats: [
            { count: 5570, label: "municípios navegáveis" },
            { text: "1985–2025", label: "séries históricas" },
        ],
        query: "Mostre o desmatamento no Pará em 2024",
        app: {
            title: "Globo analítico",
            chips: ["@mapa", "Pará", "2024"],
            answer: "Abri o Pará no globo e colori cada município pelo desmatamento anual. Clique em um município para ver a série completa e as fontes.",
            series: [12, 14, 13, 17, 21, 19, 24, 28, 26, 31, 29, 27],
            unit: "km² (ilustrativo)",
            mode: "choro",
            palette: ["#f2ebc4", "#c8462a"],
        },
    },
    {
        rail: "Floresta",
        kicker: "FLORESTA NATIVA",
        lines: ["O que ainda", "<em>está de pé.</em>"],
        body: "A cobertura do solo do MapBiomas, em 30 metros, separa floresta, pastagem e agricultura ano a ano. Repare na mata ao longo do rio: Área de Preservação Permanente, protegida pelo Código Florestal.",
        stats: [
            { count: 30, suffix: " m", label: "resolução espacial" },
            { count: 41, label: "anos mapeados" },
        ],
        query: "Mostre a cobertura do solo MapBiomas no Pará em 2024: floresta e pastagem",
        app: {
            title: "Uso da terra · MapBiomas",
            chips: ["@mapa", "Cobertura 30 m", "Floresta × Pastagem"],
            answer: "Separei as classes de floresta, pastagem e agricultura. Use o seletor de ano para comparar a transição entre dois períodos.",
            series: [88, 87, 86, 84, 83, 81, 80, 78, 77, 76, 75, 74],
            unit: "% de floresta (ilustrativo)",
            mode: "landuse",
            palette: ["#1f5a37", "#b8a95b"],
        },
    },
    {
        rail: "Fronteira",
        kicker: "FRONTEIRA DO DESMATAMENTO",
        lines: ["A espinha de peixe", "<em>avança.</em>"],
        body: "Uma estrada aberta na floresta puxa ramais laterais, e o corte segue o desenho. Os alertas do DETER/INPE marcam onde a cobertura caiu — em pontos ou em colunas hexagonais 3D.",
        stats: [
            { text: "DETER", label: "alertas do INPE" },
            { text: "3D", label: "hexágonos por densidade" },
        ],
        query: "Mostre os alertas de desmatamento no Pará em hexágonos 3D em 2025",
        app: {
            title: "Alertas de desmatamento",
            chips: ["@mapa", "DETER", "Hexágonos 3D"],
            answer: "Agrupei os alertas em hexágonos: a altura de cada coluna indica quantos alertas caíram ali. Clique em um alerta para comparar imagens de antes e depois.",
            series: [4, 6, 9, 7, 12, 15, 11, 18, 22, 19, 25, 21],
            unit: "alertas/mês (ilustrativo)",
            mode: "hex",
            palette: ["#3b2a1f", "#ff6a3d"],
        },
    },
    {
        rail: "Fogo",
        kicker: "FOCOS DE INCÊNDIO",
        lines: ["Depois do corte,", "<em>a queima.</em>"],
        body: "Focos de calor detectados por satélite aparecem na borda das áreas recém-abertas. A plataforma mostra as janelas das últimas 1, 6 e 24 horas, por município.",
        stats: [
            { text: "1h · 6h · 24h", label: "janelas de detecção" },
            { text: "Satélite", label: "focos georreferenciados" },
        ],
        query: "Mostre os focos de fogo recentes no Pará e em Mato Grosso",
        app: {
            title: "Focos de calor recentes",
            chips: ["@mapa", "Focos 24h", "PA · MT"],
            answer: "Liguei a camada de focos das últimas 24 horas. Troque a janela para 6h ou 1h e cruze com os alertas de desmatamento da mesma área.",
            series: [3, 2, 5, 8, 6, 11, 14, 9, 17, 13, 20, 16],
            unit: "focos/dia (ilustrativo)",
            mode: "points",
            palette: ["#2a1a12", "#ffb347"],
        },
    },
    {
        rail: "Pecuária",
        kicker: "PASTAGEM E REBANHO",
        lines: ["Onde a floresta", "vira <em>pasto.</em>"],
        body: "Pastagem e rebanho bovino municipal (IBGE PPM), abate inspecionado por estado e a localização dos frigoríficos: a cadeia que ocupa a maior parte da área aberta.",
        stats: [
            { text: "IBGE PPM", label: "rebanho municipal" },
            { text: "UF", label: "ranking de abate" },
        ],
        query: "Qual o ranking de abate bovino por UF?",
        app: {
            title: "Cadeia bovina",
            chips: ["@sql", "Abate", "Ranking por UF"],
            answer: "Montei o ranking de abate bovino por estado em barras, com a tabela exportável. Posso destacar os municípios com maior rebanho no mapa.",
            series: [30, 26, 22, 19, 16, 13, 11, 9, 7, 6, 5, 4],
            unit: "ranking (ilustrativo)",
            mode: "bars",
            palette: ["#e7e1d0", "#b8a95b"],
        },
    },
    {
        rail: "Emissões",
        kicker: "EMISSÕES DE CO₂",
        lines: ["O custo que", "<em>sobe ao céu.</em>"],
        body: "Mudança no uso da terra e agropecuária estão entre as maiores fontes de emissão do Brasil. A Ambiance cruza as estimativas do SEEG com o território que as gerou.",
        stats: [
            { text: "SEEG", label: "estimativas de emissão" },
            { text: "tCO₂e", label: "por município e ano" },
        ],
        query: "Qual a evolução das emissões de gases de efeito estufa da agropecuária no Pará?",
        app: {
            title: "Emissões estimadas",
            chips: ["@evolucao", "SEEG", "tCO₂e"],
            answer: "Tracei a série de emissões da agropecuária e da mudança de uso da terra. Dá para reproduzir ano a ano no player temporal.",
            series: [40, 44, 47, 45, 52, 58, 55, 61, 66, 63, 69, 72],
            unit: "MtCO₂e (ilustrativo)",
            mode: "line",
            palette: ["#3a3426", "#e9b955"],
        },
    },
    {
        rail: "Exportação",
        kicker: "FRIGORÍFICO E EXPORTAÇÃO",
        lines: ["Do município", "<em>ao mundo.</em>"],
        body: "Caminhões levam o gado ao frigorífico, e a carne segue para portos e países compradores. Os fluxos do Trase ligam a origem de cada cadeia ao destino e à exposição ao desmatamento.",
        stats: [
            { text: "Trase", label: "fluxos de exportação" },
            { text: "SIF", label: "plantas frigoríficas" },
        ],
        query: "Para quais países vai a carne bovina exportada do Pará? Mostre as rotas no mapa.",
        app: {
            title: "Rotas de exportação",
            chips: ["@mapa", "Trase", "Carne bovina"],
            answer: "Desenhei os arcos da origem até os países compradores; a espessura indica o volume. Posso somar a exposição ao desmatamento de cada rota.",
            series: [10, 14, 12, 18, 22, 20, 26, 24, 29, 33, 31, 36],
            unit: "mil t (ilustrativo)",
            mode: "arcs",
            palette: ["#102026", "#8cd4e6"],
        },
    },
    {
        rail: "Ambiance",
        kicker: "AMBIANCE",
        lines: ["Tudo isso,", "<em>em uma pergunta.</em>"],
        body: "O território vira dado. Pergunte ao Bob por texto ou voz, chame @mapa, @evolucao, @dashboard, @relatorio, @sql ou @leis e receba mapa, série e fonte — com as 29 leis ambientais federais à mão.",
        stats: [
            { count: 29, label: "leis ambientais federais" },
            { count: 6, label: "plugins de análise" },
        ],
        query: "Compare desmatamento, rebanho bovino e emissões no Pará entre 2020 e 2024",
        final: true,
        app: {
            title: "Bob · Hub Ambiance",
            chips: ["@dashboard", "@relatorio", "@leis"],
            answer: "Cruzei desmatamento, rebanho e emissões do Pará entre 2020 e 2024 em um painel, com as fontes de cada número. Quer que eu gere o relatório em PDF?",
            series: [18, 22, 21, 27, 30, 28, 34, 37, 35, 41, 44, 46],
            unit: "índice (ilustrativo)",
            mode: "choro",
            palette: ["#e8f4c4", "#2f7a4a"],
        },
    },
];

// Quadros-chave da câmera (posição e alvo). Capítulo i fica em i/(N-1); o último quadro fecha a jornada.
const KEYFRAMES = [
    { p: [14, 150, 262], l: [0, 22, 140] },
    { p: [-38, 18, 154], l: [-12, 5, 108] },
    { p: [-34, 48, 94], l: [8, 0, 34] },
    { p: [-6, 12, 80], l: [6, 3, 52] },
    { p: [-16, 7, -6], l: [4, 1.5, -30] },
    { p: [-30, 24, -12], l: [2, 26, -42] },
    { p: [-14, 36, -48], l: [30, 6, -92] },
    { p: [6, 178, 12], l: [12, 0, -64] },
    { p: [10, 206, 58], l: [10, 0, -60] },
];
const N = KEYFRAMES.length;

// Parâmetros da cena por quadro-chave, interpolados pela rolagem (ida e volta).
const PARAMS = {
    fog: [0.0016, 0.006, 0.0042, 0.0055, 0.005, 0.0046, 0.0034, 0.0015, 0.0012],
    exposure: [1.06, 0.96, 1.0, 0.86, 1.0, 0.94, 1.0, 1.08, 1.1],
    fire: [0.35, 0.45, 0.8, 1.0, 0.6, 0.7, 0.5, 0.45, 0.4],
    smoke: [0.35, 0.35, 0.7, 1.0, 0.6, 0.65, 0.5, 0.35, 0.3],
    co2: [0, 0, 0.08, 0.2, 0.35, 1.0, 0.45, 0.2, 0.15],
    arcs: [0, 0, 0, 0, 0, 0.04, 1.0, 1.0, 1.0],
    data: [0, 0, 0, 0, 0, 0, 0, 1.0, 1.0],
    bloom: [0.5, 0.4, 0.5, 0.9, 0.5, 0.55, 0.8, 0.75, 0.75],
};

if (section && stage && canvas) {
    initJourney().catch((error) => {
        console.warn("Jornada 3D indisponível:", error);
        stage.classList.add("jr-no-webgl");
    });
}

/* ------------------------------------------------------------------ */
/* Utilitários                                                         */
/* ------------------------------------------------------------------ */

function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function hash2(ix, iy) {
    let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967295;
}

function vnoise(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy);
    const b = hash2(ix + 1, iy);
    const c = hash2(ix, iy + 1);
    const d = hash2(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x, y, octaves = 5) {
    let v = 0;
    let amp = 0.5;
    let f = 1;
    for (let i = 0; i < octaves; i += 1) {
        v += amp * vnoise(x * f, y * f);
        f *= 2.03;
        amp *= 0.5;
    }
    return v;
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (a, b, v) => {
    const t = clamp01((v - a) / (b - a));
    return t * t * (3 - 2 * t);
};
const easeInOut = (f) => (f < 0.5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2);
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

function sampleParam(list, s) {
    const i = Math.min(list.length - 2, Math.max(0, Math.floor(s)));
    const f = smooth(0, 1, s - i);
    return list[i] + (list[i + 1] - list[i]) * f;
}

/* ------------------------------------------------------------------ */
/* Desenho do território                                               */
/* ------------------------------------------------------------------ */

const riverX = (z) => 30 * Math.sin(z * 0.022) + 10 * Math.sin(z * 0.061) - 20;
const roadX = (z) => 18 + 4 * Math.sin(z * 0.01);
const SIDE_ROADS = [57, 44, 31, 18, 5].map((zr, k) => ({
    zr,
    rx: roadX(zr),
    left: 30 + hash2(k, 3) * 26,
    right: 18 + hash2(k, 9) * 24,
}));
const FACILITY = { x: 34, z: -88 };

function roadDist(x, z) {
    let d = 1e9;
    if (z < 66) d = Math.abs(x - roadX(z));
    for (const r of SIDE_ROADS) {
        const minX = r.rx - r.left;
        const maxX = r.rx + r.right;
        const dx = x < minX ? minX - x : x > maxX ? x - maxX : 0;
        const dd = Math.hypot(dx, z - r.zr);
        if (dd < d) d = dd;
    }
    // Acesso ao frigorífico.
    const ax0 = roadX(FACILITY.z);
    const adx = x < ax0 ? ax0 - x : x > FACILITY.x - 6 ? x - (FACILITY.x - 6) : 0;
    const ad = Math.hypot(adx, z - FACILITY.z);
    if (ad < d) d = ad;
    return d;
}

function land(x, z, o) {
    const n1 = fbm(x * 0.02 + 3.1, z * 0.02 - 1.7, 4);
    const rd = roadDist(x, z);
    const rv = Math.abs(x - riverX(z));
    let pasture = smooth(8, -8, z + (n1 - 0.5) * 30);
    const reserve = smooth(0.62, 0.7, fbm(x * 0.028 + 11, z * 0.028 + 5, 3));
    pasture *= 1 - reserve;
    let clear = 0;
    if (z > -8 && z < 68) clear = smooth(9.5, 4.5, rd + (n1 - 0.5) * 7);
    clear *= 1 - pasture;
    const app = smooth(9, 6, rv); // mata ciliar (APP)
    pasture *= 1 - app;
    clear *= 1 - app;
    const road = smooth(1.9, 0.9, rd) * (1 - smooth(4, 2.5, rv));
    const forest = Math.max(0, 1 - Math.max(pasture, clear));
    const burn = clear * smooth(40, 50, z) * smooth(0.42, 0.58, fbm(x * 0.08, z * 0.08, 2));
    o.pasture = pasture;
    o.clear = clear;
    o.forest = forest;
    o.road = road;
    o.rv = rv;
    o.rd = rd;
    o.burn = burn;
    return o;
}

function heightAt(x, z) {
    let h = fbm(x * 0.011, z * 0.011, 5) * 13 + fbm(x * 0.045 + 7, z * 0.045, 3) * 2.2 - 1.5;
    const rv = Math.abs(x - riverX(z));
    h -= 6.5 * Math.exp(-(rv * rv) / 28);
    return h;
}

/* ------------------------------------------------------------------ */
/* Geometrias auxiliares                                               */
/* ------------------------------------------------------------------ */

function paint(geo, color) {
    const count = geo.attributes.position.count;
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
        arr[i * 3] = color.r;
        arr[i * 3 + 1] = color.g;
        arr[i * 3 + 2] = color.b;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    return geo;
}

function prepared(geo, color) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g.attributes.uv) g.deleteAttribute("uv");
    return paint(g, color);
}

function mergeNonIndexed(geos) {
    let total = 0;
    geos.forEach((g) => {
        total += g.attributes.position.count;
    });
    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    const col = new Float32Array(total * 3);
    let offset = 0;
    geos.forEach((g) => {
        pos.set(g.attributes.position.array, offset * 3);
        nor.set(g.attributes.normal.array, offset * 3);
        col.set(g.attributes.color.array, offset * 3);
        offset += g.attributes.position.count;
    });
    const merged = new THREE.BufferGeometry();
    merged.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    merged.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    merged.setAttribute("color", new THREE.BufferAttribute(col, 3));
    merged.computeBoundingSphere();
    return merged;
}

// Copa orgânica: icosaedro deformado por ruído na posição (vértices coincidentes continuam juntos),
// com normais elípticas suaves.
function makeCrown(sx, sy, sz, cx, cy, cz, seed, color) {
    const g = new THREE.IcosahedronGeometry(1, 1);
    const p = g.attributes.position;
    const n = g.attributes.normal;
    for (let i = 0; i < p.count; i += 1) {
        const x0 = p.getX(i);
        const y0 = p.getY(i);
        const z0 = p.getZ(i);
        const k = 0.8 + 0.4 * vnoise(x0 * 2.3 + seed, z0 * 2.3 + y0 * 1.7 + seed * 0.5);
        let y = y0 * sy * k;
        if (y < -0.35 * sy) y = -0.35 * sy + (y + 0.35 * sy) * 0.35;
        const x = x0 * sx * k;
        const z = z0 * sz * k;
        p.setXYZ(i, x + cx, y + cy, z + cz);
        const nx = x / (sx * sx);
        const ny = y / (sy * sy);
        const nz = z / (sz * sz);
        const len = Math.hypot(nx, ny, nz) || 1;
        n.setXYZ(i, nx / len, ny / len, nz / len);
    }
    if (g.attributes.uv) g.deleteAttribute("uv");
    return paint(g, color);
}

function cloudTexture() {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 256;
    const g = c.getContext("2d");
    const r = mulberry32(7);
    for (let i = 0; i < 36; i += 1) {
        const x = 56 + r() * 144;
        const y = 84 + r() * 92;
        const rad = 24 + r() * 60;
        const grd = g.createRadialGradient(x, y, 0, x, y, rad);
        grd.addColorStop(0, "rgba(255,255,255,0.55)");
        grd.addColorStop(0.5, "rgba(255,255,255,0.2)");
        grd.addColorStop(1, "rgba(255,255,255,0)");
        g.fillStyle = grd;
        g.beginPath();
        g.arc(x, y, rad, 0, Math.PI * 2);
        g.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/* ------------------------------------------------------------------ */
/* Partículas (fogo, faíscas, fumaça, CO₂, vapor) em shader próprio    */
/* ------------------------------------------------------------------ */

const PARTICLE_VERT = /* glsl */ `
    uniform float uTime;
    uniform float uPR;
    uniform float uSize;
    uniform float uRise;
    uniform float uSpeed;
    uniform float uWind;
    uniform float uGrow;
    uniform float uSpread;
    attribute vec3 aSource;
    attribute float aSeed;
    varying float vLife;
    void main() {
        float sp = uSpeed * (0.65 + fract(aSeed * 7.31) * 0.7);
        float life = fract(uTime * sp + aSeed);
        float a = aSeed * 61.0;
        vec3 p = aSource;
        p.x += sin(a + life * 5.0) * uSpread * life + life * life * uWind;
        p.z += cos(a * 1.37 + life * 4.0) * uSpread * life;
        p.y += pow(life, 0.85) * uRise * (0.6 + fract(aSeed * 3.71) * 0.8);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float sz = uSize * (0.5 + fract(aSeed * 13.7)) * mix(1.0 - life, 0.35 + life * 1.4, uGrow);
        gl_PointSize = sz * uPR * (260.0 / max(-mv.z, 0.1));
        vLife = life;
    }
`;

const FIRE_FRAG = /* glsl */ `
    uniform float uIntensity;
    varying float vLife;
    void main() {
        vec2 c = gl_PointCoord - 0.5;
        float d = length(c);
        if (d > 0.5) discard;
        float core = pow(1.0 - d * 2.0, 1.6);
        vec3 col = mix(vec3(1.0, 0.9, 0.55), vec3(1.0, 0.38, 0.08), smoothstep(0.0, 0.45, vLife));
        col = mix(col, vec3(0.45, 0.06, 0.02), smoothstep(0.45, 1.0, vLife));
        float a = core * (1.0 - vLife) * uIntensity;
        gl_FragColor = vec4(col * a * 3.2, a);
    }
`;

const SMOKE_FRAG = /* glsl */ `
    uniform float uIntensity;
    uniform float uAlpha;
    uniform vec3 uColor;
    varying float vLife;
    void main() {
        vec2 c = gl_PointCoord - 0.5;
        float d = length(c);
        if (d > 0.5) discard;
        float soft = smoothstep(0.5, 0.0, d);
        float a = soft * smoothstep(0.0, 0.12, vLife) * (1.0 - vLife) * uAlpha * uIntensity;
        gl_FragColor = vec4(uColor, a);
    }
`;

function makeParticles({ sources, count, jitter, kind, size, rise, speed, wind, spread, color, alpha, timeU, prU }) {
    const geo = new THREE.BufferGeometry();
    const src = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    const r = mulberry32(count * 13 + Math.round(size * 7));
    for (let i = 0; i < count; i += 1) {
        const s = sources[i % sources.length];
        src[i * 3] = s.x + (r() - 0.5) * jitter;
        src[i * 3 + 1] = s.y;
        src[i * 3 + 2] = s.z + (r() - 0.5) * jitter;
        seeds[i] = r();
    }
    geo.setAttribute("position", new THREE.BufferAttribute(src.slice(), 3));
    geo.setAttribute("aSource", new THREE.BufferAttribute(src, 3));
    geo.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));
    const fire = kind === "fire";
    const mat = new THREE.ShaderMaterial({
        uniforms: {
            uTime: timeU,
            uPR: prU,
            uSize: { value: size },
            uRise: { value: rise },
            uSpeed: { value: speed },
            uWind: { value: wind },
            uGrow: { value: fire ? 0 : 1 },
            uSpread: { value: spread },
            uIntensity: { value: 1 },
            uAlpha: { value: alpha ?? 0.4 },
            uColor: { value: new THREE.Color(color || "#7a7066") },
        },
        vertexShader: PARTICLE_VERT,
        fragmentShader: fire ? FIRE_FRAG : SMOKE_FRAG,
        transparent: true,
        depthWrite: false,
        blending: fire ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    return points;
}

/* ------------------------------------------------------------------ */
/* Inicialização                                                       */
/* ------------------------------------------------------------------ */

async function loadScrollTrigger() {
    const urls = ["gsap/ScrollTrigger", "https://cdn.jsdelivr.net/npm/gsap@3.13.0/ScrollTrigger.js/+esm"];
    for (const url of urls) {
        try {
            const mod = await import(url);
            const ST = mod.ScrollTrigger || mod.default;
            if (ST) {
                gsap.registerPlugin(ST);
                return ST;
            }
        } catch {
            /* tenta a próxima origem */
        }
    }
    return null;
}

async function loadPostprocessing() {
    try {
        const [ec, rp, ub, op] = await Promise.all([
            import("three/addons/postprocessing/EffectComposer.js"),
            import("three/addons/postprocessing/RenderPass.js"),
            import("three/addons/postprocessing/UnrealBloomPass.js"),
            import("three/addons/postprocessing/OutputPass.js"),
        ]);
        return {
            EffectComposer: ec.EffectComposer,
            RenderPass: rp.RenderPass,
            UnrealBloomPass: ub.UnrealBloomPass,
            OutputPass: op.OutputPass,
        };
    } catch (error) {
        console.warn("Pós-processamento indisponível; renderização direta.", error);
        return null;
    }
}

async function initLenis(ST, reduced) {
    if (reduced) return null;
    try {
        const mod = await import("https://cdn.jsdelivr.net/npm/lenis@1/+esm");
        const Lenis = mod.default || mod.Lenis;
        const lenis = new Lenis({ lerp: 0.085, wheelMultiplier: 0.9, anchors: true });
        if (ST) lenis.on("scroll", ST.update);
        gsap.ticker.add((time) => lenis.raf(time * 1000));
        gsap.ticker.lagSmoothing(0);
        window.ambianceLenis = lenis;
        return lenis;
    } catch {
        return null;
    }
}

async function initJourney() {
    const isMobile = window.matchMedia("(max-width: 760px)").matches;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const debug = new URLSearchParams(window.location.search).has("debug");
    const loader = document.querySelector("#jr-loader");
    const loaderText = loader?.querySelector("span");
    const setLoader = (text) => {
        if (loaderText) loaderText.textContent = text;
    };

    // ---------------- DOM dos capítulos ----------------
    const ui = buildChapterDom();

    // ---------------- Renderer, cena, câmera ----------------
    let renderer;
    try {
        renderer = new THREE.WebGLRenderer({ canvas, antialias: !isMobile, powerPreference: "high-performance" });
    } catch (error) {
        stage.classList.add("jr-no-webgl");
        throw error;
    }
    const pixelRatio = Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 1.75);
    renderer.setPixelRatio(pixelRatio);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(46, 1, 0.5, 2400);
    camera.position.set(...KEYFRAMES[0].p);

    const timeU = { value: 0 };
    const prU = { value: pixelRatio };
    const dataU = { value: 0 };

    const SUN_DIR = new THREE.Vector3(-0.45, 0.3, -0.84).normalize();
    const horizon = new THREE.Color("#e3d4bb");
    scene.fog = new THREE.FogExp2(new THREE.Color("#d9cfbd"), 0.002);

    // Céu em shader (também gera o ambiente de reflexo via PMREM).
    const skyUniforms = {
        uSunDir: { value: SUN_DIR.clone() },
        uZenith: { value: new THREE.Color("#3d6ea9") },
        uHorizon: { value: horizon },
        uGround: { value: new THREE.Color("#5b584a") },
        uSunColor: { value: new THREE.Color("#fff0d2") },
    };
    const skyMat = new THREE.ShaderMaterial({
        uniforms: skyUniforms,
        vertexShader: /* glsl */ `
            varying vec3 vDir;
            void main() {
                vDir = position;
                vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                gl_Position = p.xyww;
            }
        `,
        fragmentShader: /* glsl */ `
            uniform vec3 uSunDir;
            uniform vec3 uZenith;
            uniform vec3 uHorizon;
            uniform vec3 uGround;
            uniform vec3 uSunColor;
            varying vec3 vDir;
            void main() {
                vec3 d = normalize(vDir);
                float h = d.y;
                vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.45));
                col = mix(col, uGround, smoothstep(0.0, -0.22, h));
                float sd = max(dot(d, uSunDir), 0.0);
                col += uSunColor * (pow(sd, 1200.0) * 9.0 + pow(sd, 14.0) * 0.32 + pow(sd, 3.0) * 0.14);
                gl_FragColor = vec4(col, 1.0);
            }
        `,
        side: THREE.BackSide,
        depthWrite: false,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(50, 48, 24), skyMat);
    sky.renderOrder = -1000;
    sky.frustumCulled = false;
    scene.add(sky);

    try {
        const pmrem = new THREE.PMREMGenerator(renderer);
        const envScene = new THREE.Scene();
        envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMat));
        scene.environment = pmrem.fromScene(envScene, 0.04).texture;
        scene.environmentIntensity = 0.55;
        pmrem.dispose();
    } catch {
        /* sem ambiente: só as luzes diretas */
    }

    // Luzes.
    const hemi = new THREE.HemisphereLight(0xbfd3e3, 0x3a3020, 0.85);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffe0b4, 3.1);
    sun.castShadow = true;
    sun.shadow.mapSize.set(isMobile ? 1024 : 2048, isMobile ? 1024 : 2048);
    const sc = sun.shadow.camera;
    sc.left = -90;
    sc.right = 90;
    sc.top = 90;
    sc.bottom = -90;
    sc.near = 1;
    sc.far = 460;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.6;
    scene.add(sun, sun.target);

    // Primeiro quadro (só céu) enquanto o território é gerado.
    const resize = () => {
        const w = stage.clientWidth || window.innerWidth;
        const h = stage.clientHeight || window.innerHeight;
        camera.aspect = w / h;
        camera.fov = w / h < 0.8 ? 62 : 46;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
        if (composer) composer.setSize(w, h);
        if (bloom) bloom.setSize(w, h);
    };
    let composer = null;
    let bloom = null;
    resize();
    camera.lookAt(...KEYFRAMES[0].l);
    renderer.render(scene, camera);

    const postPromise = loadPostprocessing();
    const stPromise = loadScrollTrigger();

    await nextFrame();
    setLoader("Modelando o relevo…");
    await nextFrame();

    // ---------------- Terreno ----------------
    const L = {};
    const T_SIZE = 560;
    const T_SEG = isMobile ? 210 : 320;
    const tGeo = new THREE.PlaneGeometry(T_SIZE, T_SIZE, T_SEG, T_SEG);
    tGeo.rotateX(-Math.PI / 2);
    tGeo.translate(0, 0, -10);
    const tPos = tGeo.attributes.position;
    const tCol = new Float32Array(tPos.count * 3);
    const C = {
        f1: new THREE.Color("#1a3720"),
        f2: new THREE.Color("#2c5828"),
        f3: new THREE.Color("#46713a"),
        p1: new THREE.Color("#8d9a4d"),
        p2: new THREE.Color("#b5a862"),
        s1: new THREE.Color("#9a6440"),
        s2: new THREE.Color("#734630"),
        burn: new THREE.Color("#2a201b"),
        road: new THREE.Color("#b07c55"),
        bank: new THREE.Color("#a3946f"),
    };
    const c1 = new THREE.Color();
    const c2 = new THREE.Color();
    for (let i = 0; i < tPos.count; i += 1) {
        const x = tPos.getX(i);
        const z = tPos.getZ(i);
        const y = heightAt(x, z);
        tPos.setY(i, y);
        land(x, z, L);
        const cn = fbm(x * 0.22, z * 0.22, 2);
        c1.copy(C.f1).lerp(C.f2, cn).lerp(C.f3, Math.max(0, cn - 0.6) * 1.6);
        if (L.pasture > 0.001) {
            c2.copy(C.p1).lerp(C.p2, fbm(x * 0.06 + 4, z * 0.06, 3));
            c1.lerp(c2, L.pasture);
        }
        if (L.clear > 0.001) {
            c2.copy(C.s1).lerp(C.s2, fbm(x * 0.09 + 2, z * 0.09, 2));
            c1.lerp(c2, L.clear);
        }
        if (L.burn > 0.001) c1.lerp(C.burn, L.burn * 0.85);
        if (L.road > 0.001) c1.lerp(C.road, L.road);
        if (L.rv < 8 && y < 1.2) c1.lerp(C.bank, smooth(8, 3.5, L.rv) * 0.55);
        tCol[i * 3] = c1.r;
        tCol[i * 3 + 1] = c1.g;
        tCol[i * 3 + 2] = c1.b;
        if (i % 20000 === 0) await nextFrame();
    }
    tGeo.setAttribute("color", new THREE.BufferAttribute(tCol, 3));
    tGeo.computeVertexNormals();

    const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 });
    terrainMat.onBeforeCompile = (shader) => {
        shader.uniforms.uData = dataU;
        shader.uniforms.uTime = timeU;
        shader.vertexShader = shader.vertexShader
            .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;")
            .replace("#include <project_vertex>", "vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#include <project_vertex>");
        shader.fragmentShader = shader.fragmentShader
            .replace("#include <common>", "#include <common>\nuniform float uData;\nuniform float uTime;\nvarying vec3 vWPos;")
            .replace(
                "#include <emissivemap_fragment>",
                `#include <emissivemap_fragment>
                if (uData > 0.001) {
                    vec2 q = vWPos.xz / 16.0;
                    vec2 cell = floor(q);
                    float hv = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
                    vec3 choro = mix(vec3(0.93, 0.95, 0.62), vec3(0.86, 0.24, 0.12), hv);
                    vec2 g = abs(fract(q - 0.5) - 0.5) / max(fwidth(q), vec2(1e-4));
                    float line = 1.0 - min(min(g.x, g.y), 1.0);
                    float dist = length(vWPos.xz - vec2(30.0, -40.0));
                    float sweep = smoothstep(0.0, 0.12, uData * 1.25 - dist / 320.0);
                    float scan = smoothstep(0.02, 0.0, abs(uData * 1.25 - dist / 320.0)) * step(0.01, uData) * (1.0 - step(0.99, uData));
                    diffuseColor.rgb = mix(diffuseColor.rgb, choro * 0.82, sweep * 0.55);
                    totalEmissiveRadiance += vec3(0.72, 0.95, 0.5) * (line * sweep * 0.7 + scan * 1.6);
                }`,
            );
    };
    const terrain = new THREE.Mesh(tGeo, terrainMat);
    terrain.receiveShadow = true;
    scene.add(terrain);

    const water = new THREE.Mesh(
        new THREE.PlaneGeometry(T_SIZE, T_SIZE).rotateX(-Math.PI / 2).translate(0, -1.7, -10),
        new THREE.MeshStandardMaterial({ color: 0x163c43, roughness: 0.05, metalness: 0.0, envMapIntensity: 1.4 }),
    );
    water.receiveShadow = true;
    scene.add(water);

    setLoader("Plantando a floresta…");
    await nextFrame();

    // ---------------- Floresta ----------------
    const UP = new THREE.Vector3(0, 1, 0);
    const trunkColor = new THREE.Color(0.2, 0.13, 0.08);
    const crownColor = new THREE.Color(0.92, 0.92, 0.92);
    const treeGeoA = mergeNonIndexed([
        prepared(new THREE.CylinderGeometry(0.12, 0.2, 2.8, 5).translate(0, 1.4, 0), trunkColor),
        makeCrown(1.7, 1.08, 1.7, 0, 3.1, 0, 1.3, crownColor),
        makeCrown(1.1, 0.8, 1.1, 0.9, 3.6, 0.5, 4.1, crownColor),
    ]);
    const treeGeoB = mergeNonIndexed([
        prepared(new THREE.CylinderGeometry(0.2, 0.34, 6.6, 6).translate(0, 3.3, 0), trunkColor),
        makeCrown(2.8, 0.9, 2.8, 0, 6.9, 0, 7.7, crownColor),
        makeCrown(1.6, 0.7, 1.6, -1.2, 7.3, 0.6, 2.2, crownColor),
    ]);
    const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
    treeMat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = timeU;
        shader.vertexShader = shader.vertexShader
            .replace("#include <common>", "#include <common>\nuniform float uTime;")
            .replace(
                "#include <begin_vertex>",
                `#include <begin_vertex>
                #ifdef USE_INSTANCING
                    float sway = sin(uTime * 1.3 + instanceMatrix[3].x * 0.21 + instanceMatrix[3].z * 0.17);
                    transformed.x += sway * 0.05 * max(transformed.y - 1.5, 0.0);
                    transformed.z += cos(uTime * 1.1 + instanceMatrix[3].x * 0.13) * 0.03 * max(transformed.y - 1.5, 0.0);
                #endif`,
            );
    };

    const rng = mulberry32(42);
    const tmpM = new THREE.Matrix4();
    const tmpQ = new THREE.Quaternion();
    const tmpS = new THREE.Vector3();
    const tmpP = new THREE.Vector3();
    const tmpC = new THREE.Color();

    function placeTrees(geo, count, sMin, sMax) {
        const mesh = new THREE.InstancedMesh(geo, treeMat, count);
        let placed = 0;
        let attempts = 0;
        while (placed < count && attempts < count * 14) {
            attempts += 1;
            const x = (rng() * 2 - 1) * 190;
            const z = -235 + rng() * 495;
            if (Math.abs(x) > 115 && rng() > 0.35) continue;
            land(x, z, L);
            if (L.forest < 0.62 || L.rv < 4.2 || L.rd < 2.6) continue;
            const y = heightAt(x, z);
            if (y < -0.9) continue;
            const s = sMin + rng() * (sMax - sMin);
            tmpS.set(s, s * (0.85 + rng() * 0.35), s);
            tmpQ.setFromAxisAngle(UP, rng() * Math.PI * 2);
            tmpP.set(x, y - 0.25, z);
            tmpM.compose(tmpP, tmpQ, tmpS);
            mesh.setMatrixAt(placed, tmpM);
            tmpC.setHSL(0.23 + rng() * 0.11, 0.36 + rng() * 0.24, 0.19 + rng() * 0.15, THREE.SRGBColorSpace);
            mesh.setColorAt(placed, tmpC);
            placed += 1;
        }
        mesh.count = placed;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        scene.add(mesh);
        return mesh;
    }
    placeTrees(treeGeoA, isMobile ? 3400 : 8600, 0.8, 1.55);
    await nextFrame();
    placeTrees(treeGeoB, isMobile ? 260 : 620, 0.9, 1.35);

    setLoader("Abrindo a fronteira…");
    await nextFrame();

    // ---------------- Fronteira: tocos e troncos caídos ----------------
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x3f2d22, roughness: 0.95 });
    const stumpCount = isMobile ? 500 : 1100;
    const stumps = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.3, 0.6, 6), woodMat, stumpCount);
    const logs = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.22, 3.4, 6), woodMat, Math.round(stumpCount * 0.38));
    {
        let si = 0;
        let li = 0;
        let tries = 0;
        while ((si < stumps.count || li < logs.count) && tries < 40000) {
            tries += 1;
            const x = -48 + rng() * 120;
            const z = -6 + rng() * 74;
            land(x, z, L);
            if (L.clear < 0.62 || L.rd < 2.4) continue;
            const y = heightAt(x, z);
            if (si < stumps.count && rng() < 0.72) {
                tmpQ.setFromAxisAngle(UP, rng() * 6.28);
                tmpS.setScalar(0.7 + rng() * 0.7);
                tmpP.set(x, y + 0.15, z);
                tmpM.compose(tmpP, tmpQ, tmpS);
                stumps.setMatrixAt(si, tmpM);
                si += 1;
            } else if (li < logs.count) {
                const e = new THREE.Euler(0, rng() * 6.28, Math.PI / 2);
                tmpQ.setFromEuler(e);
                tmpS.setScalar(0.7 + rng() * 0.6);
                tmpP.set(x, y + 0.2, z);
                tmpM.compose(tmpP, tmpQ, tmpS);
                logs.setMatrixAt(li, tmpM);
                li += 1;
            }
        }
        stumps.count = si;
        logs.count = li;
    }
    [stumps, logs].forEach((m) => {
        m.castShadow = true;
        m.receiveShadow = true;
        m.instanceMatrix.needsUpdate = true;
        scene.add(m);
    });

    // ---------------- Fogo, faíscas e fumaça ----------------
    const fireSources = [];
    {
        let tries = 0;
        while (fireSources.length < 42 && tries < 20000) {
            tries += 1;
            const x = -42 + rng() * 110;
            const z = 44 + rng() * 22;
            land(x, z, L);
            if (L.clear < 0.5 || L.rd < 3) continue;
            fireSources.push(new THREE.Vector3(x, heightAt(x, z) + 0.2, z));
        }
        if (!fireSources.length) fireSources.push(new THREE.Vector3(6, 4, 54));
    }
    const fireCenter = fireSources.reduce((acc, v) => acc.add(v), new THREE.Vector3()).multiplyScalar(1 / fireSources.length);

    const flames = makeParticles({ sources: fireSources, count: isMobile ? 500 : 1000, jitter: 3.2, kind: "fire", size: 7.5, rise: 2.6, speed: 0.9, wind: 0.6, spread: 0.6, timeU, prU });
    const sparks = makeParticles({ sources: fireSources, count: isMobile ? 900 : 1900, jitter: 3.6, kind: "fire", size: 1.9, rise: 11, speed: 0.24, wind: 2.4, spread: 1.4, timeU, prU });
    const smoke = makeParticles({ sources: fireSources, count: isMobile ? 380 : 760, jitter: 4, kind: "smoke", size: 34, rise: 36, speed: 0.05, wind: 16, spread: 2.5, color: "#6f6458", alpha: 0.42, timeU, prU });
    scene.add(smoke, flames, sparks);

    const fireLights = [0, 1].map((k) => {
        const light = new THREE.PointLight(0xff7a2a, 60, 70, 1.4);
        light.position.copy(fireCenter).add(new THREE.Vector3(k ? 10 : -8, 3.2, k ? -3 : 2));
        scene.add(light);
        return light;
    });

    setLoader("Soltando o rebanho…");
    await nextFrame();

    // ---------------- Pastagem: rebanho Nelore e cercas ----------------
    const cattleGeo = mergeNonIndexed([
        prepared(new THREE.BoxGeometry(1.0, 0.48, 0.42).translate(0, 0.62, 0), new THREE.Color(1, 1, 1)),
        prepared(new THREE.BoxGeometry(0.24, 0.2, 0.3).translate(0.24, 0.92, 0), new THREE.Color(0.95, 0.95, 0.95)),
        prepared(new THREE.BoxGeometry(0.3, 0.26, 0.22).translate(0.62, 0.74, 0), new THREE.Color(0.9, 0.9, 0.9)),
        prepared(new THREE.BoxGeometry(0.1, 0.42, 0.1).translate(-0.38, 0.21, -0.14), new THREE.Color(0.6, 0.6, 0.6)),
        prepared(new THREE.BoxGeometry(0.1, 0.42, 0.1).translate(-0.38, 0.21, 0.14), new THREE.Color(0.6, 0.6, 0.6)),
        prepared(new THREE.BoxGeometry(0.1, 0.42, 0.1).translate(0.36, 0.21, -0.14), new THREE.Color(0.6, 0.6, 0.6)),
        prepared(new THREE.BoxGeometry(0.1, 0.42, 0.1).translate(0.36, 0.21, 0.14), new THREE.Color(0.6, 0.6, 0.6)),
    ]);
    const cattleMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 });
    const cattleCount = isMobile ? 320 : 680;
    const cattle = new THREE.InstancedMesh(cattleGeo, cattleMat, cattleCount);
    const herdCenters = [];
    {
        let tries = 0;
        while (herdCenters.length < 11 && tries < 4000) {
            tries += 1;
            const x = -44 + rng() * 90;
            const z = -12 - rng() * 70;
            land(x, z, L);
            if (L.pasture > 0.75) herdCenters.push({ x, z, dir: rng() * 6.28 });
        }
        herdCenters.unshift({ x: 2, z: -28, dir: 0.4 });
        let ci = 0;
        tries = 0;
        while (ci < cattleCount && tries < 30000) {
            tries += 1;
            const h = herdCenters[ci % herdCenters.length];
            const ang = rng() * 6.28;
            const rad = Math.sqrt(rng()) * 9;
            const x = h.x + Math.cos(ang) * rad;
            const z = h.z + Math.sin(ang) * rad * 0.7;
            land(x, z, L);
            if (L.pasture < 0.6 || L.rd < 2) continue;
            tmpQ.setFromAxisAngle(UP, h.dir + (rng() - 0.5) * 1.6);
            tmpS.setScalar(0.9 + rng() * 0.25);
            tmpP.set(x, heightAt(x, z) - 0.05, z);
            tmpM.compose(tmpP, tmpQ, tmpS);
            cattle.setMatrixAt(ci, tmpM);
            if (rng() < 0.16) tmpC.setHSL(0.07, 0.35, 0.3 + rng() * 0.1, THREE.SRGBColorSpace);
            else tmpC.setHSL(0.11, 0.08 + rng() * 0.06, 0.74 + rng() * 0.14, THREE.SRGBColorSpace);
            cattle.setColorAt(ci, tmpC);
            ci += 1;
        }
        cattle.count = ci;
    }
    cattle.castShadow = true;
    cattle.receiveShadow = true;
    cattle.instanceMatrix.needsUpdate = true;
    if (cattle.instanceColor) cattle.instanceColor.needsUpdate = true;
    scene.add(cattle);

    {
        const pts = [];
        for (let gx = -78; gx <= 78; gx += 26) {
            for (let z = -6; z > -150; z -= 4) {
                const mx = gx + 13 * 0;
                land(mx, z - 2, L);
                if (L.pasture < 0.6 || L.rd < 2.5) continue;
                pts.push(mx, heightAt(mx, z) + 0.45, z, mx, heightAt(mx, z - 4) + 0.45, z - 4);
            }
        }
        for (let gz = -20; gz > -150; gz -= 24) {
            for (let x = -90; x < 90; x += 4) {
                land(x + 2, gz, L);
                if (L.pasture < 0.6 || L.rd < 2.5) continue;
                pts.push(x, heightAt(x, gz) + 0.45, gz, x + 4, heightAt(x + 4, gz) + 0.45, gz);
            }
        }
        const fenceGeo = new THREE.BufferGeometry();
        fenceGeo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
        const fences = new THREE.LineSegments(fenceGeo, new THREE.LineBasicMaterial({ color: 0x4a4134, transparent: true, opacity: 0.55 }));
        scene.add(fences);
    }

    // ---------------- Emissões (CO₂ sobe do território) ----------------
    const co2Sources = [];
    {
        let tries = 0;
        while (co2Sources.length < 160 && tries < 8000) {
            tries += 1;
            const x = -60 + rng() * 120;
            const z = -80 + rng() * 140;
            land(x, z, L);
            if (L.pasture + L.clear < 0.6) continue;
            co2Sources.push(new THREE.Vector3(x, heightAt(x, z) + 2, z));
        }
    }
    const co2 = makeParticles({ sources: co2Sources, count: isMobile ? 420 : 900, jitter: 6, kind: "smoke", size: 46, rise: 62, speed: 0.035, wind: 6, spread: 3, color: "#8d8370", alpha: 0.24, timeU, prU });
    scene.add(co2);

    setLoader("Ligando o frigorífico…");
    await nextFrame();

    // ---------------- Frigorífico, silos, caminhões, rotas ----------------
    const facility = new THREE.Group();
    const fy = heightAt(FACILITY.x, FACILITY.z);
    facility.position.set(FACILITY.x, fy, FACILITY.z);
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xe5e7e2, roughness: 0.62 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x8e979a, roughness: 0.35, metalness: 0.55 });
    const addBox = (w, h, d, x, y, z, mat) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        m.position.set(x, y, z);
        m.castShadow = true;
        m.receiveShadow = true;
        facility.add(m);
        return m;
    };
    addBox(16, 5, 10, 0, 2.5, 0, wallMat);
    addBox(16.6, 0.6, 10.6, 0, 5.3, 0, roofMat);
    addBox(8, 6.5, 7, -12, 3.25, 2, wallMat);
    addBox(8.4, 0.5, 7.4, -12, 6.7, 2, roofMat);
    addBox(10, 0.3, 8, 10, 0.2, -7, new THREE.MeshStandardMaterial({ color: 0x6b5a45, roughness: 0.95 }));
    for (let k = 0; k < 3; k += 1) {
        const silo = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 9, 20), roofMat);
        silo.position.set(10 + k * 3.6, 4.5, 6);
        silo.castShadow = true;
        facility.add(silo);
    }
    const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.6, 12, 12), wallMat);
    chimney.position.set(-5, 6, -3);
    chimney.castShadow = true;
    facility.add(chimney);
    scene.add(facility);
    const steam = makeParticles({
        sources: [new THREE.Vector3(FACILITY.x - 5, fy + 12.2, FACILITY.z - 3)],
        count: isMobile ? 120 : 240,
        jitter: 0.6,
        kind: "smoke",
        size: 14,
        rise: 22,
        speed: 0.09,
        wind: 9,
        spread: 1.2,
        color: "#f2f0ea",
        alpha: 0.5,
        timeU,
        prU,
    });
    scene.add(steam);

    const truckGeo = mergeNonIndexed([
        prepared(new THREE.BoxGeometry(0.95, 1.05, 3.3).translate(0, 0.85, 0.6), new THREE.Color(0.93, 0.93, 0.92)),
        prepared(new THREE.BoxGeometry(0.95, 0.95, 1.0).translate(0, 0.8, -1.7), new THREE.Color(0.65, 0.12, 0.08)),
    ]);
    const trucks = new THREE.InstancedMesh(truckGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }), 16);
    trucks.castShadow = true;
    trucks.frustumCulled = false;
    scene.add(trucks);
    const truckOffsets = Array.from({ length: 16 }, (_, i) => i / 16 + rng() * 0.02);

    const ARC_VERT = /* glsl */ `
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
    `;
    const ARC_FRAG = /* glsl */ `
        uniform float uTime;
        uniform float uReveal;
        uniform vec3 uColor;
        varying vec2 vUv;
        void main() {
            float x = vUv.x;
            if (x > uReveal) discard;
            float f = fract(x * 10.0 - uTime * 0.8);
            float dash = smoothstep(0.0, 0.15, f) * (1.0 - smoothstep(0.55, 0.7, f));
            float head = smoothstep(uReveal - 0.06, uReveal, x) * step(uReveal, 0.999);
            float a = (0.22 + dash * 0.7 + head * 1.6) * (1.0 - smoothstep(0.78, 1.0, x));
            gl_FragColor = vec4(uColor * a * 2.4, a);
        }
    `;
    const arcRevealU = { value: 0 };
    const arcs = [-170, 30, 210].map((dx, k) => {
        const p0 = new THREE.Vector3(FACILITY.x, fy + 7, FACILITY.z);
        const curve = new THREE.CubicBezierCurve3(
            p0,
            new THREE.Vector3(FACILITY.x + dx * 0.1, fy + 75 + k * 8, FACILITY.z - 70),
            new THREE.Vector3(dx * 0.6, 130 + k * 10, FACILITY.z - 260),
            new THREE.Vector3(dx, 6, FACILITY.z - 470),
        );
        const mesh = new THREE.Mesh(
            new THREE.TubeGeometry(curve, 160, 0.42, 8, false),
            new THREE.ShaderMaterial({
                uniforms: { uTime: timeU, uReveal: arcRevealU, uColor: { value: new THREE.Color(k === 1 ? "#d7ed9f" : "#8cd4e6") } },
                vertexShader: ARC_VERT,
                fragmentShader: ARC_FRAG,
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
            }),
        );
        mesh.frustumCulled = false;
        scene.add(mesh);
        return mesh;
    });

    // ---------------- Faróis de monitoramento (capítulo final) ----------------
    const beamOpacityU = { value: 0 };
    const beamMat = new THREE.ShaderMaterial({
        uniforms: { uOpacity: beamOpacityU, uTime: timeU },
        vertexShader: ARC_VERT,
        fragmentShader: /* glsl */ `
            uniform float uOpacity;
            uniform float uTime;
            varying vec2 vUv;
            void main() {
                float a = pow(1.0 - vUv.y, 2.2) * uOpacity * (0.75 + 0.25 * sin(uTime * 3.0 + vUv.y * 12.0));
                gl_FragColor = vec4(vec3(0.75, 0.95, 0.5) * a * 2.0, a);
            }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
    });
    [
        [fireCenter.x, fireCenter.z],
        [10, 30],
        [2, -28],
        [FACILITY.x, FACILITY.z],
        [riverX(120), 120],
    ].forEach(([x, z]) => {
        const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 90, 16, 1, true).translate(0, 45, 0), beamMat);
        beam.position.set(x, heightAt(x, z), z);
        beam.frustumCulled = false;
        scene.add(beam);
    });

    // ---------------- Nuvens (travessia) ----------------
    const cloudTex = cloudTexture();
    const cloudMats = [
        new THREE.SpriteMaterial({ map: cloudTex, color: 0xffffff, transparent: true, depthWrite: false, opacity: 0.85 }),
        new THREE.SpriteMaterial({ map: cloudTex, color: 0xe9e6e1, transparent: true, depthWrite: false, opacity: 0.75 }),
        new THREE.SpriteMaterial({ map: cloudTex, color: 0xd5d8dc, transparent: true, depthWrite: false, opacity: 0.7 }),
    ];
    const cloudCount = isMobile ? 80 : 150;
    for (let i = 0; i < cloudCount; i += 1) {
        const y = 50 + rng() * 38;
        const s = new THREE.Sprite(cloudMats[y > 76 ? 0 : y > 62 ? 1 : 2]);
        const nearPath = rng() < 0.45;
        s.position.set(nearPath ? -50 + rng() * 90 : (rng() * 2 - 1) * 190, y, nearPath ? 120 + rng() * 150 : 90 + rng() * 200);
        const sz = 40 + rng() * 75;
        s.scale.set(sz, sz * 0.62, 1);
        scene.add(s);
    }

    // ---------------- Pós-processamento ----------------
    const post = await postPromise;
    if (post) {
        try {
            composer = new post.EffectComposer(renderer);
            composer.setPixelRatio(pixelRatio);
            composer.addPass(new post.RenderPass(scene, camera));
            bloom = new post.UnrealBloomPass(new THREE.Vector2(512, 512), 0.5, 0.55, 0.86);
            composer.addPass(bloom);
            composer.addPass(new post.OutputPass());
        } catch (error) {
            console.warn("Composer falhou; renderização direta.", error);
            composer = null;
            bloom = null;
        }
    }
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(stage);

    // ---------------- Curvas da câmera ----------------
    const posCurve = new THREE.CatmullRomCurve3(KEYFRAMES.map((k) => new THREE.Vector3(...k.p)), false, "centripetal");
    const lookCurve = new THREE.CatmullRomCurve3(KEYFRAMES.map((k) => new THREE.Vector3(...k.l)), false, "centripetal");

    // ---------------- Rolagem: ScrollTrigger + Lenis ----------------
    const ST = await stPromise;
    const lenis = await initLenis(ST, reduced);
    const state = { target: 0, p: 0 };

    const readProgressManually = () => {
        const rect = section.getBoundingClientRect();
        const span = rect.height - window.innerHeight;
        state.target = span > 0 ? clamp01(-rect.top / span) : 0;
    };

    if (ST) {
        ST.create({
            trigger: section,
            start: "top top",
            end: "bottom bottom",
            onUpdate: (self) => {
                state.target = self.progress;
            },
            onToggle: (self) => document.body.classList.toggle("in-journey", self.isActive),
        });
        gsap.fromTo(
            stage,
            { opacity: 0 },
            { opacity: 1, ease: "none", scrollTrigger: { trigger: section, start: "top 92%", end: "top 8%", scrub: true } },
        );
        // Revelação das seções seguintes.
        const reveal = document.querySelectorAll(".feature-row, .final-cta-card");
        if (reveal.length && !reduced) {
            gsap.set(reveal, { opacity: 0, y: 24 });
            ST.batch(reveal, {
                start: "top 88%",
                onEnter: (els) => gsap.to(els, { opacity: 1, y: 0, duration: 0.8, ease: "power3.out", stagger: 0.07 }),
            });
        }
        window.addEventListener("load", () => ST.refresh());
    } else {
        window.addEventListener("scroll", readProgressManually, { passive: true });
        readProgressManually();
    }

    const scrollToChapter = (i) => {
        const top = section.getBoundingClientRect().top + window.scrollY;
        const span = section.offsetHeight - window.innerHeight;
        const target = top + span * (i / (N - 1)) + 2;
        if (lenis) lenis.scrollTo(target, { duration: 1.8 });
        else window.scrollTo({ top: target, behavior: reduced ? "auto" : "smooth" });
    };
    ui.onRailClick = scrollToChapter;

    // Durante o mergulho até o globo, a rolagem suave para.
    new MutationObserver(() => {
        if (document.body.classList.contains("diving")) lenis?.stop();
    }).observe(document.body, { attributes: true, attributeFilter: ["class"] });

    // ---------------- Interação: parallax 2.5D ----------------
    const pointer = { x: 0, y: 0, sx: 0, sy: 0 };
    window.addEventListener(
        "pointermove",
        (e) => {
            if (e.pointerType === "touch") return;
            pointer.x = (e.clientX / window.innerWidth - 0.5) * 2;
            pointer.y = (e.clientY / window.innerHeight - 0.5) * 2;
        },
        { passive: true },
    );

    // ---------------- Tweakpane (?debug) ----------------
    const tweak = { override: false, progress: 0, exposure: 1, fogMul: 1, bloomStrength: 0.6, bloomRadius: 0.55, bloomThreshold: 0.86, sunIntensity: 3.1, fireMul: 1 };
    if (debug) {
        try {
            const { Pane } = await import("https://cdn.jsdelivr.net/npm/tweakpane@4.0.5/dist/tweakpane.min.js");
            const pane = new Pane({ title: "Jornada · debug" });
            pane.addBinding(tweak, "override", { label: "travar progresso" });
            pane.addBinding(tweak, "progress", { min: 0, max: 1, step: 0.001 });
            pane.addBinding(tweak, "exposure", { min: 0.4, max: 1.8 });
            pane.addBinding(tweak, "fogMul", { min: 0, max: 3, label: "névoa ×" });
            pane.addBinding(tweak, "sunIntensity", { min: 0, max: 8, label: "sol" });
            pane.addBinding(tweak, "fireMul", { min: 0, max: 3, label: "fogo ×" });
            pane.addBinding(tweak, "bloomStrength", { min: 0, max: 2.5 });
            pane.addBinding(tweak, "bloomRadius", { min: 0, max: 1.5 });
            pane.addBinding(tweak, "bloomThreshold", { min: 0, max: 1.2 });
        } catch (error) {
            console.warn("Tweakpane indisponível.", error);
        }
    }

    // ---------------- Laço de renderização ----------------
    let visible = true;
    new IntersectionObserver((entries) => {
        visible = entries[entries.length - 1]?.isIntersecting ?? true;
    }).observe(stage);

    const camPos = new THREE.Vector3();
    const lookAt = new THREE.Vector3();
    const tmpV = new THREE.Vector3();
    const clock = new THREE.Clock();
    let firstFrame = true;
    let lastChapter = -2;
    let lastRail = -1;

    const tick = () => {
        requestAnimationFrame(tick);
        const dt = Math.min(clock.getDelta(), 0.05);
        if (!visible && !firstFrame) return;
        timeU.value += reduced ? 0 : dt;
        const t = timeU.value;

        // Progresso amortecido (sensação de câmera física).
        state.p += (state.target - state.p) * (1 - Math.exp(-dt * (reduced ? 30 : 4.2)));
        const p = tweak.override ? tweak.progress : state.p;
        const s = p * (N - 1);
        const seg = Math.min(N - 2, Math.floor(s));
        const eased = (seg + easeInOut(clamp01(s - seg))) / (N - 1);

        posCurve.getPoint(eased, camPos);
        lookCurve.getPoint(eased, lookAt);

        pointer.sx += (pointer.x - pointer.sx) * (1 - Math.exp(-dt * 3));
        pointer.sy += (pointer.y - pointer.sy) * (1 - Math.exp(-dt * 3));
        if (!reduced) {
            camPos.x += pointer.sx * 1.8 + Math.sin(t * 0.21) * 0.6;
            camPos.y += -pointer.sy * 1.0 + Math.sin(t * 0.33) * 0.4;
        }
        // Nunca atravessa o chão nem a copa.
        land(camPos.x, camPos.z, L);
        const ground = heightAt(camPos.x, camPos.z) + 3.4 + L.forest * 7;
        if (camPos.y < ground) camPos.y = ground;

        camera.position.copy(camPos);
        camera.lookAt(lookAt);
        sky.position.copy(camPos);

        // Sombra acompanha o foco da câmera.
        tmpV.copy(lookAt);
        tmpV.y = Math.min(lookAt.y, 20);
        sun.target.position.copy(tmpV);
        sun.position.copy(tmpV).addScaledVector(SUN_DIR, 220);
        sun.intensity = tweak.sunIntensity;

        // Parâmetros ligados à rolagem.
        scene.fog.density = sampleParam(PARAMS.fog, s) * tweak.fogMul;
        renderer.toneMappingExposure = sampleParam(PARAMS.exposure, s) * tweak.exposure;
        const fire = sampleParam(PARAMS.fire, s) * tweak.fireMul;
        flames.material.uniforms.uIntensity.value = fire;
        sparks.material.uniforms.uIntensity.value = fire;
        smoke.material.uniforms.uIntensity.value = sampleParam(PARAMS.smoke, s);
        co2.material.uniforms.uIntensity.value = sampleParam(PARAMS.co2, s);
        arcRevealU.value = sampleParam(PARAMS.arcs, s);
        dataU.value = sampleParam(PARAMS.data, s);
        beamOpacityU.value = dataU.value * 0.9;
        fireLights.forEach((light, k) => {
            light.intensity = fire * (55 + Math.sin(t * 11 + k * 2.1) * 12 + Math.sin(t * 23 + k) * 6);
        });
        if (bloom) {
            bloom.strength = debug ? tweak.bloomStrength : sampleParam(PARAMS.bloom, s);
            bloom.radius = tweak.bloomRadius;
            bloom.threshold = tweak.bloomThreshold;
        }

        // Caminhões descendo a estrada até o frigorífico.
        for (let i = 0; i < 16; i += 1) {
            const u = (t * 0.018 + truckOffsets[i]) % 1;
            const z = 62 - u * 146;
            const x = roadX(z) + 0.95;
            tmpP.set(x, heightAt(x, z) + 0.05, z);
            tmpQ.setFromAxisAngle(UP, 0);
            tmpS.setScalar(u > 0.97 ? 0.0001 : 1);
            tmpM.compose(tmpP, tmpQ, tmpS);
            trucks.setMatrixAt(i, tmpM);
        }
        trucks.instanceMatrix.needsUpdate = true;

        // Véu da travessia das nuvens.
        const veil = smooth(46, 60, camPos.y) * (1 - smooth(74, 92, camPos.y));
        ui.veil.style.opacity = (veil * 0.8).toFixed(3);

        if (composer) composer.render();
        else renderer.render(scene, camera);

        // UI ligada ao progresso.
        ui.progress.style.transform = `scaleX(${p.toFixed(4)})`;
        ui.coord.textContent = `${(4.6 + (220 - camPos.z) * 0.006).toFixed(2)}° S · ${(52.4 - camPos.x * 0.006).toFixed(2)}° W · ${Math.max(0, Math.round((camPos.y - ground + 7) * 9))} m`;
        ui.hint.classList.toggle("is-hidden", p > 0.015);
        const nearest = Math.min(CHAPTERS.length - 1, Math.round(s));
        const active = s >= CHAPTERS.length - 1 || Math.abs(s - nearest) < 0.36 ? nearest : -1;
        if (active !== lastChapter) {
            ui.setChapter(active, lastChapter);
            lastChapter = active;
        }
        if (nearest !== lastRail) {
            ui.setRail(nearest);
            lastRail = nearest;
        }

        if (firstFrame) {
            firstFrame = false;
            loader?.classList.add("is-done");
            stage.classList.add("is-ready");
        }
    };
    tick();
}

/* ------------------------------------------------------------------ */
/* Capítulos em HTML, trilho de progresso e modal "ver no app"         */
/* ------------------------------------------------------------------ */

function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

function buildChapterDom() {
    const host = document.querySelector("#jr-chapters");
    const rail = document.querySelector("#jr-rail");
    const count = document.querySelector("#jr-count");
    const legend = document.querySelector("#jr-legend");
    const panels = [];
    const railBtns = [];
    const api = {
        veil: document.querySelector("#jr-veil") || document.createElement("div"),
        progress: document.querySelector("#jr-progress span") || document.createElement("span"),
        coord: document.querySelector("#jr-coord") || document.createElement("span"),
        hint: document.querySelector("#jr-scrollhint") || document.createElement("div"),
        onRailClick: null,
        setChapter: () => {},
        setRail: () => {},
    };

    CHAPTERS.forEach((ch, i) => {
        const el = document.createElement("article");
        el.className = "jr-chapter";
        el.dataset.ch = String(i);
        const num = String(i).padStart(2, "0");
        const stats = ch.stats
            .map((st) => {
                const value = st.count !== undefined
                    ? `<strong data-count="${st.count}" data-suffix="${escapeHtml(st.suffix || "")}">0</strong>`
                    : `<strong>${escapeHtml(st.text)}</strong>`;
                return `<div class="jr-stat jr-reveal">${value}<span>${escapeHtml(st.label)}</span></div>`;
            })
            .join("");
        const href = `/globo/?q=${encodeURIComponent(ch.query)}`;
        el.innerHTML = `
            <div class="jr-ch-kicker jr-reveal"><span class="jr-ch-num">${num}</span><span>${escapeHtml(ch.kicker)}</span></div>
            <h2 class="jr-ch-title">${ch.lines.map((line) => `<span class="jr-line"><span>${line}</span></span>`).join("")}</h2>
            <p class="jr-ch-body jr-reveal">${escapeHtml(ch.body)}</p>
            <div class="jr-ch-stats">${stats}</div>
            <div class="jr-ch-actions jr-reveal">
                <button type="button" class="jr-btn-ghost" data-open-modal="${i}">
                    <span class="jr-btn-dot"></span>Ver como aparece no app
                </button>
                ${ch.final
                    ? `<a class="jr-btn js-dive-link" href="/globo/">Entrar na plataforma ↗</a><a class="jr-btn-link" href="#modulos">Ver módulos ↓</a>`
                    : `<a class="jr-btn js-dive-link" href="${href}">Abrir no globo ↗</a>`}
            </div>
        `;
        host?.appendChild(el);
        panels.push(el);

        if (rail) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "jr-rail-btn";
            btn.innerHTML = `<span class="jr-rail-label">${escapeHtml(ch.rail)}</span><span class="jr-rail-tick"></span>`;
            btn.setAttribute("aria-label", `Ir para ${ch.rail}`);
            btn.addEventListener("click", () => api.onRailClick?.(i));
            rail.appendChild(btn);
            railBtns.push(btn);
        }
    });

    gsap.set(panels, { autoAlpha: 0 });

    const animateCounters = (el) => {
        el.querySelectorAll("[data-count]").forEach((node) => {
            const target = Number(node.dataset.count || 0);
            const suffix = node.dataset.suffix || "";
            const obj = { v: 0 };
            gsap.to(obj, {
                v: target,
                duration: 1.6,
                ease: "power2.out",
                onUpdate: () => {
                    node.textContent = `${Math.round(obj.v).toLocaleString("pt-BR")}${suffix}`;
                },
            });
        });
    };

    api.setChapter = (next, prev) => {
        if (prev >= 0 && panels[prev]) {
            const out = panels[prev];
            gsap.killTweensOf(out);
            gsap.to(out, { autoAlpha: 0, y: -16, duration: 0.4, ease: "power2.in", onComplete: () => gsap.set(out, { y: 0 }) });
        }
        legend?.classList.toggle("is-visible", next === CHAPTERS.length - 1);
        if (next < 0 || !panels[next]) return;
        const el = panels[next];
        gsap.killTweensOf(el);
        gsap.set(el, { autoAlpha: 1, y: 0 });
        const tl = gsap.timeline();
        tl.fromTo(
            el.querySelectorAll(".jr-line > span"),
            { yPercent: 118, rotate: 2.5 },
            { yPercent: 0, rotate: 0, duration: 1.05, ease: "expo.out", stagger: 0.08 },
        ).fromTo(
            el.querySelectorAll(".jr-reveal"),
            { y: 18, autoAlpha: 0 },
            { y: 0, autoAlpha: 1, duration: 0.75, ease: "power3.out", stagger: 0.06 },
            0.12,
        );
        animateCounters(el);
        if (count) count.textContent = String(next).padStart(2, "0");
    };

    api.setRail = (i) => {
        railBtns.forEach((btn, k) => {
            btn.classList.toggle("is-active", k === i);
            btn.classList.toggle("is-past", k < i);
        });
    };

    setupModal();
    return api;
}

function miniMapSvg(app, seed) {
    const r = mulberry32(seed * 97 + 3);
    const [c0, c1] = app.palette.map((hex) => new THREE.Color(hex));
    const cells = [];
    const cols = 11;
    const rows = 8;
    const size = 17;
    for (let row = 0; row < rows; row += 1) {
        for (let col = 0; col < cols; col += 1) {
            const cx = 24 + col * size * 1.5;
            const cy = 22 + row * size * 1.72 + (col % 2 ? size * 0.86 : 0);
            const v = clamp01(0.5 * fbm(col * 0.35 + seed, row * 0.35, 3) * 2 + (r() - 0.5) * 0.25);
            const color = c0.clone().lerp(c1, v);
            const pts = Array.from({ length: 6 }, (_, k) => {
                const a = (Math.PI / 3) * k;
                return `${(cx + Math.cos(a) * size * 0.96).toFixed(1)},${(cy + Math.sin(a) * size * 0.96).toFixed(1)}`;
            }).join(" ");
            const lift = app.mode === "hex" ? `style="--h:${(v * 1).toFixed(2)}"` : "";
            cells.push(`<polygon class="jr-hex" ${lift} points="${pts}" fill="#${color.getHexString()}" />`);
        }
    }
    let extra = "";
    if (app.mode === "points") {
        extra = Array.from({ length: 26 }, () => {
            const x = 30 + r() * 240;
            const y = 30 + r() * 150;
            return `<circle class="jr-fire-dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(2 + r() * 3).toFixed(1)}" />`;
        }).join("");
    }
    if (app.mode === "arcs") {
        extra = [
            "M150 150 C 160 60, 260 30, 300 20",
            "M150 150 C 120 70, 40 40, 0 30",
            "M150 150 C 200 120, 280 110, 310 130",
        ]
            .map((d) => `<path class="jr-arc" d="${d}" />`)
            .join("");
    }
    return `<svg viewBox="0 0 300 200" class="jr-minimap jr-mode-${app.mode}" aria-hidden="true">${cells.join("")}${extra}<circle class="jr-pin" cx="152" cy="104" r="5" /></svg>`;
}

function chartSvg(series) {
    const max = Math.max(...series);
    const min = Math.min(...series);
    const pts = series
        .map((v, i) => {
            const x = 6 + (i / (series.length - 1)) * 288;
            const y = 84 - ((v - min) / Math.max(1, max - min)) * 70;
            return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(" ");
    return `<svg viewBox="0 0 300 90" class="jr-chart" aria-hidden="true"><polyline class="jr-chart-area" points="6,88 ${pts} 294,88" /><polyline class="jr-chart-line" points="${pts}" /></svg>`;
}

function setupModal() {
    const modal = document.querySelector("#jr-modal");
    if (!modal) return;
    const card = modal.querySelector(".jr-modal-card");
    const body = modal.querySelector(".jr-modal-body");
    let lastFocus = null;

    const close = () => {
        gsap.to(card, { y: 24, opacity: 0, duration: 0.3, ease: "power2.in" });
        gsap.to(modal, {
            opacity: 0,
            duration: 0.32,
            onComplete: () => {
                modal.hidden = true;
                lastFocus?.focus?.();
            },
        });
    };

    const open = (i) => {
        const ch = CHAPTERS[i];
        if (!ch || !body) return;
        lastFocus = document.activeElement;
        const app = ch.app;
        const href = ch.final ? "/globo/" : `/globo/?q=${encodeURIComponent(ch.query)}`;
        body.innerHTML = `
            <div class="jr-app-top">
                <span class="jr-app-dots"><i></i><i></i><i></i></span>
                <span class="jr-app-title">ambiance.app · ${escapeHtml(app.title)}</span>
                <span class="jr-app-tag">Pré-visualização ilustrativa</span>
            </div>
            <div class="jr-app-grid">
                <div class="jr-app-map">
                    ${miniMapSvg(app, i + 1)}
                    <div class="jr-app-layer">${app.chips.map((c) => `<span>${escapeHtml(c)}</span>`).join("")}</div>
                </div>
                <div class="jr-app-chat">
                    <div class="jr-msg jr-msg-user">${escapeHtml(ch.query)}</div>
                    <div class="jr-msg jr-msg-bob">
                        <span class="jr-bob-avatar" aria-hidden="true"></span>
                        <div>
                            <strong>Bob</strong>
                            <p class="jr-typed" data-text="${escapeHtml(app.answer)}"></p>
                        </div>
                    </div>
                    <div class="jr-app-chart">
                        ${chartSvg(app.series)}
                        <span>${escapeHtml(app.unit)}</span>
                    </div>
                </div>
            </div>
            <div class="jr-app-foot">
                <p>Na plataforma, esta mesma pergunta usa os dados reais, com mapa, série e fontes.</p>
                <a class="jr-btn js-dive-link" href="${href}">Abrir esta análise no globo ↗</a>
            </div>
        `;
        modal.hidden = false;
        gsap.fromTo(modal, { opacity: 0 }, { opacity: 1, duration: 0.35 });
        gsap.fromTo(card, { y: 36, opacity: 0, rotateX: 8 }, { y: 0, opacity: 1, rotateX: 0, duration: 0.7, ease: "expo.out" });
        gsap.fromTo(body.querySelectorAll(".jr-hex"), { opacity: 0, scale: 0.6, transformOrigin: "50% 50%" }, { opacity: 1, scale: 1, duration: 0.5, stagger: { each: 0.006, from: "center" }, ease: "power2.out", delay: 0.15 });
        const line = body.querySelector(".jr-chart-line");
        if (line && typeof line.getTotalLength === "function") {
            const len = line.getTotalLength();
            gsap.fromTo(line, { strokeDasharray: len, strokeDashoffset: len }, { strokeDashoffset: 0, duration: 1.4, ease: "power2.inOut", delay: 0.5 });
        }
        const typed = body.querySelector(".jr-typed");
        if (typed) {
            const text = typed.dataset.text || "";
            const obj = { n: 0 };
            gsap.to(obj, {
                n: text.length,
                duration: Math.min(2.6, text.length * 0.022),
                ease: "none",
                delay: 0.45,
                onUpdate: () => {
                    typed.textContent = text.slice(0, Math.round(obj.n));
                },
            });
        }
        modal.querySelector(".jr-modal-close")?.focus();
    };

    document.addEventListener("click", (event) => {
        const trigger = event.target instanceof Element ? event.target.closest("[data-open-modal]") : null;
        if (trigger) {
            open(Number(trigger.getAttribute("data-open-modal")));
            return;
        }
        if (event.target === modal || (event.target instanceof Element && event.target.closest(".jr-modal-close"))) close();
    });
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !modal.hidden) close();
    });
    // Inclinação 2.5D do cartão seguindo o cursor.
    modal.addEventListener("pointermove", (event) => {
        if (!card || event.pointerType === "touch") return;
        const rect = card.getBoundingClientRect();
        const x = (event.clientX - rect.left) / rect.width - 0.5;
        const y = (event.clientY - rect.top) / rect.height - 0.5;
        gsap.to(card, { rotateY: x * 5, rotateX: -y * 4, duration: 0.6, ease: "power2.out" });
    });
}
