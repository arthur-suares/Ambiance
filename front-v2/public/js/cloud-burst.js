// GERADO de front-v2/src/components/cloudBurst.ts com npm run sync:landing-clouds (nao edite aqui).
const CLOUD_IMAGES = [
  "/img/cloud-1.webp",
  "/img/cloud-2.webp",
  "/img/cloud-3.webp",
  "/img/cloud-4.webp",
  "/img/cloud-5.webp",
  "/img/cloud-6.webp",
  "/img/cloud-bank.webp",
  "/img/cloud-wisps.webp"
];
const poolOf = (image) => image.src.includes("wisps") ? "wisps" : image.src.includes("bank") ? "bank" : "cumulus";
const HAZE = "rgba(214, 225, 238, 0.42)";
const FOG_CENTER = "rgb(246, 249, 252)";
const FOG_EDGE = "rgb(206, 218, 232)";
const LAYERS = [
  { count: 8, size: [0.7, 0.95], speed: 1 },
  { count: 7, size: [0.85, 1.15], speed: 1.25 },
  { count: 5, size: [1.05, 1.4], speed: 1.6 }
];
const SMOKE_PER_SIDE = 8;
const WISPS_PER_SIDE = 2;
const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeInOutSine = (t) => (1 - Math.cos(Math.PI * t)) / 2;
function makeRandom(seedValue) {
  let seed = seedValue;
  return () => {
    seed = seed * 16807 % 2147483647;
    return (seed - 1) / 2147483646;
  };
}
const SMOKE_SIZE = 256;
const SMOKE_VARIANTS = 3;
function hash2(x, y, seed) {
  let h = x * 374761393 + y * 668265263 + seed * 2147483647 | 0;
  h = Math.imul(h ^ h >>> 13, 1274126177);
  return ((h ^ h >>> 16) >>> 0) / 4294967295;
}
function valueNoise(x, y, seed) {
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
function fbm(x, y, seed, octaves = 5) {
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
function paintSmoke(seed) {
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
      const nx = px / size * 2 - 1;
      const ny = py / size * 2 - 1;
      const falloff = 1 - smooth(0.35, 1, Math.hypot(nx, ny));
      if (falloff <= 0) continue;
      const x = nx * 1.7 + 5;
      const y = ny * 1.7 + 9;
      const qx = fbm(x, y, seed, 4);
      const qy = fbm(x + 5.2, y + 1.3, seed, 4);
      const density = fbm(x + 3.2 * qx, y + 3.2 * qy, seed + 7);
      const alpha = smooth(0.32, 0.78, density) * falloff;
      if (alpha <= 0) continue;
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
let smokeSprites = null;
function ensureSmoke() {
  smokeSprites ?? (smokeSprites = Array.from({ length: SMOKE_VARIANTS }, (_, index) => paintSmoke(71 + index * 131)));
  return smokeSprites;
}
const MAX_DELAY = 0.3;
const HALF_WIDTH_X = 0.7;
function buildScene(counts) {
  const random = makeRandom(20261207);
  const puffs = [];
  for (const side of [-1, 1]) {
    LAYERS.forEach((layer, layerIndex) => {
      const rows = Math.ceil(layer.count / 2.5);
      for (let index = 0; index < layer.count; index++) {
        const row = index % rows;
        const column = Math.floor(index / rows);
        const columns = Math.ceil(layer.count / rows);
        const x = side * (-0.22 + (column + 0.2 + random() * 0.6) / columns * 1.4);
        const y = -1.25 + (row + 0.15 + random() * 0.7) / rows * 2.5;
        const size = layer.size[0] + random() * (layer.size[1] - layer.size[0]);
        const awayScale = 1.1 + 0.15 * layer.speed;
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
          opacity: 1
        });
      }
    });
    for (let index = 0; index < SMOKE_PER_SIDE; index++) {
      const x = side * (-0.25 + Math.pow(random(), 1.6) * 1.2);
      const y = -1.1 + (index + random()) / SMOKE_PER_SIDE * 2.2;
      puffs.push({
        pool: "smoke",
        sprite: index % SMOKE_VARIANTS,
        layer: index % 2 === 0 ? 1 : 3,
        side,
        homeX: x,
        homeY: y,
        awayX: side * (1 + 1.4 * HALF_WIDTH_X * 1.7),
        awayY: y * 1.4,
        size: 1 + random() * 0.7,
        awayScale: 1.4,
        delay: random() * MAX_DELAY,
        flip: false,
        tilt: 0,
        phase: random() * Math.PI * 2,
        spin: (random() < 0.5 ? -1 : 1) * (0.1 + random() * 0.25),
        opacity: 0.4 + random() * 0.3
      });
    }
    for (let index = 0; index < (counts.wisps > 0 ? WISPS_PER_SIDE : 0); index++) {
      const x = side * (0.05 + random() * 0.7);
      const y = -0.8 + (index + random()) / WISPS_PER_SIDE * 1.6;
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
        opacity: 0.3 + random() * 0.2
      });
    }
  }
  return puffs.sort((a, b) => a.layer - b.layer || a.phase - b.phase);
}
function loadImage(url) {
  return new Promise((resolve) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}
async function loadCloudImages(urls = CLOUD_IMAGES) {
  const images = await Promise.all(urls.map(loadImage));
  ensureSmoke();
  return images.filter((image) => image !== null);
}
let clockOrigin = 0;
const clock = (now) => {
  clockOrigin || (clockOrigin = now);
  return (now - clockOrigin) / 1e3;
};
function resample(image, maxWidth, blur = 1, pad = 0) {
  const width = Math.max(1, Math.min(maxWidth, image.width));
  const height = Math.max(1, Math.round(image.height * width / image.width));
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
function hazed(image) {
  const canvas = resample(image, 520, 0.55, FAR_PAD);
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = HAZE;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  return canvas;
}
function createCloudBurst(canvas, images) {
  const smokeSprites2 = ensureSmoke();
  const pools = { cumulus: [], bank: [], wisps: [], smoke: [] };
  for (const image of images) {
    pools[poolOf(image)].push({ sharp: image, far: hazed(image), soft: resample(image, 360, 0.2, SOFT_PAD) });
  }
  pools.smoke = smokeSprites2.map((sprite) => ({ sharp: sprite, far: sprite, soft: sprite }));
  const puffs = buildScene({
    cumulus: pools.cumulus.length,
    bank: pools.bank.length,
    wisps: pools.wisps.length,
    smoke: smokeSprites2.length
  });
  const ctx = canvas.getContext("2d");
  let raf = 0;
  let width = 0;
  let height = 0;
  const resize = () => {
    const ratio = Math.min(window.devicePixelRatio || 1, 1.25);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx?.setTransform(ratio, 0, 0, ratio, 0, 0);
  };
  resize();
  const drawFog = (alpha) => {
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
  const place = (puff, out, time) => {
    const sway = 1 - out;
    return {
      x: puff.homeX + (puff.awayX - puff.homeX) * out + Math.sin(time * 0.33 + puff.phase) * 0.018 * sway,
      y: puff.homeY + (puff.awayY - puff.homeY) * out + Math.cos(time * 0.27 + puff.phase) * 0.014 * sway,
      scale: 1 + (puff.awayScale - 1) * out
    };
  };
  const drawPuff = (puff, x, y, scale, alpha, time, blur, stretch) => {
    if (!ctx || alpha <= 0.01) return;
    const sprite = pools[puff.pool][puff.sprite];
    if (!sprite) return;
    const unit = Math.max(width / 2, height);
    const px = width / 2 + x * width / 2;
    const py = height / 2 + y * height / 2;
    const w = puff.size * unit * scale;
    const h = w * sprite.sharp.height / sprite.sharp.width;
    const reach = Math.max(w, h) / 2 * (1 + stretch);
    if (px + reach < 0 || px - reach > width || py + reach < 0 || py - reach > height) return;
    ctx.save();
    ctx.translate(px, py);
    if (stretch > 0) ctx.scale(1 + stretch, 1 - stretch * 0.12);
    ctx.rotate(puff.pool === "smoke" ? puff.phase + time * puff.spin : puff.tilt);
    if (puff.flip) ctx.scale(-1, 1);
    const drawPadded = (source, pad) => {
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
  const frame = (out, outPrev, fog, time) => {
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    drawFog(fog);
    for (const puff of puffs) {
      const now = out(puff);
      if (now >= 1) continue;
      const prev = outPrev(puff);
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
    const tick = (now) => {
      frame(() => 0, () => 0, 1, clock(now));
      raf = requestAnimationFrame(tick);
    };
    tick(performance.now());
  };
  const play = (mode, durationMs = mode === "close" ? 1100 : 1400) => new Promise((resolve) => {
    cancelAnimationFrame(raf);
    resize();
    const start = performance.now();
    const timeAt = (now) => mode === "close" ? (now - start - durationMs) / 1e3 : clock(now);
    const progress = (puff, t) => clamp01((t - puff.delay) / (1 - MAX_DELAY));
    const outAt = (t) => (puff) => {
      if (mode === "close") {
        const local = clamp01((t - (MAX_DELAY - puff.delay)) / (1 - MAX_DELAY));
        return 1 - easeOutCubic(local);
      }
      return easeInOutSine(progress(puff, t));
    };
    let tPrev = 0;
    const tick = (now) => {
      const t = Math.min(1, (now - start) / durationMs);
      const fog = mode === "close" ? Math.max(0.4 * smooth(0, 0.45, t), smooth(0.45, 0.85, t)) : Math.max(1 - smooth(0, 0.25, t), 0.18 * (1 - smooth(0.25, 0.65, t)));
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
    }
  };
}
export {
  CLOUD_IMAGES,
  createCloudBurst,
  loadCloudImages
};
