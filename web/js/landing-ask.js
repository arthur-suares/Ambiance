// Pergunta feita na landing.
// - Só legislação: a resposta abre aqui mesmo, num painel lateral.
// - Dados, território ou cadeias (gera mapa/gráfico): a consulta roda aqui, com um aviso de
//   "processando"; quando a resposta chega, ela fica no sessionStorage ("ambiance:prefetch") e
//   o mergulho leva ao globo da plataforma, que recebe a pergunta por ?q= e usa essa resposta
//   em vez de consultar de novo.
// A regra de decisão é a mesma do globo (front-v2/src/api/ambianceClient.ts → detectAskMode).

const LAW_TERMS = /\b(lei|leis|artigo|artigos|c[oó]digo florestal|app|reserva legal|car|embargo|ibama|icmbio|multa|infra[cç][aã]o|crime ambiental|decreto|resolu[cç][aã]o|conama|constitui[cç][aã]o|legisla[cç][aã]o|prodes|jur[ií]dic|norma)\b/i;
const DATA_TERMS = /\b(soja|bovino|bovinos|rebanho|gado|abate|desmatamento|deter|emiss[oõ]es|seeg|exporta[cç]|trase|comex|hectare|ha|tonelada|munic[ií]pio|ranking|s[eé]rie|produ[cç][aã]o|sorriso|mato grosso|par[aá]|mapbiomas|foco|focos|queimada)\b/i;

const detectAskMode = (question) =>
    LAW_TERMS.test(question) && !DATA_TERMS.test(question) ? "laws" : "agro";

const form = document.querySelector("#hero-ask");
const input = document.querySelector("#hero-ask-input");
const resizeInput = () => {
    if (!(input instanceof HTMLTextAreaElement)) return;
    input.style.height = "auto";
    const maxHeight = 136;
    input.style.height = `${Math.min(input.scrollHeight, maxHeight)}px`;
    input.style.overflowY = input.scrollHeight > maxHeight ? "auto" : "hidden";
};
const panel = document.querySelector("#law-answer");
const panelQuestion = panel?.querySelector(".law-answer-question");
const panelBody = panel?.querySelector(".law-answer-body");
const panelSources = panel?.querySelector(".law-answer-sources");
const panelFoot = panel?.querySelector(".law-answer-foot");

const status = document.querySelector("#hero-ask-status");
const PREFETCH_KEY = "ambiance:prefetch";
const PROCESSING_STEPS = ["Consultando os dados…", "Cruzando as fontes…", "Montando a visualização…"];

let pending = null;
let processing = false;

const escapeHtml = (text) =>
    text.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

