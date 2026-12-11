// Efeito "gênio" ao minimizar e restaurar janelas flutuantes, como no macOS.
//
// Tira uma foto da janela (modern-screenshot) e a desenha num <canvas> por cima da tela, linha a
// linha: cada linha da foto ganha a largura do funil na altura em que está, então o conteúdo se
// espreme de verdade a caminho da bandeja. A janela real some (ou só aparece) por baixo.
// Se a foto falhar ou demorar, a própria janela encolhe e voa até a bandeja (efeito "Escala").
// No fim do minimizar a foto fica guardada para a volta, que faz o mesmo caminho ao contrário.

import { domToCanvas } from "modern-screenshot";

export interface ScreenRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const DURATION_MS = 620;
const SHRINK_MS = 380;
const SNAPSHOT_TIMEOUT_MS = 900;
const SNAPSHOT_FRESH_MS = 2500; // foto tirada ao passar o mouse no botão ainda vale por esse tempo.
const ROW_PX = 1; // altura (px de tela) de cada fatia desenhada.
const TRAY_GAP = 12; // igual ao gap da .minimized-tray.
const TRAY_BOTTOM = 96; // igual ao bottom da .minimized-tray.

export const prefersReducedMotion = (): boolean =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

const toRect = (r: DOMRect): ScreenRect => ({ left: r.left, top: r.top, width: r.width, height: r.height });

// ---------------------------------------------------------------------------------------------
// Foto da janela

const snapshots = new Map<string, { at: number; promise: Promise<HTMLCanvasElement | null> }>();

// A foto custa ~1 ms por elemento, e uma conversa longa tem milhares deles fora da área visível
// (rolados para cima). Esses entram na foto como caixas vazias do mesmo tamanho, sem o conteúdo:
// a rolagem continua no lugar certo e a foto fica do tamanho do que aparece na tela.
const visibleOnly = (el: HTMLElement) => {
  const view = el.getBoundingClientRect();
  const offscreen = new WeakMap<Element, boolean>();
  const isOffscreen = (node: Element) => {
    let off = offscreen.get(node);
    if (off === undefined) {
      const r = node.getBoundingClientRect();
      off = r.bottom < view.top || r.top > view.bottom || r.right < view.left || r.left > view.right;
      offscreen.set(node, off);
    }
    return off;
  };
  return (node: Node) => {
    const parent = node.parentElement;
    if (!parent || parent === el || !el.contains(parent)) return true;
    return !isOffscreen(parent);
  };
};

const capture = (el: HTMLElement): Promise<HTMLCanvasElement | null> => {
  const shot = domToCanvas(el, {
    filter: visibleOnly(el),
    scale: Math.min(window.devicePixelRatio || 1, 2),
    timeout: SNAPSHOT_TIMEOUT_MS,
    drawImageInterval: 0,
    workerNumber: 0,
    features: { restoreScrollPosition: true },
    // A foto é da janela parada no lugar: sem a posição absoluta, a sombra e o arraste.
    style: { left: "0px", top: "0px", margin: "0px", transform: "none", boxShadow: "none" },
  }).catch(() => null);
  const timeout = new Promise<null>((resolve) => window.setTimeout(() => resolve(null), SNAPSHOT_TIMEOUT_MS));
  return Promise.race([shot, timeout]);
};

/** Começa a foto antes do clique (ao passar o mouse no botão de minimizar). */
export const prewarmSnapshot = (id: string, el: HTMLElement) => {
  const cached = snapshots.get(id);
  if (cached && Date.now() - cached.at < SNAPSHOT_FRESH_MS) return;
  snapshots.set(id, { at: Date.now(), promise: capture(el) });
};

const takeSnapshot = (id: string, el: HTMLElement): Promise<HTMLCanvasElement | null> => {
  const cached = snapshots.get(id);
  snapshots.delete(id);
  if (cached && Date.now() - cached.at < SNAPSHOT_FRESH_MS) return cached.promise;
  return capture(el);
};

// A foto do minimizar fica guardada para a volta: ao restaurar não dá para fotografar a janela
// antes de ela aparecer.
const restoreSnapshots = new Map<string, HTMLCanvasElement>();
const restoreOrigins = new Map<string, { at: number; rect: ScreenRect }>();
const RESTORE_ORIGIN_MS = 1500; // a janela tem que montar logo depois do clique na bandeja.

/** A bandeja guarda de onde a janela sai ao ser restaurada (o item some antes de ela montar). */
export const markRestoreOrigin = (id: string, rect: ScreenRect) => {
  restoreOrigins.set(id, { at: Date.now(), rect });
};

