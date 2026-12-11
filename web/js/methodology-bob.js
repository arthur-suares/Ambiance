const TOPICS = [
  {
    id: "intro",
    sectionId: "hero-metodologia",
    state: "done",
    audioSrc: "/audio/bob/metod_1.mp3",
    title: "Oi! Eu sou o Bob, seu guia aqui",
    text: "No Ambiance, nenhum número é chutado por IA: todo ranking e área sai de conta exata no banco analítico, e as leis vêm direto das 29 normas federais.",
    tip: "Role a página ou aperte ▶ Começar para eu te guiar capítulo por capítulo."
  },
  {
    id: "catalogo",
    sectionId: "catalogo",
    state: "thinking",
    audioSrc: "/audio/bob/metod_2.mp3",
    title: "Fichas técnicas dos indicadores",
    text: "Aqui ficam as fichas técnicas de cada indicador: o que ele mede, a unidade exata, como é calculado e os anos disponíveis.",
    tip: "Clique em qualquer pílula de indicador para ver a definição e os limites de interpretação."
  },
  {
    id: "alertas",
    sectionId: "alertas",
    state: "limit",
    audioSrc: "/audio/bob/metod_3.mp3",
    title: "Alertas DETER vs. Taxa PRODES",
    text: "O DETER do INPE funciona como um radar rápido para ajudar a fiscalização — pode incluir degradação ou cicatriz de fogo, exibindo até 10 mil pontos por recorte.",
    tip: "Atenção: não confunda DETER com a taxa anual oficial do PRODES, nem use o alerta sozinho como prova de ilegalidade."
  },
  {
    id: "mapbiomas",
    sectionId: "mapbiomas",
    state: "working",
    audioSrc: "/audio/bob/metod_4.mp3",
    title: "MapBiomas Coleção 11 (1985–2025)",
    text: "Fotografa o uso da terra no Brasil inteiro desde 1985 com 30 metros de detalhe! No modo Principal mostra a classe dominante; no Percentual, a fatia do município.",
    tip: "Ao ligar 'Mostrar pixels de 30 m', você vê o mapa oficial ano a ano, enquanto o resumo e o CSV usam a tabela estatística."
  },
  {
    id: "indicadores",
    sectionId: "indicadores",
    state: "thinking",
    audioSrc: "/audio/bob/metod_5.mp3",
    title: "IBGE, SEEG, Trase, Comex e Instalações",
    text: "Cruzamos produção e rebanho do IBGE, emissões de carbono (SEEG), rotas comerciais da Trase e frigoríficos/armazéns georreferenciados.",
    tip: "Cuidado: o Comex Stat mostra o endereço fiscal do exportador, que muitas vezes fica em outro município diferente da fazenda produtora."
  },
  {
    id: "copernicus",
    sectionId: "copernicus",
    state: "done",
    audioSrc: "/audio/bob/metod_6.mp3",
    title: "Prova visual no Copernicus (Sentinel)",
    text: "Desligando os hexágonos e clicando num alerta, abrimos imagens reais do satélite Sentinel-2 de 10 m numa janela de ±60 dias.",
    tip: "Se houver muita nuvem na área, abra a busca de radar Sentinel-1 ali mesmo — o radar enxerga através das nuvens!"
  }
];

const TOPIC_BY_ID = new Map(TOPICS.map((t, index) => [t.id, { ...t, index }]));

const widget = document.getElementById("bob-guide");
const bubble = document.getElementById("bob-guide-bubble");
const canvas = document.getElementById("bob-guide-canvas");
const avatarBtn = document.getElementById("bob-guide-avatar");
const stepEl = document.getElementById("bob-guide-step");
const titleEl = document.getElementById("bob-guide-title");
const textEl = document.getElementById("bob-guide-text");
const tipEl = document.getElementById("bob-guide-tip");
const prevBtn = document.getElementById("bob-guide-prev");
const nextBtn = document.getElementById("bob-guide-next");
const tourBtn = document.getElementById("bob-guide-tour");
const tourCta = document.getElementById("methodology-tour-cta");
const voiceBtn = document.getElementById("bob-guide-voice");
const scrollProgress = document.getElementById("scroll-progress");
const explainButtons = Array.from(document.querySelectorAll(".bob-explain-btn[data-bob-topic]"));

