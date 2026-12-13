import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useWorkspace } from "../state/useWorkspaceStore";
import { createCloudBurst, loadCloudImages, type CloudBurst } from "./cloudBurst";

/**
 * Continuação do mergulho iniciado na landing (public/index.html + public/js/globe.js).
 *
 * - `?q=<pergunta>`: a pergunta feita na landing é executada assim que o backend responde ao
 *   /api/health (ou após alguns segundos, em modo demonstração), e o parâmetro sai da URL.
 * - `sessionStorage["ambiance:arrival"]`: marcado pela landing logo antes de navegar; aqui a tela
 *   começa branca (o fim da passagem pela nuvem do planeta, lá) e a névoa se dissipa revelando o
 *   mapa. Com PHOTO_CLOUDS ligado (modo híbrido), as nuvens de foto (cloudBurst.ts) se abrem
 *   para os lados no lugar da névoa.
 */

const ARRIVAL_KEY = "ambiance:arrival";
const ARRIVAL_MAX_AGE_MS = 20000;
const HEALTH_WAIT_MS = 4000;
// Teto da espera pelo mapa: se ele demorar, a névoa sai mesmo assim e o mapa termina de aparecer na tela.
const MAP_WAIT_MS = 3000;
// Igual à transição de .arrival-fog em ambiance.css.
const FOG_CLEAR_MS = 600;
// Nuvens de foto na chegada (modo híbrido); desligado, só a névoa branca se dissipa. Mantenha igual
// ao PHOTO_CLOUDS de public/js/globe.js.
const PHOTO_CLOUDS = false;

/** Resolve quando o mapa já desenhou a primeira vez (ou após MAP_WAIT_MS, se demorar). */
function waitForMap(): Promise<void> {
  const mapDrawn = new Promise<void>((resolve) => {
    if ((window as Window & { __ambianceMapDrawn?: boolean }).__ambianceMapDrawn) resolve();
    else window.addEventListener("ambiance:map-drawn", () => resolve(), { once: true });
  });
  const timeout = new Promise<void>((resolve) => window.setTimeout(resolve, MAP_WAIT_MS));
  return Promise.race([mapDrawn, timeout]);
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Névoa branca (a mesma cor do fim do mergulho) que se dissipa quando o mapa aparece. */
const ArrivalFog: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    waitForMap().then(() => {
      if (cancelled) return;
      if (reducedMotion()) {
        onDone();
        return;
      }
      setClearing(true);
      timer = window.setTimeout(onDone, FOG_CLEAR_MS);
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [onDone]);

  return <div className={`arrival-fog${clearing ? " is-clearing" : ""}`} aria-hidden="true" />;
};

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

const ArrivalClouds: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let burst: CloudBurst | null = createCloudBurst(canvas, []);
    // Primeiro quadro: só a névoa (a tela já chega coberta da landing); com as fotos, as nuvens.
    burst.drawCovered();
    const imagesReady = loadCloudImages().then((images) => {
      if (cancelled) return;
      burst?.dispose();
      burst = createCloudBurst(canvas, images);
      burst.drawCovered();
    });
    // As nuvens só se abrem com o mapa já desenhado (ou após MAP_WAIT_MS, se ele demorar).
    Promise.all([waitForMap(), imagesReady]).then(async () => {
      if (cancelled || !burst) return;
      if (reducedMotion()) {
        onDone();
        return;
      }
      await burst.play("open");
      if (!cancelled) onDone();
    });
    return () => {
      cancelled = true;
      burst?.dispose();
      burst = null;
    };
  }, [onDone]);

  return <canvas ref={canvasRef} className="arrival-clouds" aria-hidden="true" />;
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
    // Pergunta nova feita na landing: começa um chat zerado. Os chats anteriores ficam no histórico.
    runAnalyticalQuestion(question, undefined, undefined, { newChat: true });
  }, [question, pipelineHealth.online, waitedEnough, runAnalyticalQuestion]);

  const finishArrival = React.useCallback(() => setArriving(false), []);

  // A capa branca do index.html (html.arriving) cobre a tela até aqui; no mesmo quadro em que a
  // névoa/nuvens do React já estão no DOM, ela sai, sem nenhum quadro descoberto entre as duas.
  useLayoutEffect(() => {
    document.documentElement.classList.remove("arriving");
  }, []);

  if (!arriving) return null;
  return PHOTO_CLOUDS ? <ArrivalClouds onDone={finishArrival} /> : <ArrivalFog onDone={finishArrival} />;
};

export default LandingHandoff;
