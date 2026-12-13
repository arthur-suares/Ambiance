// Pergunta feita na landing. Antes de qualquer transição, /api/ask/route (src/ask_router.py) decide:
// - agent "laws":            legislação -> conversa com o Bob aqui mesmo, no hero (modo laws).
// - agent "agro", sem visual: conceitual/geral -> mesma conversa, modo agro.
//                            Se a resposta vier com mapa/gráfico/tabela, a mensagem oferece "Ver no mapa".
// - agent "agro", visual:    dados, território ou cadeias -> o mergulho leva ao globo, que recebe a pergunta
//                            por ?q=, consulta o /api/ask e mostra o carregamento no próprio mapa.
// `needs_law` vai junto para o /api/ask no modo agro: o agro recebe os trechos de lei buscados antes.
// Na conversa, cada pergunta seguinte passa pelo mesmo roteador: se pedir dados, mergulha.
// Se o roteador falhar, a pergunta vai para o globo (o agro responde dados e leis).
// O Bob é o mesmo do globo: js/bob-engine.js, gerado de frontend (npm run sync:landing-bob).

// Mesma chave que o globo lê em frontend/src/api/ambianceClient.ts (takePrefetchedAnswer).
const PREFETCH_KEY = "ambiance:prefetch";
const ROUTE_TIMEOUT_MS = 8000;
const HISTORY_TURNS = 4;
const WAIT_LINES = {
    laws: ["Procurando nas 29 leis federais…", "Lendo os artigos relevantes…", "Conferindo as citações…"],
    agro: ["Pensando…", "Organizando a resposta…"],
};

const form = document.querySelector("#hero-ask");
const input = document.querySelector("#hero-ask-input");
const status = document.querySelector("#hero-ask-status");
const hero = document.querySelector(".landing-hero");
const chat = document.querySelector("#bob-chat");
const thread = chat?.querySelector(".bob-chat-thread");
const composer = chat?.querySelector(".bob-chat-composer");
const bobBox = chat?.querySelector(".bob-chat-bob");
const bobCanvas = chat?.querySelector(".bob-chat-bob canvas");
const bobStatus = chat?.querySelector(".bob-chat-status");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

// Enquanto o campo está no chat, este espaçador guarda o lugar dele no hero (nada pula).
const formSpacer = document.createElement("div");
formSpacer.className = "hero-ask-spacer";
formSpacer.setAttribute("aria-hidden", "true");
const heroPlaceholder = input?.getAttribute("placeholder") || "";

let processing = false; // mergulho em andamento
let busy = false; // roteando ou esperando resposta
let chatOpen = false;
let pending = null; // AbortController da resposta em curso
let turns = []; // [{ question, answer }] da conversa aberta
let msgSeq = 0;
let bob = null;
let bobState = "thinking";
let bobEngine = null;
let bobResize = null;
let statusTimer = 0;

const resizeInput = () => {
    if (!(input instanceof HTMLTextAreaElement)) return;
    input.style.height = "auto";
    const maxHeight = 136;
    input.style.height = `${Math.min(input.scrollHeight, maxHeight)}px`;
    const scrollable = input.scrollHeight > maxHeight;
    input.style.overflowY = scrollable ? "auto" : "hidden";
    form?.classList.toggle("is-scrollable", scrollable);
    // Com mais de uma linha a pílula vira um cartão de cantos suaves, senão o texto some sob a curva.
    const singleLine = (parseFloat(getComputedStyle(input).minHeight) || 52) + 2;
    form?.classList.toggle("is-multiline", input.scrollHeight > singleLine);
};

const escapeHtml = (text) =>
    text.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