const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)") ?? { matches: false };

let bob = null;
let gsapRef = null;
let resizeObserver = null;
let stateTimer = 0;
let tourTimer = 0;
let currentIndex = 0;
let manualLockUntil = 0;
let tourPlaying = false;
let voiceOn = true;

const preloadedAudio = new Map();
let currentAudio = null;
let speechToken = 0;

function preloadAllStaticAudio() {
  for (const topic of TOPICS) {
    if (topic.audioSrc && !preloadedAudio.has(topic.audioSrc)) {
      const a = new Audio();
      a.preload = "auto";
      a.src = topic.audioSrc;
      preloadedAudio.set(topic.audioSrc, a);
    }
  }
}

function cancelSpeech() {
  speechToken++;
  if (currentAudio) {
    currentAudio.onended = null;
    currentAudio.onerror = null;
    currentAudio.pause();
    currentAudio.currentTime = 0;
    currentAudio = null;
  }
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

async function speakTopic(entry, onEnd) {
  if (!voiceOn || !entry?.audioSrc) {
    onEnd?.();
    return false;
  }
  cancelSpeech();
  const token = speechToken;
  const audio = preloadedAudio.get(entry.audioSrc) || new Audio(entry.audioSrc);
  audio.currentTime = 0;
  currentAudio = audio;
  audio.onended = () => {
    if (token === speechToken) onEnd?.();
  };
  audio.onerror = () => {
    if (token === speechToken) onEnd?.();
  };
  try {
    await audio.play();
    return true;
  } catch {
    if (token === speechToken) onEnd?.();
    return false;
  }
}

function setBobMood(targetState) {
  if (!bob) return;
  window.clearTimeout(stateTimer);
  bob.update({ state: "thinking" });
  stateTimer = window.setTimeout(() => {
    bob?.update({ state: targetState || "idle" });
    stateTimer = window.setTimeout(() => {
      if (!tourPlaying) bob?.update({ state: "idle" });
    }, 2800);
  }, 280);
}

function animateBubbleSwap() {
  if (!bubble || reducedMotion.matches || !gsapRef) return;
  gsapRef.fromTo(
    bubble,
    { opacity: 0.45, y: 8 },
    { opacity: 1, y: 0, duration: 0.34, ease: "power3.out", clearProps: "transform" }
  );
}

function highlightSection(sectionId) {
  for (const topic of TOPICS) {
    const el = document.getElementById(topic.sectionId);
    if (!el) continue;
    el.classList.toggle("is-bob-focused", topic.sectionId === sectionId && topic.id !== "intro");
  }
}

function stopTour() {
  tourPlaying = false;
  window.clearTimeout(tourTimer);
  cancelSpeech();
  if (tourBtn) {
    tourBtn.textContent = "▶ Começar";
    tourBtn.setAttribute("aria-pressed", "false");
    tourBtn.classList.remove("is-active");
  }
  if (tourCta) {
    tourCta.textContent = "▶ Começar tour guiado";
    tourCta.classList.remove("is-active");
  }
}

function scheduleTourNext() {
  window.clearTimeout(tourTimer);
  if (!tourPlaying) return;
  const advance = () => {
    if (!tourPlaying) return;
    if (currentIndex < TOPICS.length - 1) {
      renderTopic(TOPICS[currentIndex + 1].id, { scroll: true, lockMs: 7000 });
      scheduleTourNext();
    } else {
      stopTour();
    }
  };
  const entry = TOPICS[currentIndex];
  if (voiceOn) {
    speakTopic(entry, () => {
      if (tourPlaying) tourTimer = window.setTimeout(advance, 650);
    });
  } else {
    tourTimer = window.setTimeout(advance, 6200);
  }
}

function startTour() {
  tourPlaying = true;
  if (tourBtn) {
    tourBtn.textContent = "⏸ Pausar";
    tourBtn.setAttribute("aria-pressed", "true");
    tourBtn.classList.add("is-active");
  }
  if (tourCta) {
    tourCta.textContent = "⏸ Pausar tour guiado";
    tourCta.classList.add("is-active");
  }
  const startIdx = currentIndex >= TOPICS.length - 1 ? 0 : currentIndex;
  renderTopic(TOPICS[startIdx].id, { scroll: true, lockMs: 7000 });
  scheduleTourNext();
}

function renderTopic(topicId, { scroll = false, lockMs = 0 } = {}) {
  const entry = TOPIC_BY_ID.get(topicId);
  if (!entry) return;
  currentIndex = entry.index;
  if (lockMs > 0) manualLockUntil = Date.now() + lockMs;

  if (stepEl) stepEl.textContent = `${entry.index + 1} / ${TOPICS.length}`;
  if (titleEl) titleEl.textContent = entry.title;
  if (textEl) textEl.textContent = entry.text;
  if (tipEl) {
    tipEl.textContent = entry.tip;
    tipEl.hidden = !entry.tip;
  }

  for (const btn of explainButtons) {
    const active = btn.dataset.bobTopic === entry.id;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  }

  highlightSection(entry.sectionId);

  if (prevBtn) prevBtn.disabled = entry.index === 0;
  if (nextBtn) {
    nextBtn.textContent = entry.index === TOPICS.length - 1 ? "Topo ↑" : "Próximo →";
  }

  setBobMood(entry.state);
  animateBubbleSwap();

  if (scroll) {
    const target = document.getElementById(entry.sectionId);
    target?.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" });
  }
}

function renderIndicatorSummary() {
  const cards = document.getElementById("methodology-cards");
  if (!cards) return;
  const visible = Array.from(cards.children).find((el) => !el.hidden);
  if (!visible) return;

  const metricTitle = visible.querySelector("h3")?.textContent?.trim();
  const dts = Array.from(visible.querySelectorAll("dt"));
  const dds = Array.from(visible.querySelectorAll("dd"));
  let meaning = "";
  let caveat = "";
  dts.forEach((dt, i) => {
    const k = dt.textContent?.trim();
    const v = dds[i]?.textContent?.trim() || "";
    if (k === "O que mede") meaning = v;
    if (k === "Limites de interpretação") caveat = v;
  });

  if (!metricTitle) return;
  const catEntry = TOPIC_BY_ID.get("catalogo");
  if (catEntry) currentIndex = catEntry.index;
  manualLockUntil = Date.now() + 3500;

  if (stepEl) stepEl.textContent = "FICHA";
  if (titleEl) titleEl.textContent = `Indicador: ${metricTitle}`;
  if (textEl) textEl.textContent = meaning || "Veja os detalhes completos desta métrica na ficha ao lado.";
  if (tipEl) {
    tipEl.textContent = caveat ? `Cuidado: ${caveat}` : "Confira a unidade e o período coberto na ficha.";
    tipEl.hidden = false;
  }

  for (const btn of explainButtons) {
    const active = btn.dataset.bobTopic === "catalogo";
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  }

  highlightSection("catalogo");
  setBobMood(caveat ? "limit" : "done");
  animateBubbleSwap();
}

function updateScrollBar() {
  if (!scrollProgress) return;
  const doc = document.documentElement;
  const max = Math.max(1, doc.scrollHeight - window.innerHeight);
  const pct = Math.min(100, Math.max(0, (window.scrollY / max) * 100));
  scrollProgress.style.width = `${pct}%`;
}

async function initEnhancements() {
  preloadAllStaticAudio();
  try {
    const mod = await import("gsap");
    gsapRef = mod.gsap || mod.default;
    if (gsapRef && !reducedMotion.matches) {
      gsapRef.from(".methodology-hero > *", {
        opacity: 0,
        y: 16,
        duration: 0.55,
        stagger: 0.08,
        ease: "power3.out",
        clearProps: "transform"
      });
    }
  } catch {
    gsapRef = null;
  }

  if (!canvas) return;
  try {
    const { mountFrog } = await import("/js/bob-engine.js");
    bob = mountFrog(canvas, {
      state: "idle",
      animate: !reducedMotion.matches,
      followPointer: true
    });
    if (!bob) {
      widget?.classList.add("is-no-webgl");
      return;
    }
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => bob?.resize());
      resizeObserver.observe(canvas);
    }
    setBobMood("done");
  } catch {
    widget?.classList.add("is-no-webgl");
  }
}

