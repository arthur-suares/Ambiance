const TOPICS = [
  {
    id: "intro",
    sectionId: "hero-metodologia",
    state: "done",
    title: "Oi! Eu sou o Bob, seu guia aqui",
    text: "No Ambiance, nenhum número é chutado por IA: todos os rankings, áreas e emissões vêm de consultas SQL exatas, e os artigos de lei vêm da busca híbrida nas 29 normas federais.",
    tip: "Role a página ou aperte ▶ Tour para eu te guiar capítulo por capítulo."
  },
  {
    id: "catalogo",
    sectionId: "catalogo",
    state: "thinking",
    title: "Fichas técnicas dos indicadores",
    text: "Aqui você vê o RG de cada métrica: o que ela mede, a unidade exata, como o cálculo é agregado por município/UF e os anos disponíveis.",
    tip: "Clique em qualquer pílula de indicador para eu resumir a definição e o limite de interpretação."
  },
  {
    id: "alertas",
    sectionId: "alertas",
    state: "limit",
    title: "Alertas DETER vs. Taxa PRODES",
    text: "O DETER do INPE funciona como um radar rápido de mudanças na vegetação para orientar fiscalização — pode incluir degradação ou cicatriz de fogo, exibindo até 10 mil pontos por recorte.",
    tip: "Atenção: não confunda DETER com a taxa anual oficial de desmatamento (PRODES), nem use o alerta sozinho como prova de ilegalidade."
  },
  {
    id: "mapbiomas",
    sectionId: "mapbiomas",
    state: "working",
    title: "MapBiomas Coleção 11 (1985–2025)",
    text: "Mapeia o uso e cobertura da terra a 30 metros (Landsat). No modo Principal você vê a classe dominante; no Percentual, a fatia que as classes escolhidas ocupam no município.",
    tip: "Ao ligar 'Mostrar pixels de 30 m', você vê o raster oficial ano a ano, enquanto o resumo e o CSV usam a base estatística."
  },
  {
    id: "indicadores",
    sectionId: "indicadores",
    state: "thinking",
    title: "IBGE, SEEG, Trase, Comex e Instalações",
    text: "Cruzamos produção e rebanho (IBGE), emissões de CO₂e (SEEG), rotas comerciais com exposição ao desmatamento (Trase) e frigoríficos/armazéns georreferenciados.",
    tip: "Cuidado: o Comex Stat registra o domicílio fiscal do exportador — muitas vezes em outro município diferente da fazenda produtora (Trase)."
  },
  {
    id: "copernicus",
    sectionId: "copernicus",
    state: "done",
    title: "Prova visual no Copernicus (Sentinel)",
    text: "Desligando os hexágonos e clicando num alerta, buscamos imagens ópticas Sentinel-2 de 10 m numa janela de ±60 dias, equilibrando data próxima e poucas nuvens.",
    tip: "Se houver muita nuvem na área, abra a busca de radar Sentinel-1 ali mesmo — o radar enxerga através das nuvens."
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
let voiceOn = false;
const audioCache = new Map();
const audioInflight = new Map();
let currentAudio = null;
let speechAbort = null;
let speechToken = 0;

function cancelSpeech() {
  speechToken++;
  if (speechAbort) {
    speechAbort.abort();
    speechAbort = null;
  }
  if (currentAudio) {
    currentAudio.onended = null;
    currentAudio.onerror = null;
    currentAudio.pause();
    currentAudio.src = "";
    currentAudio = null;
  }
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

async function fetchNeuralAudioUrl(text, signal) {
  if (audioCache.has(text)) return audioCache.get(text);
  if (audioInflight.has(text)) return audioInflight.get(text);
  const promise = (async () => {
    const res = await fetch("/api/voice/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal
    });
    if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
    const blob = await res.blob();
    if (!blob || blob.size < 100) throw new Error("Audio vazio");
    const url = URL.createObjectURL(blob);
    audioCache.set(text, url);
    return url;
  })();
  audioInflight.set(text, promise);
  try {
    return await promise;
  } finally {
    audioInflight.delete(text);
  }
}

function prefetchNextTopicVoice() {
  if (!voiceOn) return;
  if (currentIndex + 1 < TOPICS.length) {
    const next = TOPICS[currentIndex + 1];
    const fullText = `${next.title}. ${next.text} ${next.tip}`;
    if (!audioCache.has(fullText)) {
      fetchNeuralAudioUrl(fullText).catch(() => {});
    }
  }
}

function speakFallbackBrowser(text, token, onEnd) {
  if (!("speechSynthesis" in window) || token !== speechToken) {
    onEnd?.();
    return;
  }
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = "pt-BR";
  const voices = window.speechSynthesis.getVoices?.() || [];
  const pt =
    voices.find((v) => /pt[-_]?BR/i.test(v.lang) && /natural|neural|google|antonio|francisca/i.test(v.name)) ||
    voices.find((v) => /pt[-_]?BR/i.test(v.lang)) ||
    voices.find((v) => /^pt/i.test(v.lang));
  if (pt) utter.voice = pt;
  utter.onend = () => { if (token === speechToken) onEnd?.(); };
  utter.onerror = () => { if (token === speechToken) onEnd?.(); };
  window.speechSynthesis.speak(utter);
}

async function speakCurrent(text, onEnd) {
  if (!voiceOn || !text) {
    onEnd?.();
    return false;
  }
  cancelSpeech();
  const token = speechToken;
  speechAbort = new AbortController();
  try {
    const url = await fetchNeuralAudioUrl(text, speechAbort.signal);
    if (token !== speechToken || !voiceOn) return false;
    const audio = new Audio(url);
    currentAudio = audio;
    audio.onended = () => {
      if (token === speechToken) onEnd?.();
    };
    audio.onerror = () => {
      if (token === speechToken) speakFallbackBrowser(text, token, onEnd);
    };
    await audio.play();
    prefetchNextTopicVoice();
    return true;
  } catch (err) {
    if (err?.name === "AbortError" || token !== speechToken || !voiceOn) return false;
    speakFallbackBrowser(text, token, onEnd);
    return true;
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
  }, 300);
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
    tourBtn.textContent = "▶ Tour";
    tourBtn.setAttribute("aria-pressed", "false");
    tourBtn.classList.remove("is-active");
  }
  if (tourCta) {
    tourCta.textContent = "▶ Tour guiado nesta página";
    tourCta.classList.remove("is-active");
  }
}