// Markdown mínimo da resposta: parágrafos, listas, **negrito** e citações [L1].
// `prefix` deixa os ids das fontes únicos por mensagem.
const renderAnswer = (text, labels, prefix) => {
    const inline = (line) =>
        escapeHtml(line)
            .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
            .replace(/\[(L\d+)\]/g, (match, label) =>
                labels.has(label)
                    ? `<a class="law-cite" href="#${prefix}-${label}" data-cite="${prefix}-${label}">${label}</a>`
                    : match,
            );
    const blocks = [];
    let list = null;
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        const bullet = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
        if (bullet) {
            const ordered = /^\d/.test(line);
            if (!list || list.ordered !== ordered) {
                list = { ordered, items: [] };
                blocks.push(list);
            }
            list.items.push(inline(bullet[1]));
            continue;
        }
        list = null;
        if (!line) continue;
        const heading = line.match(/^#{1,4}\s+(.*)$/);
        blocks.push(heading ? `<h3>${inline(heading[1])}</h3>` : `<p>${inline(line)}</p>`);
    }
    return blocks
        .map((block) =>
            typeof block === "string"
                ? block
                : `<${block.ordered ? "ol" : "ul"}>${block.items.map((item) => `<li>${item}</li>`).join("")}</${block.ordered ? "ol" : "ul"}>`,
        )
        .join("");
};