function initScrollObserver() {
  if (typeof IntersectionObserver === "undefined") return;
  const visibleRatios = new Map();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        visibleRatios.set(entry.target.id, entry.isIntersecting ? entry.intersectionRatio : 0);
      }
      if (tourPlaying || Date.now() < manualLockUntil) return;
      let bestId = null;
      let bestScore = 0;
      for (const topic of TOPICS) {
        const score = visibleRatios.get(topic.sectionId) || 0;
        if (score > bestScore) {
          bestScore = score;
          bestId = topic.id;
        }
      }
      if (bestId && TOPIC_BY_ID.get(bestId)?.index !== currentIndex) {
        renderTopic(bestId);
      }
    },
    { threshold: [0.15, 0.35, 0.6], rootMargin: "-90px 0px -30% 0px" }
  );

  for (const topic of TOPICS) {
    const el = document.getElementById(topic.sectionId);
    if (el) observer.observe(el);
  }
}

for (const btn of explainButtons) {
  btn.addEventListener("click", () => {
    stopTour();
    const topicId = btn.dataset.bobTopic;
    if (!topicId) return;
    renderTopic(topicId, { scroll: true, lockMs: 3000 });
  });
}

prevBtn?.addEventListener("click", () => {
  stopTour();
  if (currentIndex > 0) {
    renderTopic(TOPICS[currentIndex - 1].id, { scroll: true, lockMs: 3000 });
  }
});

