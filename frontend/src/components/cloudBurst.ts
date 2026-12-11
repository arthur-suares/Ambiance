/**
 * Nuvens da transição da landing para o mapa, no estilo da troca de cena do Clash of Clans.
 *
 * Dois bancos de nuvens, um de cada lado, em três camadas de profundidade (paralaxe):
 *  - "close" (fim do mergulho, na landing): os bancos entram pelas laterais aparecendo aos poucos
 *    (fade in) e se encontram no meio; um céu claro fecha o que sobrar;
 *  - "open" (chegada no /globo/): a emenda do meio se abre e os bancos saem pelos lados,
 *    crescendo e se desfazendo, revelando o mapa.
 * Coberta, a tela "respira": as nuvens balançam e o ruído delas anda devagar. O estado coberto é o
 * mesmo nas duas pontas (mesmas sementes), então a troca de página não aparece.
 *
 * As nuvens são fotos recortadas (public/img/cloud-*.webp) com fumaça gerada entre elas.
 *
 * A landing usa public/js/cloud-burst.js, gerado deste arquivo com `npm run sync:landing-clouds`.
 */

export type CloudBurstMode = "close" | "open";

export interface CloudBurst {
  /** Toca a animação; resolve quando ela termina. */
  play(mode: CloudBurstMode, durationMs?: number): Promise<void>;
  /** Desenha a tela coberta, balançando de leve (chegada antes de abrir). */
  drawCovered(): void;
  dispose(): void;
}

// Fotos recortadas: cumulus avulsos, um banco de nuvens (só no fundo: é mais escuro) e fiapos.
export const CLOUD_IMAGES = [
  "/img/cloud-1.webp",
  "/img/cloud-2.webp",
  "/img/cloud-3.webp",
  "/img/cloud-4.webp",
  "/img/cloud-5.webp",
  "/img/cloud-6.webp",
  "/img/cloud-bank.webp",
  "/img/cloud-wisps.webp",
];
type Pool = "cumulus" | "bank" | "wisps" | "smoke";
const poolOf = (image: HTMLImageElement): Pool =>
  image.src.includes("wisps") ? "wisps" : image.src.includes("bank") ? "bank" : "cumulus";
// Névoa de distância: as nuvens do fundo puxam para esta cor (mais claras e frias).
const HAZE = "rgba(214, 225, 238, 0.42)";
// Céu atrás das nuvens (fecha os vãos): centro claro, bordas levemente frias.
const FOG_CENTER = "rgb(246, 249, 252)";
const FOG_EDGE = "rgb(206, 218, 232)";
// Camadas de nuvens por lado: quantidade, tamanho (largura em unidades da tela) e velocidade.
const LAYERS = [
  { count: 8, size: [0.7, 0.95], speed: 1 },
  { count: 7, size: [0.85, 1.15], speed: 1.25 },
  { count: 5, size: [1.05, 1.4], speed: 1.6 },
] as const;
const SMOKE_PER_SIDE = 8;
const WISPS_PER_SIDE = 2;

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOutSine = (t: number) => (1 - Math.cos(Math.PI * t)) / 2;

function makeRandom(seedValue: number) {
  let seed = seedValue;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

/* ---------------------------------------------------------------------------------------------
 * Fumaça: textura gerada com ruído fractal distorcido por ele mesmo (domain warping), o que dá os
 * redemoinhos e fiapos de vapor. Puffs grandes e ralos dela enchem os vãos entre as fotos.
 * ------------------------------------------------------------------------------------------- */

const SMOKE_SIZE = 256;
const SMOKE_VARIANTS = 3;

function hash2(x: number, y: number, seed: number) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function valueNoise(x: number, y: number, seed: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x: number, y: number, seed: number, octaves = 5) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let octave = 0; octave < octaves; octave++) {
    sum += amp * valueNoise(x * freq, y * freq, seed + octave * 17);
    amp *= 0.5;
    freq *= 2.02;
  }
  return sum;
}