const renderSources = (sources, prefix) =>
    sources
        .map((source) => {
            const label = source.label ? `<span class="law-src-label">${escapeHtml(source.label)}</span>` : "";
            const article = source.artigo ? ` · art. ${escapeHtml(String(source.artigo))}` : "";
            const title = escapeHtml(source.title || "Norma");
            const url = typeof source.url === "string" && /^https?:\/\//.test(source.url) ? source.url : null;
            const name = url
                ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${title}${article}</a>`
                : `${title}${article}`;
            return `<li id="${prefix}-${escapeHtml(source.label || "")}">${label}<span>${name}</span></li>`;
        })
        .join("");

const hasVisuals = (data) =>
    Boolean(data.map_spec || data.dashboard) ||
    (Array.isArray(data.charts) && data.charts.length > 0) ||
    (Array.isArray(data.tables) && data.tables.length > 0);

const setStatus = (text, isError = false) => {
    if (!status) return;
    status.hidden = !text;
    status.textContent = text;
    status.classList.toggle("is-error", isError);
};

// Move um elemento de lugar no DOM animando do ponto e da largura antigos aos novos (FLIP).
// Devolve a animação (ou null sem movimento) para quem quiser esperar ela terminar.
const flipMove = (el, move) => {
    const first = el.getBoundingClientRect();
    move();
    if (reducedMotion.matches) return null;
    const last = el.getBoundingClientRect();
    return el.animate(
        [
            { transform: `translate(${first.left - last.left}px, ${first.top - last.top}px)`, width: `${first.width}px` },
            { transform: "none", width: `${last.width}px` },
        ],
        { duration: 780, easing: "cubic-bezier(.65, 0, .25, 1)" },
    );
};

// ---------------------------------------------------------------- Bob

const setBob = (state, line = null) => {
    bobState = state;
    bob?.update({ state });
    if (!bobStatus) return;
    window.clearTimeout(statusTimer);
    bobStatus.textContent = line || "";
    bobStatus.classList.toggle("is-shown", Boolean(line));
    if (state === "done" && line) {
        statusTimer = window.setTimeout(() => bobStatus.classList.remove("is-shown"), 2600);
    }
};

// Começa a baixar o motor do Bob enquanto a pergunta é roteada, para ele não travar a entrada.
const preloadBob = () => {
    bobEngine ??= import("./bob-engine.js");
    bobEngine.catch(() => {});
};

const mountBob = async () => {
    if (bob || !bobCanvas) return;
    try {
        preloadBob();
        const { mountFrog } = await bobEngine;
        if (!chatOpen || bob) return;
        bob = mountFrog(bobCanvas, { state: bobState, animate: !reducedMotion.matches, followPointer: true });
    } catch {
        bob = null;
    }
    if (!bob) {
        bobBox?.classList.add("is-missing"); // sem WebGL: a conversa segue sem o Bob
        return;
    }
    bobResize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => bob?.resize());
    bobResize?.observe(bobCanvas);
    // Pula para dentro só depois do primeiro quadro desenhado (sem tela vazia no meio do pulo).
    requestAnimationFrame(() => requestAnimationFrame(() => {
        if (chatOpen && bob) bobBox?.classList.add("is-ready");
    }));
};

const unmountBob = () => {
    bobBox?.classList.remove("is-ready");
    bobResize?.disconnect();
    bobResize = null;
    bob?.destroy();
    bob = null;
};

// ---------------------------------------------------------------- conversa

const scrollThreadTo = (el) => {
    if (!thread || !el) return;
    thread.scrollTo({ top: Math.max(0, el.offsetTop - 16), behavior: reducedMotion.matches ? "auto" : "smooth" });
};

const appendUserMessage = (question) => {
    const msg = document.createElement("div");
    msg.className = "bob-msg bob-msg--user";
    msg.textContent = question;
    thread.appendChild(msg);
    return msg;
};

const appendPendingMessage = (label) => {
    const msg = document.createElement("div");
    msg.className = "bob-msg bob-msg--assistant is-pending";
    msg.innerHTML =
        '<span class="bob-typing" aria-hidden="true"><i></i><i></i><i></i></span><span class="bob-typing-label"></span>';
    msg.querySelector(".bob-typing-label").textContent = label;
    thread.appendChild(msg);
    thread.scrollTo({ top: thread.scrollHeight, behavior: reducedMotion.matches ? "auto" : "smooth" });
    return msg;
};

const setPendingLabel = (msg, label) => {
    const el = msg.querySelector(".bob-typing-label");
    if (el) el.textContent = label;
};

const fillAnswer = (msg, question, mode, data) => {
    const prefix = `m${++msgSeq}`;
    const sources = Array.isArray(data.sources) ? data.sources : [];
    const labels = new Set(sources.map((source) => source.label).filter(Boolean));
    msg.classList.remove("is-pending");
    msg.innerHTML = `<div class="bob-msg-text">${renderAnswer(data.answer || "Sem resposta.", labels, prefix)}</div>`;
    if (sources.length) {
        const list = document.createElement("ol");
        list.className = "bob-msg-sources";
        list.innerHTML = renderSources(sources, prefix);
        msg.appendChild(list);
    }
    const meta = document.createElement("div");
    meta.className = "bob-msg-meta";
    const tags = [
        sources.length ? `${sources.length} ${mode === "laws" ? "trecho(s) de lei" : "fonte(s)"}` : "",
        typeof data.seconds === "number" ? `${data.seconds.toLocaleString("pt-BR")} s` : "",
    ].filter(Boolean);
    meta.innerHTML = tags.map((tag) => `<span class="bob-meta-tag">${escapeHtml(tag)}</span>`).join("");
    if (mode !== "laws" && hasVisuals(data)) {
        // Resposta textual que mesmo assim trouxe mapa/gráfico: o globo reaproveita a resposta pronta.
        const button = document.createElement("button");
        button.type = "button";
        button.className = "bob-meta-btn";
        button.textContent = "Ver no mapa →";
        button.addEventListener("click", () => {
            try {
                window.sessionStorage.setItem(PREFETCH_KEY, JSON.stringify({ question, at: Date.now(), response: data }));
            } catch {
                // sem sessionStorage o globo apenas consulta de novo
            }
            diveIntoGlobe(question);
        });
        meta.appendChild(button);
    }
    if (meta.childElementCount) msg.appendChild(meta);
};

const fillError = (msg, error) => {
    msg.classList.remove("is-pending");
    msg.innerHTML = `<p class="bob-msg-error">Não consegui responder agora: ${escapeHtml(
        error instanceof Error ? error.message : String(error),
    )}</p>`;
};

const askInChat = async (question, mode, msg, needsLaw) => {
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    const lines = WAIT_LINES[mode] || WAIT_LINES.agro;
    let line = 0;
    setBob("thinking", lines[0]);
    setPendingLabel(msg, lines[0]);
    const ticker = window.setInterval(() => {
        line = (line + 1) % lines.length;
        setBob("working", lines[line]);
        setPendingLabel(msg, lines[line]);
    }, 1800);
    try {
        const response = await fetch("/api/ask", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                question,
                mode,
                needs_law: mode === "agro" && typeof needsLaw === "boolean" ? needsLaw : undefined,
                k: 6,
                history: turns.slice(-HISTORY_TURNS),
            }),
            signal: controller.signal,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.error) throw new Error(data.error || `HTTP ${response.status}`);
        if (controller.signal.aborted) return;
        fillAnswer(msg, question, mode, data);
        turns.push({ question, answer: String(data.answer || "") });
        setBob("done", "Pronto!");
    } catch (error) {
        if (controller.signal.aborted) return;
        fillError(msg, error);
        setBob("limit", "Não consegui responder agora.");
    } finally {
        window.clearInterval(ticker);
        if (pending === controller) pending = null;
    }
    scrollThreadTo(msg);
};

const openChat = () => {
    if (!chat || !hero || !form || !composer) return false;
    chatOpen = true;
    bobState = "thinking";
    window.scrollTo({ top: 0, behavior: "instant" });
    chat.hidden = false;
    bobBox?.classList.remove("is-missing", "is-ready");
    // 1) o conteúdo do hero sai em cascata; o espaçador segura o lugar do campo.
    const formStyle = getComputedStyle(form);
    formSpacer.style.height = `${form.offsetHeight}px`;
    formSpacer.style.margin = formStyle.margin;
    formSpacer.style.width = `${form.offsetWidth}px`;
    document.body.classList.add("has-bob-chat");
    hero.classList.add("has-bob-chat");
    // Força o estado inicial do chat antes de ligar as transições de entrada.
    void chat.offsetWidth;
    // 2) o campo desliza até a base do chat; 3) o painel se desdobra a partir dele (CSS).
    const flight = flipMove(form, () => {
        form.before(formSpacer);
        composer.appendChild(form);
    });
    chat.classList.add("is-in");
    input?.setAttribute("placeholder", "Continue a conversa com o Bob…");
    // 4) com o campo assentado, o Bob entra.
    const settle = () => {
        if (!chatOpen) return;
        setStatus("");
        mountBob();
    };
    if (flight) flight.finished.then(settle, settle);
    else settle();
    return true;
};

const closeChat = () => {
    if (!chatOpen || !chat || !hero || !form) return;
    chatOpen = false;
    pending?.abort();
    pending = null;
    busy = false;
    turns = [];
    form.classList.remove("is-busy");
    chat.classList.remove("is-in");
    chat.classList.add("is-out");
    hero.classList.remove("has-bob-chat");
    document.body.classList.remove("has-bob-chat");
    setStatus("");
    flipMove(form, () => {
        if (formSpacer.isConnected) formSpacer.replaceWith(form);
    });
    input?.setAttribute("placeholder", heroPlaceholder);
    window.clearTimeout(statusTimer);
    window.setTimeout(
        () => {
            if (chatOpen) return; // reaberta durante a saída
            chat.hidden = true;
            chat.classList.remove("is-out");
            if (thread) thread.innerHTML = "";
            bobStatus?.classList.remove("is-shown");
            unmountBob();
        },
        reducedMotion.matches ? 0 : 800,
    );
};

// ---------------------------------------------------------------- roteamento e envio

// Pergunta de dados: mergulha logo e a consulta roda no globo, que mostra o carregamento no
// mapa (os estados do Brasil subindo e descendo) enquanto a resposta não chega.
const diveIntoGlobe = (question) => {
    processing = true;
    pending?.abort();
    setStatus("");
    input?.blur();
    window.scrollTo({ top: 0, behavior: "instant" });
    form?.classList.add("is-diving");
    const href = `/globo/?q=${encodeURIComponent(question)}`;
    (window.ambianceDive || ((url) => window.location.assign(url)))(href);
};

// Pergunta ao backend para onde a pergunta vai: { agent, visual, needsLaw }.
// Sem resposta a tempo, vai para o globo sem needsLaw (o agro responde dados e leis, e o backend
// decide sozinho se busca lei antes).
const GLOBE_FALLBACK = { agent: "agro", visual: true, needsLaw: undefined };

const routeQuestion = async (question, previousQuestion) => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), ROUTE_TIMEOUT_MS);
    try {
        const response = await fetch("/api/ask/route", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ question, previous_question: previousQuestion || undefined }),
            signal: controller.signal,
        });
        const data = await response.json().catch(() => ({}));
        if (response.ok && ["laws", "agro"].includes(data.agent)) {
            return {
                agent: data.agent,
                visual: Boolean(data.visual),
                needsLaw: typeof data.needs_law === "boolean" ? data.needs_law : undefined,
            };
        }
    } catch {
        // vai para o globo
    } finally {
        window.clearTimeout(timer);
    }
    return GLOBE_FALLBACK;
};

const clearInput = () => {
    if (!input) return;
    input.value = "";
    resizeInput();
};

// Pergunta feita no hero: só abre a conversa se não for pergunta de dados.
const askFromHero = async (question) => {
    form?.classList.add("is-routing");
    setStatus("Entendendo a pergunta…");
    preloadBob();
    let route;
    try {
        route = await routeQuestion(question);
    } finally {
        form?.classList.remove("is-routing");
    }
    // O aviso some junto com o resto do hero (sem sumir antes e fazer tudo pular).
    if (route.visual || !openChat()) {
        if (route.visual) diveIntoGlobe(question);
        else setStatus("");
        return;
    }
    clearInput();
    appendUserMessage(question);
    await askInChat(question, route.agent, appendPendingMessage(WAIT_LINES.laws[0]), route.needsLaw);
};

// Pergunta seguinte, com a conversa aberta: aparece na hora e o roteador decide o destino.
const askFollowUp = async (question) => {
    clearInput();
    appendUserMessage(question);
    const msg = appendPendingMessage("Entendendo a pergunta…");
    setBob("thinking", "Entendendo a pergunta…");
    const route = await routeQuestion(question, turns.at(-1)?.question);
    if (!chatOpen) return;
    if (route.visual) {
        setPendingLabel(msg, "Essa pede dados: abrindo no mapa…");
        setBob("working", "Abrindo no mapa…");
        window.setTimeout(() => diveIntoGlobe(question), 450);
        return;
    }
    await askInChat(question, route.agent, msg, route.needsLaw);
};

const submitQuestion = async (question) => {
    const trimmed = question.trim();
    if (!trimmed || processing || busy) return;
    busy = true;
    form?.classList.add("is-busy");
    try {
        await (chatOpen ? askFollowUp(trimmed) : askFromHero(trimmed));
    } finally {
        busy = false;
        form?.classList.remove("is-busy");
    }
};

form?.addEventListener("submit", (event) => {
    event.preventDefault();
    submitQuestion(input?.value || "");
});

input?.addEventListener("input", resizeInput);
input?.addEventListener("keydown", (event) => {
    // Shift+Enter pula linha (comportamento nativo do textarea); Enter sozinho envia.
    if (event.key !== "Enter" || event.isComposing || event.shiftKey) return;
    event.preventDefault();
    if (event.ctrlKey) {
        if (!(input instanceof HTMLTextAreaElement)) return;
        input.setRangeText("\n", input.selectionStart, input.selectionEnd, "end");
        input.dispatchEvent(new Event("input", { bubbles: true }));
        return;
    }
    form?.requestSubmit();
});
resizeInput();

// ---------------------------------------------------------------- Voz
// Mesmo reconhecimento do chat do globo (src/utils/voiceEngine.ts), em modo ditado: o texto aparece
// no campo enquanto a pessoa fala e nada é enviado sozinho. A escuta para ao clicar de novo no
// microfone, ao enviar (botão ou Enter) ou após SILENCE_MS sem fala.
// Sem suporte no navegador (ex.: Firefox), o botão continua escondido.
const micButton = document.querySelector("#hero-ask-mic");
const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
const SILENCE_MS = 15000;
const MIC_ERRORS = {
    "not-allowed": "Permissão do microfone negada no navegador.",
    "service-not-allowed": "Reconhecimento de fala bloqueado no navegador.",
    "audio-capture": "Nenhum microfone encontrado.",
    network: "Falha de rede no reconhecimento de fala.",
};
let recognition = null;
let listening = false;
let silenceTimer = 0;

const setListening = (on) => {
    listening = on;
    micButton?.classList.toggle("is-listening", on);
    micButton?.setAttribute("aria-pressed", String(on));
    const label = on ? "Parar de ouvir" : "Perguntar por voz";
    micButton?.setAttribute("aria-label", label);
    micButton?.setAttribute("title", label);
};

// abort: descarta o que ainda não chegou (ao enviar, o campo não muda mais depois do envio).
const stopListening = (abort = false) => {
    if (!listening) return;
    window.clearTimeout(silenceTimer);
    setListening(false);
    const rec = recognition;
    recognition = null;
    try {
        if (abort) rec?.abort();
        else rec?.stop();
    } catch {
        // já parado
    }
};

const armSilenceTimer = () => {
    window.clearTimeout(silenceTimer);
    silenceTimer = window.setTimeout(() => stopListening(), SILENCE_MS);
};

const startListening = () => {
    if (!SpeechRecognitionCtor || !input || processing || busy) return;
    // O ditado continua o que já estava escrito no campo.
    const prefix = input.value.trim();
    let done = ""; // texto das sessões anteriores (o navegador encerra sozinho após alguns segundos de silêncio)

    const startSession = () => {
        const rec = new SpeechRecognitionCtor();
        rec.lang = "pt-BR";
        rec.interimResults = true;
        rec.continuous = true;
        rec.maxAlternatives = 1;
        let session = "";

        rec.onresult = (event) => {
            if (recognition !== rec) return;
            session = Array.from(event.results, (res) => res[0]?.transcript || "").join(" ").replace(/\s+/g, " ").trim();
            input.value = [prefix, done, session].filter(Boolean).join(" ");
            resizeInput();
            armSilenceTimer();
        };
        rec.onerror = (event) => {
            if (recognition !== rec) return;
            const message = MIC_ERRORS[event.error];
            if (!message) return; // "no-speech" e "aborted": quem decide parar é o timer de silêncio
            setStatus(message, true);
            stopListening(true);
        };
        rec.onend = () => {
            if (recognition !== rec) return;
            // Ainda dentro dos 15 s: o navegador parou por conta própria, então a escuta recomeça.
            done = [done, session].filter(Boolean).join(" ");
            try {
                startSession();
            } catch {
                stopListening(true);
            }
        };

        rec.start();
        recognition = rec;
    };

    try {
        startSession();
    } catch {
        setStatus("Não foi possível iniciar o microfone.", true);
        return;
    }
    setListening(true);
    setStatus("");
    armSilenceTimer();
    input.focus();
};

if (micButton && SpeechRecognitionCtor) {
    micButton.hidden = false;
    micButton.addEventListener("click", () => (listening ? stopListening() : startListening()));
    // Enviar (botão ou Enter) com o microfone aberto: para de ouvir e envia o que está no campo.
    form?.addEventListener("submit", () => stopListening(true), { capture: true });
}

document.querySelectorAll("[data-example]").forEach((button) => {
    button.addEventListener("click", () => {
        if (!input) return;
        stopListening(true);
        input.value = button.getAttribute("data-example") || "";
        submitQuestion(input.value);
    });
});

// Citação [L1]: rola até a fonte dentro da conversa, sem mexer no endereço da página.
thread?.addEventListener("click", (event) => {
    const cite = event.target instanceof Element ? event.target.closest(".law-cite") : null;
    if (!cite) return;
    event.preventDefault();
    const target = document.getElementById(cite.getAttribute("data-cite") || "");
    if (!target) return;
    target.scrollIntoView({ block: "nearest", behavior: reducedMotion.matches ? "auto" : "smooth" });
    target.classList.remove("is-hit");
    void target.offsetWidth;
    target.classList.add("is-hit");
});

chat?.querySelector(".bob-chat-close")?.addEventListener("click", () => {
    closeChat();
    input?.focus();
});
document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && chatOpen) closeChat();
});
