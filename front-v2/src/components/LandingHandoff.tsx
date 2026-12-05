import React, { useEffect, useRef, useState } from "react";
import { useWorkspace } from "../state/useWorkspaceStore";

/**
 * Continuação do mergulho iniciado na landing (web/landing.html + web/js/globe.js).
 *
 * - `?q=<pergunta>`: a pergunta feita na landing é executada assim que o backend responde ao
 *   /api/health (ou após alguns segundos, em modo demonstração), e o parâmetro sai da URL.
 * - `sessionStorage["ambiance:arrival"]`: marcado pela landing logo antes de navegar; aqui as
 *   nuvens que cobriam a tela se abrem em duas camadas (parallax), revelando o globo.
 */

const ARRIVAL_KEY = "ambiance:arrival";
const ARRIVAL_MAX_AGE_MS = 20000;
const HEALTH_WAIT_MS = 4000;
const MAP_WAIT_MS = 6000;

// Lidos uma vez por carregamento (o StrictMode chama inicializadores duas vezes).
let arrivalCache: boolean | null = null;
let questionCache: string | null = null;

function readArrival(): boolean {
  if (arrivalCache !== null) return arrivalCache;
  arrivalCache = readArrivalOnce();
  return arrivalCache;
}

function readQuestion(): string {
  if (questionCache !== null) return questionCache;
  questionCache = readQuestionOnce();
  return questionCache;
}

function readArrivalOnce(): boolean {
  try {
    const raw = window.sessionStorage.getItem(ARRIVAL_KEY);
    window.sessionStorage.removeItem(ARRIVAL_KEY);
    return raw !== null && Date.now() - Number(raw) < ARRIVAL_MAX_AGE_MS;
  } catch {
    return false;
  }
}

function readQuestionOnce(): string {
  const params = new URLSearchParams(window.location.search);
  const q = (params.get("q") || "").trim().slice(0, 600);
  if (params.has("q")) {
    params.delete("q");
    const rest = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`);
  }
  return q;
}

function makeRandom(seedValue: number) {
  let seed = seedValue;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

/** Mesmo desenho do véu da landing, para a troca de página não aparecer. */
function paintClouds(canvas: HTMLCanvasElement, options: { solid: boolean; seed: number; count: number; scale: number }) {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.scale(ratio, ratio);
  if (options.solid) {
    const base = context.createLinearGradient(0, 0, 0, height);
    base.addColorStop(0, "#eef2f5");
    base.addColorStop(1, "#d5dde4");
    context.fillStyle = base;
    context.fillRect(0, 0, width, height);
  }
  const random = makeRandom(options.seed);
  for (let index = 0; index < options.count; index++) {
    const x = random() * width;
    const y = random() * height;
    const radius = 40 + random() * Math.max(width, height) * options.scale;
    const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
    const light = 236 + Math.round(random() * 19);
    gradient.addColorStop(0, `rgba(${light}, ${light}, ${light}, ${0.35 + random() * 0.3})`);
    gradient.addColorStop(1, "rgba(235, 240, 245, 0)");
    context.fillStyle = gradient;
    context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
}

const ArrivalClouds: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const backRef = useRef<HTMLCanvasElement>(null);
  const frontRef = useRef<HTMLCanvasElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (backRef.current) paintClouds(backRef.current, { solid: true, seed: 4242, count: 220, scale: 0.16 });
    if (frontRef.current) paintClouds(frontRef.current, { solid: false, seed: 777, count: 70, scale: 0.24 });
    // As nuvens só se abrem com o mapa já desenhado (ou após MAP_WAIT_MS, se ele demorar).
    let opened = false;
    let done = 0;
    const openClouds = () => {
      if (opened) return;
      opened = true;
      setOpen(true);
      done = window.setTimeout(onDone, 2600);
    };
    const fallback = window.setTimeout(openClouds, MAP_WAIT_MS);
    if ((window as Window & { __ambianceMapDrawn?: boolean }).__ambianceMapDrawn) {
      requestAnimationFrame(() => requestAnimationFrame(openClouds));
    } else {
      window.addEventListener("ambiance:map-drawn", openClouds, { once: true });
    }
    return () => {
      window.removeEventListener("ambiance:map-drawn", openClouds);
      window.clearTimeout(fallback);
      window.clearTimeout(done);
    };
  }, [onDone]);

  return (
    <div className={`arrival-clouds ${open ? "is-open" : ""}`} aria-hidden="true">
      <canvas ref={backRef} className="arrival-clouds-back" />
      <canvas ref={frontRef} className="arrival-clouds-front" />
    </div>
  );
};

export const LandingHandoff: React.FC = () => {
  const { runAnalyticalQuestion, pipelineHealth } = useWorkspace();
  const [arriving, setArriving] = useState(readArrival);
  const [question] = useState(readQuestion);
  const askedRef = useRef(false);
  const [waitedEnough, setWaitedEnough] = useState(false);

  useEffect(() => {
    if (!question) return;
    const timer = window.setTimeout(() => setWaitedEnough(true), HEALTH_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [question]);

  useEffect(() => {
    if (!question || askedRef.current) return;
    if (!pipelineHealth.online && !waitedEnough) return;
    askedRef.current = true;
    runAnalyticalQuestion(question);
  }, [question, pipelineHealth.online, waitedEnough, runAnalyticalQuestion]);

  const finishArrival = React.useCallback(() => setArriving(false), []);

  return arriving ? <ArrivalClouds onDone={finishArrival} /> : null;
};

export default LandingHandoff;