function paintSmoke(seed: number): HTMLCanvasElement {
  const size = SMOKE_SIZE;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const image = ctx.createImageData(size, size);
  const data = image.data;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const nx = (px / size) * 2 - 1;
      const ny = (py / size) * 2 - 1;
      const falloff = 1 - smooth(0.35, 1, Math.hypot(nx, ny));
      if (falloff <= 0) continue;
      // Domain warping: o ruído desloca as coordenadas de outro ruído (redemoinhos de fumaça).
      const x = nx * 1.7 + 5;
      const y = ny * 1.7 + 9;
      const qx = fbm(x, y, seed, 4);
      const qy = fbm(x + 5.2, y + 1.3, seed, 4);
      const density = fbm(x + 3.2 * qx, y + 3.2 * qy, seed + 7);
      const alpha = smooth(0.32, 0.78, density) * falloff;
      if (alpha <= 0) continue;
      // Mais denso = mais claro (luz espalhada); ralo = levemente frio.
      const light = 0.86 + 0.14 * smooth(0.4, 0.8, density);
      const index = (py * size + px) * 4;
      data[index] = 255 * light * 0.97;
      data[index + 1] = 255 * light * 0.985;
      data[index + 2] = 255 * Math.min(1, light + 0.02);
      data[index + 3] = 255 * alpha;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

let smokeSprites: HTMLCanvasElement[] | null = null;
function ensureSmoke(): HTMLCanvasElement[] {
  smokeSprites ??= Array.from({ length: SMOKE_VARIANTS }, (_, index) => paintSmoke(71 + index * 131));
  return smokeSprites;
}

/**
 * Um elemento da cena (foto ou fumaça). Posições em frações da tela (x e y de -1 a 1, centro 0);
 * tamanho em "unidades" (a maior entre meia largura e a altura da tela).
 */
type Puff = {
  pool: Pool;
  sprite: number; // índice dentro do grupo (pool)
  layer: number; // ordem de desenho (0 = fundo)
  side: -1 | 1;
  homeX: number; // posição com a tela coberta
  homeY: number;
  awayX: number; // posição fora da tela
  awayY: number;
  size: number;
  awayScale: number; // cresce ao sair (a câmera atravessa a nuvem)
  delay: number; // atraso na própria animação (0 a MAX_DELAY)
  flip: boolean;
  tilt: number;
  phase: number;
  spin: number; // fumaça: giro próprio (rad/s)
  opacity: number;
};

const MAX_DELAY = 0.3;
// Meia largura de uma nuvem de tamanho 1, em frações da tela (tela ~16:10, folga para 16:9).
const HALF_WIDTH_X = 0.7;

function buildScene(counts: Record<Pool, number>): Puff[] {
  const random = makeRandom(20261207);
  const puffs: Puff[] = [];
  for (const side of [-1, 1] as const) {
    LAYERS.forEach((layer, layerIndex) => {
      // Grade irregular cobrindo a metade da tela, cruzando a emenda do meio.
      const rows = Math.ceil(layer.count / 2.5);
      for (let index = 0; index < layer.count; index++) {
        const row = index % rows;
        const column = Math.floor(index / rows);
        const columns = Math.ceil(layer.count / rows);
        const x = side * (-0.22 + ((column + 0.2 + random() * 0.6) / columns) * 1.4);
        const y = -1.25 + ((row + 0.15 + random() * 0.7) / rows) * 2.5;
        const size = layer.size[0] + random() * (layer.size[1] - layer.size[0]);
        const awayScale = 1.1 + 0.15 * layer.speed;
        // Sorteio (não em sequência) entre as fotos; o banco só no fundo.
        const useBank = layerIndex === 0 && counts.bank > 0 && random() < 0.35;
        const pick = random();
        puffs.push({
          pool: useBank ? "bank" : "cumulus",
          sprite: useBank ? 0 : Math.floor(pick * Math.max(1, counts.cumulus)),
          layer: layerIndex * 2,
          side,
          homeX: x,
          homeY: y,
          // Sai só até passar da borda: fica à vista durante toda a abertura.
          awayX: side * (1 + size * awayScale * HALF_WIDTH_X + 0.04),
          awayY: y * 1.35 + (random() - 0.5) * 0.3,
          size,
          awayScale,
          delay: random() * MAX_DELAY * 0.7 + (layerIndex === 0 ? MAX_DELAY * 0.3 : 0),
          flip: random() < 0.5,
          tilt: (random() - 0.5) * 0.25,
          phase: random() * Math.PI * 2,
          spin: 0,
          opacity: 1,
        });
      }
    });
    // Fumaça entre as camadas, mais concentrada perto da emenda (onde as nuvens se encontram).
    for (let index = 0; index < SMOKE_PER_SIDE; index++) {
      const x = side * (-0.25 + Math.pow(random(), 1.6) * 1.2);
      const y = -1.1 + ((index + random()) / SMOKE_PER_SIDE) * 2.2;
      puffs.push({
        pool: "smoke",
        sprite: index % SMOKE_VARIANTS,
        layer: index % 2 === 0 ? 1 : 3,
        side,
        homeX: x,
        homeY: y,
        awayX: side * (1 + 1.4 * HALF_WIDTH_X * 1.7),
        awayY: y * 1.4,
        size: 1.0 + random() * 0.7,
        awayScale: 1.4,
        delay: random() * MAX_DELAY,
        flip: false,
        tilt: 0,
        phase: random() * Math.PI * 2,
        spin: (random() < 0.5 ? -1 : 1) * (0.1 + random() * 0.25),
        opacity: 0.4 + random() * 0.3,
      });
    }
    // Fiapos na frente de tudo: ralos, grandes e os mais rápidos (dão a sensação de velocidade).
    for (let index = 0; index < (counts.wisps > 0 ? WISPS_PER_SIDE : 0); index++) {
      const x = side * (0.05 + random() * 0.7);
      const y = -0.8 + ((index + random()) / WISPS_PER_SIDE) * 1.6;
      const size = 1.1 + random() * 0.5;
      puffs.push({
        pool: "wisps",
        sprite: 0,
        layer: 5,
        side,
        homeX: x,
        homeY: y,
        awayX: side * (1.2 + size * 1.6 * HALF_WIDTH_X),
        awayY: y * 1.2,
        size,
        awayScale: 1.6,
        delay: random() * MAX_DELAY * 0.5,
        flip: side < 0,
        tilt: (random() - 0.5) * 0.2,
        phase: random() * Math.PI * 2,
        spin: 0,
        opacity: 0.3 + random() * 0.2,
      });
    }
  }
  // Fundo primeiro; dentro da camada, alternando os lados (a emenda fica entrelaçada).
  return puffs.sort((a, b) => a.layer - b.layer || a.phase - b.phase);
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

/**
 * Baixa as fotos das nuvens (o navegador guarda em cache; a landing pré-carrega) e já pinta a
 * textura da fumaça, para nada disso pesar na hora da animação.
 */
export async function loadCloudImages(urls: string[] = CLOUD_IMAGES): Promise<HTMLImageElement[]> {
  const images = await Promise.all(urls.map(loadImage));
  ensureSmoke();
  return images.filter((image): image is HTMLImageElement => image !== null);
}

// Relógio do balanço: compartilhado, para a tela coberta e a abertura seguirem sem salto.
let clockOrigin = 0;
const clock = (now: number) => {
  clockOrigin ||= now;
  return (now - clockOrigin) / 1000;
};

/**
 * Cópia reduzida de uma imagem, com margem `pad` (fração da largura/altura) em volta; `blur` < 1
 * reduz mais e amplia de volta (desfoque barato). A margem deixa o borrão espalhar sem ser cortado
 * em linha reta pela borda da tela interna.
 */
function resample(image: CanvasImageSource & { width: number; height: number }, maxWidth: number, blur = 1, pad = 0) {
  const width = Math.max(1, Math.min(maxWidth, image.width));
  const height = Math.max(1, Math.round((image.height * width) / image.width));
  const padX = Math.round(width * pad);
  const padY = Math.round(height * pad);
  const canvas = document.createElement("canvas");
  canvas.width = width + padX * 2;
  canvas.height = height + padY * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.imageSmoothingQuality = "high";
  if (blur < 1) {
    const small = document.createElement("canvas");
    small.width = Math.max(1, Math.round(canvas.width * blur));
    small.height = Math.max(1, Math.round(canvas.height * blur));
    const sctx = small.getContext("2d");
    if (sctx) {
      sctx.imageSmoothingQuality = "high";
      sctx.drawImage(image, padX * blur, padY * blur, width * blur, height * blur);
    }
    ctx.drawImage(small, 0, 0, canvas.width, canvas.height);
  } else {
    ctx.drawImage(image, padX, padY, width, height);
  }
  return canvas;
}

const FAR_PAD = 0.04;
const SOFT_PAD = 0.12;

/** Versão "distante": levemente desfocada e puxada para a cor da névoa (perspectiva aérea). */
function hazed(image: HTMLImageElement) {
  const canvas = resample(image, 520, 0.55, FAR_PAD);
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = HAZE;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  return canvas;
}

type Sprite = { sharp: CanvasImageSource & { width: number; height: number }; far: HTMLCanvasElement; soft: HTMLCanvasElement };

export function createCloudBurst(canvas: HTMLCanvasElement, images: HTMLImageElement[]): CloudBurst {
  const smokeSprites = ensureSmoke();
  // Cada foto em três versões: nítida (perto), distante (fundo) e desfocada (entrando/saindo).
  const pools: Record<Pool, Sprite[]> = { cumulus: [], bank: [], wisps: [], smoke: [] };
  for (const image of images) {
    pools[poolOf(image)].push({ sharp: image, far: hazed(image), soft: resample(image, 360, 0.2, SOFT_PAD) });
  }
  pools.smoke = smokeSprites.map((sprite) => ({ sharp: sprite, far: sprite, soft: sprite }));
  const puffs = buildScene({
    cumulus: pools.cumulus.length,
    bank: pools.bank.length,
    wisps: pools.wisps.length,
    smoke: smokeSprites.length,
  });
  const ctx = canvas.getContext("2d");
  let raf = 0;
  let width = 0;
  let height = 0;

  const resize = () => {
    // Nuvem é macia: resolução um pouco abaixo da tela não aparece e alivia o desenho.
    const ratio = Math.min(window.devicePixelRatio || 1, 1.25);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx?.setTransform(ratio, 0, 0, ratio, 0, 0);
  };
  resize();

  const drawFog = (alpha: number) => {
    if (!ctx || alpha <= 0) return;
    const cx = width / 2;
    const cy = height / 2;
    const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.hypot(cx, cy));
    gradient.addColorStop(0, FOG_CENTER);
    gradient.addColorStop(1, FOG_EDGE);
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = 1;
  };

  /** Onde está um elemento com a saída em `out` (0 = coberto, 1 = fora da tela). */
  const place = (puff: Puff, out: number, time: number) => {
    // Balanço lento, que some conforme a nuvem sai.
    const sway = 1 - out;
    return {
      x: puff.homeX + (puff.awayX - puff.homeX) * out + Math.sin(time * 0.33 + puff.phase) * 0.018 * sway,
      y: puff.homeY + (puff.awayY - puff.homeY) * out + Math.cos(time * 0.27 + puff.phase) * 0.014 * sway,
      scale: 1 + (puff.awayScale - 1) * out,
    };
  };

  /**
   * Desenha um elemento. `blur` (0 a 1) mistura a versão desfocada (nuvem entrando/saindo, fora de
   * foco); `stretch` estica na direção do movimento (borrão de velocidade, sem cópias-fantasma).
   */
  const drawPuff = (
    puff: Puff,
    x: number,
    y: number,
    scale: number,
    alpha: number,
    time: number,
    blur: number,
    stretch: number,
  ) => {
    if (!ctx || alpha <= 0.01) return;
    const sprite = pools[puff.pool][puff.sprite];
    if (!sprite) return;
    const unit = Math.max(width / 2, height);
    const px = width / 2 + (x * width) / 2;
    const py = height / 2 + (y * height) / 2;
    const w = puff.size * unit * scale;
    const h = (w * sprite.sharp.height) / sprite.sharp.width;
    const reach = (Math.max(w, h) / 2) * (1 + stretch);
    if (px + reach < 0 || px - reach > width || py + reach < 0 || py - reach > height) return;
    ctx.save();
    ctx.translate(px, py);
    // Esticar no eixo horizontal da tela (o sentido em que os bancos andam), antes de girar.
    if (stretch > 0) ctx.scale(1 + stretch, 1 - stretch * 0.12);
    ctx.rotate(puff.pool === "smoke" ? puff.phase + time * puff.spin : puff.tilt);
    if (puff.flip) ctx.scale(-1, 1);
    // As versões com margem são desenhadas maiores na mesma proporção (a nuvem fica no lugar).
    const drawPadded = (source: CanvasImageSource, pad: number) => {
      const dw = w * (1 + pad * 2);
      const dh = h * (1 + pad * 2);
      ctx.drawImage(source, -dw / 2, -dh / 2, dw, dh);
    };
    const far = puff.layer === 0 && sprite.far !== sprite.sharp;
    if (blur < 0.98) {
      ctx.globalAlpha = Math.min(1, alpha * (1 - blur));
      if (far) drawPadded(sprite.far, FAR_PAD);
      else ctx.drawImage(sprite.sharp, -w / 2, -h / 2, w, h);
    }
    if (blur > 0.02) {
      ctx.globalAlpha = Math.min(1, alpha * blur);
      if (sprite.soft !== sprite.sharp) drawPadded(sprite.soft, SOFT_PAD);
      else ctx.drawImage(sprite.soft, -w / 2, -h / 2, w, h);
    }
    ctx.restore();
  };

  /**
   * Desenha a cena. `out(puff)` dá a saída de cada elemento agora e `outPrev(puff)` no quadro
   * anterior: a diferença é a velocidade, que estica a nuvem (borrão de movimento).
   */
  const frame = (
    out: (puff: Puff) => number,
    outPrev: (puff: Puff) => number,
    fog: number,
    time: number,
  ) => {
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    drawFog(fog);
    for (const puff of puffs) {
      const now = out(puff);
      if (now >= 1) continue;
      const prev = outPrev(puff);
      // Fade: longe (entrando ou saindo pela lateral) a nuvem fica transparente e desfocada,
      // como se se desfizesse.
      const base = puff.opacity * (1 - smooth(0.35, 0.95, now));
      const blur = puff.pool === "smoke" ? 0 : smooth(0.25, 0.9, now) * 0.75;
      const speed = Math.abs(now - prev);
      const stretch = puff.pool === "smoke" ? 0 : Math.min(puff.pool === "wisps" ? 1.2 : 0.45, speed * (puff.pool === "wisps" ? 30 : 12));
      const p = place(puff, now, time);
      drawPuff(puff, p.x, p.y, p.scale, base, time, blur, stretch);
    }
  };

  const drawCovered = () => {
    cancelAnimationFrame(raf);
    resize();
    const tick = (now: number) => {
      frame(() => 0, () => 0, 1, clock(now));
      raf = requestAnimationFrame(tick);
    };
    tick(performance.now());
  };

  const play = (mode: CloudBurstMode, durationMs = mode === "close" ? 1100 : 1400) =>
    new Promise<void>((resolve) => {
      cancelAnimationFrame(raf);
      resize();
      const start = performance.now();
      // Na landing o balanço termina em 0, onde a chegada começa.
      const timeAt = (now: number) => (mode === "close" ? (now - start - durationMs) / 1000 : clock(now));
      const progress = (puff: Puff, t: number) => clamp01((t - puff.delay) / (1 - MAX_DELAY));
      const outAt = (t: number) => (puff: Puff) => {
        if (mode === "close") {
          // Entram rápido e assentam; as de trás chegam antes (atraso invertido).
          const local = clamp01((t - (MAX_DELAY - puff.delay)) / (1 - MAX_DELAY));
          return 1 - easeOutCubic(local);
        }
        // Começa macio (a emenda se abre) e sai em velocidade quase constante.
        return easeInOutSine(progress(puff, t));
      };
      let tPrev = 0;
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / durationMs);
        // Névoa: ao fechar, um véu leve chega junto com as nuvens e fecha de vez quando elas se
        // encontram; ao abrir, some rápido mas deixa um resto que se dissipa com as nuvens saindo.
        const fog =
          mode === "close"
            ? Math.max(0.4 * smooth(0, 0.45, t), smooth(0.45, 0.85, t))
            : Math.max(1 - smooth(0, 0.25, t), 0.18 * (1 - smooth(0.25, 0.65, t)));
        frame(outAt(t), outAt(tPrev), fog, timeAt(now));
        tPrev = t;
        if (t < 1) {
          raf = requestAnimationFrame(tick);
        } else {
          if (mode === "open" && ctx) ctx.clearRect(0, 0, width, height);
          resolve();
        }
      };
      raf = requestAnimationFrame(tick);
    });

  return {
    play,
    drawCovered,
    dispose() {
      cancelAnimationFrame(raf);
    },
  };
}