nextBtn?.addEventListener("click", () => {
  stopTour();
  const target = currentIndex < TOPICS.length - 1 ? TOPICS[currentIndex + 1] : TOPICS[0];
  renderTopic(target.id, { scroll: true, lockMs: 3000 });
});

tourBtn?.addEventListener("click", () => (tourPlaying ? stopTour() : startTour()));
tourCta?.addEventListener("click", () => (tourPlaying ? stopTour() : startTour()));

voiceBtn?.addEventListener("click", () => {
  voiceOn = !voiceOn;
  voiceBtn.setAttribute("aria-pressed", voiceOn ? "true" : "false");
  voiceBtn.classList.toggle("is-active", voiceOn);
  voiceBtn.textContent = voiceOn ? "🔊" : "🔇";
  if (voiceOn && tourPlaying) scheduleTourNext();
  else if (!voiceOn) cancelSpeech();
});

avatarBtn?.addEventListener("click", () => {
  setBobMood(TOPICS[currentIndex]?.state || "done");
  animateBubbleSwap();
});

window.addEventListener("scroll", updateScrollBar, { passive: true });
window.addEventListener("hashchange", () => window.setTimeout(renderIndicatorSummary, 40));

document.getElementById("methodology-index")?.addEventListener("click", (event) => {
  if (event.target instanceof Element && event.target.closest("a")) {
    stopTour();
    window.setTimeout(renderIndicatorSummary, 50);
  }
});

renderTopic("intro");
updateScrollBar();
initScrollObserver();
initEnhancements();