// Markdown mínimo da resposta: parágrafos, listas, **negrito** e citações [L1].
const renderAnswer = (text, labels) => {
    const inline = (line) =>
        escapeHtml(line)
            .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
            .replace(/\[(L\d+)\]/g, (match, label) =>
                labels.has(label) ? `<a class="law-cite" href="#src-${label}">${label}</a>` : match,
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

const renderSources = (sources) =>
    sources
        .map((source) => {
            const label = source.label ? `<span class="law-src-label">${escapeHtml(source.label)}</span>` : "";
            const article = source.artigo ? ` · art. ${escapeHtml(String(source.artigo))}` : "";
            const title = escapeHtml(source.title || "Norma");
            const url = typeof source.url === "string" && /^https?:\/\//.test(source.url) ? source.url : null;
            const name = url
                ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${title}${article}</a>`
                : `${title}${article}`;
            return `<li id="src-${escapeHtml(source.label || "")}">${label}<span>${name}</span></li>`;
        })
        .join("");

const openPanel = (question) => {
    if (!panel) return;
    panel.hidden = false;
    panel.classList.add("is-loading");
    document.body.classList.add("has-law-answer");
    panelQuestion.textContent = question;
    panelBody.innerHTML =
        '<div class="law-answer-wait"><span></span><span></span><span></span></div>' +
        "<p class=\"law-answer-status\">Consultando as leis ambientais federais…</p>";
    panelSources.innerHTML = "";
    panelFoot.textContent = "";
};

const closePanel = () => {
    pending?.abort();
    pending = null;
    if (!panel) return;
    panel.hidden = true;
    document.body.classList.remove("has-law-answer");
};

const askLaws = async (question) => {
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    openPanel(question);
    try {
        const response = await fetch("/api/ask", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ question, mode: "laws", k: 6 }),
            signal: controller.signal,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.error) throw new Error(data.error || `HTTP ${response.status}`);
        const sources = Array.isArray(data.sources) ? data.sources : [];
        const labels = new Set(sources.map((source) => source.label).filter(Boolean));
        panelBody.innerHTML = renderAnswer(data.answer || "Sem resposta.", labels);
        panelSources.innerHTML = renderSources(sources);
        panelFoot.textContent = [
            sources.length ? `${sources.length} trecho(s) de lei consultado(s)` : "",
            typeof data.seconds === "number" ? `${data.seconds.toLocaleString("pt-BR")} s` : "",
        ]
            .filter(Boolean)
            .join(" · ");
    } catch (error) {
        if (controller.signal.aborted) return;
        panelBody.innerHTML = `<p class="law-answer-error">Não foi possível responder agora: ${escapeHtml(
            error instanceof Error ? error.message : String(error),
        )}</p>`;
    } finally {
        if (pending === controller) pending = null;
        panel?.classList.remove("is-loading");
    }
};

const setStatus = (text, isError = false) => {
    if (!status) return;
    status.hidden = !text;
    status.textContent = text;
    status.classList.toggle("is-error", isError);
};

// Pergunta de dados: processa aqui na landing e só mergulha quando a resposta chegou.
const askDataThenDive = async (question) => {
    processing = true;
    closePanel();
    form?.classList.add("is-processing");
    if (input) input.readOnly = true;
    let step = 0;
    setStatus(PROCESSING_STEPS[0]);
    const ticker = window.setInterval(() => {
        step = Math.min(step + 1, PROCESSING_STEPS.length - 1);
        setStatus(PROCESSING_STEPS[step]);
    }, 2600);
    try {
        const response = await fetch("/api/ask", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ question, mode: "agro", k: 6, history: [] }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.error) throw new Error(data.error || `HTTP ${response.status}`);
        try {
            window.sessionStorage.setItem(PREFETCH_KEY, JSON.stringify({ question, at: Date.now(), response: data }));
        } catch {
            /* sem espaço no sessionStorage: o globo refaz a consulta ao abrir */
        }
    } catch (error) {
        window.clearInterval(ticker);
        processing = false;
        form?.classList.remove("is-processing");
        if (input) input.readOnly = false;
        setStatus(`Não foi possível consultar agora: ${error instanceof Error ? error.message : String(error)}`, true);
        return;
    }
    window.clearInterval(ticker);
    setStatus("");
    form?.classList.remove("is-processing");
    input?.blur();
    window.scrollTo({ top: 0, behavior: "instant" });
    form?.classList.add("is-diving");
    const href = `/globo/?q=${encodeURIComponent(question)}`;
    (window.ambianceDive || ((url) => window.location.assign(url)))(href);
};

const submitQuestion = (question) => {
    const trimmed = question.trim();
    if (!trimmed || processing) return;
    setStatus("");
    if (detectAskMode(trimmed) === "laws") {
        askLaws(trimmed);
        return;
    }
    askDataThenDive(trimmed);
};

form?.addEventListener("submit", (event) => {
    event.preventDefault();
    submitQuestion(input?.value || "");
});

input?.addEventListener("input", resizeInput);
input?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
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

document.querySelectorAll("[data-example]").forEach((button) => {
    button.addEventListener("click", () => {
        if (!input) return;
        input.value = button.getAttribute("data-example") || "";
        submitQuestion(input.value);
    });
});

panel?.querySelector(".law-answer-close")?.addEventListener("click", closePanel);
document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && panel && !panel.hidden) closePanel();
});