// ---------------------------------------------------------------------------------------------
// Bandeja

const trayItem = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`.minimized-tray [data-tray-id="${CSS.escape(id)}"]`);

// Onde o item vai aparecer, para quando ele ainda não estiver na tela: no fim da bandeja, que
// continua centralizada.
const estimateTrayRect = (el: HTMLElement, kind: "chat" | "orb"): ScreenRect => {
  const size = kind === "chat" ? 96 : 46;
  const stage = el.closest(".map-stage") ?? document.body;
  const stageRect = stage.getBoundingClientRect();
  const tray = stage.querySelector(".minimized-tray");
  let centerX = stageRect.left + stageRect.width / 2;
  let bottom = stageRect.bottom - TRAY_BOTTOM;
  if (tray) {
    const trayRect = tray.getBoundingClientRect();
    const newWidth = trayRect.width + TRAY_GAP + size;
    centerX = trayRect.left + trayRect.width / 2 + newWidth / 2 - size / 2;
    bottom = trayRect.bottom;
  }
  return { left: centerX - size / 2, top: bottom - size, width: size, height: size };
};

// ---------------------------------------------------------------------------------------------
// Desenho

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeIn = (t: number) => t * t;

const createOverlay = () => {
  const dpr = window.devicePixelRatio || 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  Object.assign(canvas.style, {
    position: "fixed",
    inset: "0",
    width: `${window.innerWidth}px`,
    height: `${window.innerHeight}px`,
    pointerEvents: "none",
    zIndex: "2147483000",
  });
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return { canvas, ctx };
};

type Draw = (ctx: CanvasRenderingContext2D, p: number) => void;

// Gênio. Cada linha da foto anda da sua posição até o item da bandeja; as linhas do lado da
// bandeja saem primeiro e as do lado oposto por último, então a janela escorre para dentro do
// item. A largura vem de um funil parado no espaço, entre a borda da janela longe da bandeja e o
// item: quanto mais perto do item uma linha está, mais estreita ela fica, até virar uma ponta.
// No começo o funil "abre" aos poucos (bend), e a base da janela se curva na direção do item.
const LAG = 0.75; // quanto a última linha sai depois da primeira (em fração da viagem).
const FUNNEL_CURVE = 1.6; // >1: suave junto da janela e afinando cada vez mais rápido até a ponta.

const genieDraw = (img: HTMLCanvasElement, box: ScreenRect, target: ScreenRect): Draw => {
  const yEnd = target.top + target.height / 2;
  const cx = target.left + target.width / 2;
  const mouth = Math.max(4, target.width * 0.3);
  // Bandeja abaixo do meio da janela (o normal): a base vai na frente; acima, o topo.
  const fromBottom = yEnd >= box.top + box.height / 2;
  const funnelStart = fromBottom ? box.top : box.top + box.height;
  const funnelSpan = yEnd - funnelStart || 1;
  const rows = Math.max(24, Math.ceil(box.height / ROW_PX));
  const srcRowH = img.height / rows;
  const ys = new Float64Array(rows + 1);
  const ss = new Float64Array(rows + 1);

  return (ctx, p) => {
    const bend = easeInOut(clamp01(p / 0.35));
    const slide = clamp01((p - 0.12) / 0.88);
    for (let i = 0; i <= rows; i++) {
      const v = i / rows;
      const lead = fromBottom ? v : 1 - v; // 1 = lado da bandeja.
      const q = clamp01(slide * (1 + LAG) - LAG * (1 - lead));
      const move = easeIn(q);
      ys[i] = lerp(box.top + v * box.height, yEnd, move);
      // Largura pelo lugar da linha no funil (0 = largura da janela, 1 = ponta no item).
      const along = clamp01((ys[i] - funnelStart) / funnelSpan);
      ss[i] = bend * Math.pow(along, FUNNEL_CURVE);
    }
    ctx.globalAlpha = 1 - clamp01((p - 0.93) / 0.07);
    for (let i = 0; i < rows; i++) {
      const top = Math.min(ys[i], ys[i + 1]);
      const h = Math.abs(ys[i + 1] - ys[i]);
      if (h < 0.05) continue;
      const s = (ss[i] + ss[i + 1]) / 2;
      const left = lerp(box.left, cx - mouth / 2, s);
      const right = lerp(box.left + box.width, cx + mouth / 2, s);
      // +0.6 px de sobra entre as fatias para não aparecerem linhas.
      ctx.drawImage(img, 0, i * srcRowH, img.width, srcRowH, left, top, right - left, h + 0.6);
    }
    ctx.globalAlpha = 1;
  };
};