function scheduleTourNext() {
  window.clearTimeout(tourTimer);
  if (!tourPlaying) return;
  const advance = () => {
    if (!tourPlaying) return;
    if (currentIndex < TOPICS.length - 1) {
      renderTopic(TOPICS[currentIndex + 1].id, { scroll: true, lockMs: 7000, speak: false });
      scheduleTourNext();
    } else {
      stopTour();
    }
  };
  const entry = TOPICS[currentIndex];
  if (voiceOn) {
    speakCurrent(`${entry.title}. ${entry.text} ${entry.tip}`, () => {
      if (tourPlaying) tourTimer = window.setTimeout(advance, 800);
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
  renderTopic(TOPICS[startIdx].id, { scroll: true, lockMs: 7000, speak: false });
  scheduleTourNext();
}

function renderTopic(topicId, { scroll = false, lockMs = 0, speak = false } = {}) {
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

  if (speak && voiceOn && !tourPlaying) {
    speakCurrent(`${entry.title}. ${entry.text}`);
  }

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
  if (voiceOn) speakCurrent(`Indicador ${metricTitle}. ${meaning}`);
}

function updateScrollBar() {
  if (!scrollProgress) return;
  const doc = document.documentElement;
  const max = Math.max(1, doc.scrollHeight - window.innerHeight);
  const pct = Math.min(100, Math.max(0, (window.scrollY / max) * 100));
  scrollProgress.style.width = `${pct}%`;
}

async function initEnhancements() {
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
    renderTopic(topicId, { scroll: true, lockMs: 3000, speak: true });
  });
}

prevBtn?.addEventListener("click", () => {
  stopTour();
  if (currentIndex > 0) {
    renderTopic(TOPICS[currentIndex - 1].id, { scroll: true, lockMs: 3000, speak: true });
  }
});

nextBtn?.addEventListener("click", () => {
  stopTour();
  const target = currentIndex < TOPICS.length - 1 ? TOPICS[currentIndex + 1] : TOPICS[0];
  renderTopic(target.id, { scroll: true, lockMs: 3000, speak: true });
});

tourBtn?.addEventListener("click", () => (tourPlaying ? stopTour() : startTour()));
tourCta?.addEventListener("click", () => (tourPlaying ? stopTour() : startTour()));

voiceBtn?.addEventListener("click", () => {
  voiceOn = !voiceOn;
  voiceBtn.setAttribute("aria-pressed", voiceOn ? "true" : "false");
  voiceBtn.classList.toggle("is-active", voiceOn);
  voiceBtn.textContent = voiceOn ? "🔊" : "🔇";
  if (voiceOn) {
    const entry = TOPICS[currentIndex];
    if (tourPlaying) scheduleTourNext();
    else speakCurrent(`${entry.title}. ${entry.text}`);
  } else {
    cancelSpeech();
  }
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