const playOverlay = (
  img: HTMLCanvasElement,
  box: ScreenRect,
  target: ScreenRect,
  reverse: boolean,
  onDone: () => void,
): (() => void) => {
  const draw = genieDraw(img, box, target);
  const duration = DURATION_MS;
  const { canvas, ctx } = createOverlay();
  const paint = (p: number) => {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    draw(ctx, p);
  };
  paint(reverse ? 1 : 0);

  let raf = 0;
  let start = 0;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    canvas.remove();
  };
  const frame = (now: number) => {
    if (!start) start = now;
    const t = clamp01((now - start) / duration);
    paint(reverse ? 1 - t : t);
    if (t < 1) {
      raf = requestAnimationFrame(frame);
      return;
    }
    finish();
    onDone();
  };
  raf = requestAnimationFrame(frame);
  return finish;
};

// Sem foto: a própria janela encolhe até o item (ou cresce a partir dele).
const playElementShrink = (
  el: HTMLElement,
  target: ScreenRect,
  reverse: boolean,
  onDone: () => void,
): (() => void) => {
  const box = el.getBoundingClientRect();
  const dx = target.left + target.width / 2 - (box.left + box.width / 2);
  const dy = target.top + target.height / 2 - (box.top + box.height / 2);
  const scale = Math.max(target.width / box.width, 0.04);
  const shrunk = { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0 };
  const normal = { transform: "none", opacity: 1 };
  const anim = el.animate(reverse ? [shrunk, normal] : [normal, shrunk], {
    duration: SHRINK_MS,
    easing: "cubic-bezier(0.4, 0, 0.2, 1)",
    fill: "forwards",
  });
  el.style.pointerEvents = "none";
  let cancelled = false;
  anim.onfinish = () => {
    if (cancelled) return;
    if (reverse) {
      anim.cancel();
      el.style.pointerEvents = "";
    }
    onDone();
  };
  return () => {
    cancelled = true;
    anim.cancel();
    el.style.pointerEvents = "";
  };
};

// ---------------------------------------------------------------------------------------------
// Uso pela janela

/**
 * Minimiza com o efeito gênio. `minimize` troca o estado (a janela sai da tela e o item entra na
 * bandeja); é chamado assim que a foto fica pronta, e a animação segue no canvas até o item.
 */
export const genieMinimize = async (
  id: string,
  el: HTMLElement,
  kind: "chat" | "orb",
  minimize: () => void,
): Promise<void> => {
  if (prefersReducedMotion()) {
    minimize();
    return;
  }
  el.style.pointerEvents = "none";
  const box = toRect(el.getBoundingClientRect());
  const estimate = estimateTrayRect(el, kind);
  const img = await takeSnapshot(id, el);
  if (!img) {
    playElementShrink(el, estimate, false, minimize);
    return;
  }
  restoreSnapshots.set(id, img);

  // Desenha o 1º quadro por cima antes de a janela sair, para não piscar.
  let stop = playOverlay(img, box, estimate, false, () => undefined);
  minimize();
  // Com o item já na bandeja, mira na posição real dele e o esconde até a janela chegar.
  requestAnimationFrame(() => {
    const item = trayItem(id);
    if (!item) return;
    const real = toRect(item.getBoundingClientRect());
    item.style.opacity = "0";
    stop();
    stop = playOverlay(img, box, real, false, () => {
      item.style.transition = "opacity 160ms ease-out";
      item.style.opacity = "";
      window.setTimeout(() => {
        item.style.transition = "";
      }, 200);
    });
  });
};

/**
 * Restaura com o efeito gênio, saindo do item clicado na bandeja. Chamar ao montar a janela.
 * A foto e a origem só são apagadas no fim da animação: em desenvolvimento o React monta,
 * desmonta e monta de novo, e a segunda montagem precisa encontrá-las.
 */
export const genieRestore = (id: string, el: HTMLElement): (() => void) | null => {
  const origin = restoreOrigins.get(id);
  if (!origin || Date.now() - origin.at > RESTORE_ORIGIN_MS || prefersReducedMotion()) {
    restoreOrigins.delete(id);
    restoreSnapshots.delete(id);
    return null;
  }
  const img = restoreSnapshots.get(id);
  const forget = () => {
    restoreOrigins.delete(id);
    restoreSnapshots.delete(id);
  };
  if (!img) return playElementShrink(el, origin.rect, true, forget);

  const box = toRect(el.getBoundingClientRect());
  el.style.visibility = "hidden";
  const stop = playOverlay(img, box, origin.rect, true, () => {
    el.style.visibility = "";
    forget();
  });
  return () => {
    stop();
    el.style.visibility = "";
  };
};
