"use strict";

(() => {
  const $ = id => document.getElementById(id);
  const fmtInt = new Intl.NumberFormat("pt-BR", {maximumFractionDigits: 0});
  const fmtPct = new Intl.NumberFormat("pt-BR", {maximumFractionDigits: 1});
  const fmtSec = new Intl.NumberFormat("pt-BR", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const fmtNum2 = new Intl.NumberFormat("pt-BR", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const fmtNum4 = new Intl.NumberFormat("pt-BR", {minimumFractionDigits: 4, maximumFractionDigits: 4});

  function formatUsdFixed2(v) {
    return `US$ ${fmtNum2.format(Number(v || 0))}`;
  }
  function formatUsdFixed4(v) {
    return `US$ ${fmtNum4.format(Number(v || 0))}`;
  }
  function formatUsdTotal(v) {
    const n = Number(v || 0);
    if (n === 0 || Math.abs(n) >= 0.01) return formatUsdFixed2(n);
    return formatUsdFixed4(n);
  }
  function formatUsdDetail(v) {
    const n = Number(v || 0);
    if (n === 0 || Math.abs(n) >= 0.1) return formatUsdFixed2(n);
    return formatUsdFixed4(n);
  }
  function usdFormatterFor(targetVal, detail = false) {
    const n = Math.abs(Number(targetVal || 0));
    if (n > 0 && (detail ? n < 0.1 : n < 0.01)) return formatUsdFixed4;
    return formatUsdFixed2;
  }
  const fmtTime = new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const fmtDateShort = new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

  const ROLE_COLORS = {
    system: "#7c3aed",
    user: "#0f766e",
    assistant: "#2563eb",
    tool: "#d97706",
  };
  const ROLE_LABELS = {
    system: "Instruções",
    user: "Usuário",
    assistant: "Assistente",
    tool: "Dados consultados",
  };
  const MISSING_QUESTION_LABEL = "Pergunta sem texto (registro antigo)";

  const state = {
    stats: null,
    credits: null,
    payload: null,
    dailyDays: 30,
    activeTab: "traces",
    stage: "",
    traceId: "",
    status: "all",
    loading: false,
    lastUpdated: null,
    limits: {
      stages: 10,
      traces: 10,
      sessions: 10,
      events: 10,
      problematic: 5,
    },
    drawer: {
      open: false,
      traceId: "",
      detail: null,
      selectedObsId: "",
      obsSubTab: "prompt",
      promptSearch: "",
      promptRole: "all",
      promptMsgIdx: 0,
      promptRaw: false,
    },
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgEl(tag, attrs = {}) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, String(v));
    }
    return node;
  }

  function formatTimestamp(iso) {
    if (!iso) return "—";
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return fmtTime.format(dt);
  }

  function formatDateShort(iso) {
    if (!iso) return "—";
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return fmtDateShort.format(dt);
  }

  function formatRelativeDate(iso) {
    if (!iso) return "—";
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return String(iso);
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dateStart = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
    const diffDays = Math.round((todayStart - dateStart) / 86400000);
    const hhmm = dt.toLocaleTimeString("pt-BR", {hour: "2-digit", minute: "2-digit"});
    if (diffDays === 0) return `hoje ${hhmm}`;
    if (diffDays === 1) return `ontem ${hhmm}`;
    const dd = String(dt.getDate()).padStart(2, "0");
    const mm = String(dt.getMonth() + 1).padStart(2, "0");
    return `${dd}/${mm}`;
  }

  function formatTokens(val) {
    return fmtInt.format(Number(val || 0));
  }

  function formatDurationMs(ms, secFallback = 0) {
    if (ms !== undefined && ms !== null && Number.isFinite(Number(ms))) {
      const numericMs = Number(ms);
      if (numericMs < 1000) return `${Math.round(numericMs)} ms`;
      return `${fmtSec.format(numericMs / 1000)} s`;
    }
    const s = Number(secFallback || 0);
    if (s > 0 && s < 1) return `${Math.round(s * 1000)} ms`;
    return `${fmtSec.format(s)} s`;
  }

  function formatJson(value) {
    if (value === null || value === undefined) return "—";
    if (typeof value === "string") return value;
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }

  function humanizeStage(stage) {
    const raw = String(stage || "").trim();
    if (!raw || raw === "untagged") return "Outras etapas";
    if (raw === "agro_chat.synthesis_fallback") return "Chat · Resumo final";
    if (raw === "agro_chat.fallback_answer") return "Chat · Resposta de reserva";
    let m = raw.match(/^agro_chat\.loop\.turn_(\d+)$/);
    if (m) return `Chat · Consulta ${m[1]}`;
    if (raw === "dashboard.orchestrator.plan") return "Painel · Planejamento";
    if (raw === "dashboard.orchestrator.propose_spec") return "Painel · Montagem dos gráficos";
    if (raw === "dashboard.reviewer.review_spec") return "Painel · Revisão";
    if (raw === "dashboard.studio.propose_spec") return "Painel rápido · Montagem";
    m = raw.match(/^dashboard\.orchestrator\.revise_(\d+)$/);
    if (m) return `Painel · Ajuste ${m[1]}`;
    m = raw.match(/^dashboard\.data_agent\.turn_(\d+)$/);
    if (m) return `Painel · Busca de dados ${m[1]}`;
    m = raw.match(/^agent\.loop\.turn_(\d+)$/);
    if (m) return `Assistente · Passo ${m[1]}`;
    if (raw === "rag.answer") return "Leis · Resposta jurídica";
    if (raw === "map_chat.ask_map") return "Mapa · Consulta";
    if (raw === "ask_cache_hit") return "Resposta do cache";
    if (raw === "dashboard_cache_hit") return "Painel do cache";
    if (raw === "ask_replay_hit") return "Resposta gravada";
    if (raw === "tool:query_agro_sql") return "Consulta à base de dados";
    if (raw === "tool:search_laws") return "Busca nas leis";
    if (raw === "tool:set_map_view") return "Ajuste do mapa";
    if (raw.startsWith("tool:")) return `Ferramenta · ${raw.slice(5)}`;
    return raw;
  }

  function humanizeRouteName(name, route) {
    const key = String(name || route || "").trim();
    if (!key || key === "ambiance-llm") return "Perguntas avulsas";
    if (key === "chatbot-request" || key === "POST /api/ask") return "Chat";
    if (key === "pergunta-legislacao") return "Leis";
    if (key === "mapa-soja") return "Mapa";
    if (key === "painel-dashboard" || key === "POST /api/dashboard") return "Painel";
    if (key === "POST /api/chat") return "Conversa";
    return key;
  }

  function resolveArea(partOrName, route = "", stage = "") {
    const joined = `${partOrName || ""} ${route || ""} ${stage || ""}`.toLowerCase();
    if (
      joined.includes("dashboard") ||
      joined.includes("painel")
    ) {
      return {key: "dashboard", label: "Painel", hue: "#0f766e"};
    }
    if (
      joined.includes("legislacao") ||
      joined.includes("rag.") ||
      joined.includes("law") ||
      joined.includes("leis") ||
      joined.includes("jurid")
    ) {
      return {key: "laws", label: "Leis", hue: "#b07219"};
    }
    if (joined.includes("mapa")) {
      return {key: "map", label: "Mapa", hue: "#2f6f4e"};
    }
    if (
      joined.includes("chat") ||
      joined.includes("/api/ask") ||
      joined.includes("ask_") ||
      joined.includes("agent.")
    ) {
      return {key: "chat", label: "Chat", hue: "#165b3a"};
    }
    return {key: "other", label: "Outros", hue: "#546c5c"};
  }

  function splitStageDisplay(stage) {
    const full = humanizeStage(stage);
    const area = resolveArea("", "", stage);
    const dotIdx = full.indexOf(" · ");
    const stageLabel = dotIdx > 0 ? full.slice(dotIdx + 3) : full;
    return {area, stageLabel};
  }

  function owAreaChip(partOrName, route = "", stage = "") {
    const area = resolveArea(partOrName, route, stage);
    const chip = owChip(area.hue, [area.label]);
    chip.classList.add("ow-area-chip");
    return chip;
  }

  function isReplayedRecord(obj) {
    if (!obj || typeof obj !== "object") return false;
    if (obj.replayed || obj.replay) return true;
    if (obj.stage === "ask_replay_hit") return true;
    return Array.isArray(obj.stages) && obj.stages.includes("ask_replay_hit");
  }

  function isCachedRecord(obj) {
    if (!obj || typeof obj !== "object") return false;
    if (obj.cached_response || obj.cached) return true;
    if (obj.stage === "ask_cache_hit" || obj.stage === "dashboard_cache_hit") return true;
    return Array.isArray(obj.stages) && obj.stages.some(
      s => s === "ask_cache_hit" || s === "dashboard_cache_hit"
    );
  }

  function noAiBadgeLabel(replayed, cached) {
    if (replayed && !cached) return "Gravada (sem IA)";
    if (cached && !replayed) return "Cache (sem IA)";
    return replayed ? "Gravada (sem IA)" : "Cache (sem IA)";
  }

  function originalCostNote(obj) {
    const oc = Number(obj?.original_cost_usd || 0);
    return oc > 0 ? `custo original ${formatUsdDetail(oc)}` : "";
  }

  function copyButton(getText, label = "Copiar") {
    const btn = el("button", "monitor-btn monitor-btn-sm", label);
    btn.type = "button";
    btn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(String(getText() || ""));
        btn.textContent = "Copiado ✓";
        setTimeout(() => { btn.textContent = label; }, 1400);
      } catch {
        btn.textContent = "Erro";
        setTimeout(() => { btn.textContent = label; }, 1400);
      }
    });
    return btn;
  }

  function langfuseTraceUrl(summary, traceId) {
    const base = (summary?.langfuse_url || "").trim().replace(/\/+$/, "");
    if (!base || !traceId || traceId === "(sem-trace)") return "";
    const project = encodeURIComponent((summary?.langfuse_project_id || "ambiance-agro").trim() || "ambiance-agro");
    return `${base}/project/${project}/traces/${encodeURIComponent(traceId)}`;
  }

  function langfuseProjectUrl(summary) {
    const base = (summary?.langfuse_url || "").trim().replace(/\/+$/, "");
    if (!base) return "";
    const project = encodeURIComponent((summary?.langfuse_project_id || "ambiance-agro").trim() || "ambiance-agro");
    return `${base}/project/${project}/traces`;
  }

  function buildTable(headers, rows, emptyText, tableClass = "") {
    if (!rows.length) {
      return el("p", "monitor-empty", emptyText);
    }
    const table = el("table", tableClass ? `monitor-table ${tableClass}` : "monitor-table");
    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    for (const h of headers) {
      const th = el("th", h.num ? "num" : "", h.label);
      if (h.className) th.classList.add(h.className);
      headRow.append(th);
    }
    thead.append(headRow);
    const tbody = document.createElement("tbody");
    for (const row of rows) tbody.append(row);
    table.append(thead, tbody);
    return table;
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll(".monitor-tab[data-monitor-tab]").forEach(btn => {
      const on = btn.dataset.monitorTab === tabName;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-selected", String(on));
    });
    $("monitor-tab-traces").hidden = tabName !== "traces";
    $("monitor-tab-sessions").hidden = tabName !== "sessions";
    $("monitor-tab-generations").hidden = tabName !== "generations";
  }

  const owState = {
    statsSig: "",
    creditsSig: "",
    creditsLastVal: 0,
    eventsSig: "",
    histSig: "",
    tablesSig: "",
    stagesMetric: "Custo",
    histMetric: "Custo",
    histHover: null,
    histLastVal: 0,
    histLastMetric: "Custo",
    tuRange: "14D",
    tuOff: [],
    tuHover: null,
    tuLastNum: 0,
    rpPeriod: "30D",
    rpHover: null,
    rpLastVal: 0,
    rpRevealPeriod: "",
    umFlip: {},
    grFocus: null,
    grPinned: null,
    grLastPct: 0,
    grDrawn: false,
    ahPinging: null,
    ahLastUp: 100,
    rafs: new WeakMap(),
  };

  const OW_LIGHT = {
    hi: "#ffffff",
    lo: "#f4f3ef",
    fg: "#151514",
    fg2: "#5f5e59",
    fg3: "#94928b",
    hair: "rgba(20,18,10,0.08)",
    tick: "rgba(20,18,10,0.14)",
    well: "rgba(20,18,10,0.045)",
    sel: "#ffffff",
    up: "#165b3a",
    down: "#e04a1c",
    amber: "#d98a18",
  };

  const OW_ICONS = {
    coins: "M184,89.57V84c0-25.08-37.83-44-88-44S8,58.92,8,84v40c0,20.89,26.25,37.49,64,42.46V172c0,25.08,37.83,44,88,44s88-18.92,88-44V132C248,111.3,222.58,94.68,184,89.57ZM56,146.87C36.41,141.4,24,132.39,24,124V109.93c8.16,5.78,19.09,10.44,32,13.57Zm80-23.37c12.91-3.13,23.84-7.79,32-13.57V124c0,8.39-12.41,17.4-32,22.87Zm-16,71.37C100.41,189.4,88,180.39,88,172v-4.17c2.63.1,5.29.17,8,.17,3.88,0,7.67-.13,11.39-.35A121.92,121.92,0,0,0,120,171.41Zm0-44.62A163,163,0,0,1,96,152a163,163,0,0,1-24-1.75V126.46A183.74,183.74,0,0,0,96,128a183.74,183.74,0,0,0,24-1.54Zm64,48a165.45,165.45,0,0,1-48,0V174.4a179.48,179.48,0,0,0,24,1.6,183.74,183.74,0,0,0,24-1.54ZM232,172c0,8.39-12.41,17.4-32,22.87V171.5c12.91-3.13,23.84-7.79,32-13.57Z",
    gauge: "M240,152v24a16,16,0,0,1-16,16H115.93a4,4,0,0,1-3.24-6.35L174.27,101a8.21,8.21,0,0,0-1.37-11.3,8,8,0,0,0-11.37,1.61l-72,99.06A4,4,0,0,1,86.25,192H32a16,16,0,0,1-16-16V153.13c0-1.79,0-3.57.13-5.33a4,4,0,0,1,4-3.8H48a8,8,0,0,0,8-8.53A8.17,8.17,0,0,0,47.73,128H23.92a4,4,0,0,1-3.87-5c12-43.84,49.66-77.13,95.52-82.28a4,4,0,0,1,4.43,4V72a8,8,0,0,0,8.53,8A8.17,8.17,0,0,0,136,71.73V44.67a4,4,0,0,1,4.43-4A112.18,112.18,0,0,1,236.23,123a4,4,0,0,1-3.88,5H208.27a8.17,8.17,0,0,0-8.25,7.47,8,8,0,0,0,8,8.53h27.92a4,4,0,0,1,4,3.86C240,149.23,240,150.61,240,152Z",
    seats: "M164.47,195.63a8,8,0,0,1-6.7,12.37H10.23a8,8,0,0,1-6.7-12.37,95.83,95.83,0,0,1,47.22-37.71,60,60,0,1,1,66.5,0A95.83,95.83,0,0,1,164.47,195.63Zm87.91-.15a95.87,95.87,0,0,0-47.13-37.56A60,60,0,0,0,144.7,54.59a4,4,0,0,0-1.33,6A75.83,75.83,0,0,1,147,150.53a4,4,0,0,0,1.07,5.53,112.32,112.32,0,0,1,29.85,30.83,23.92,23.92,0,0,1,3.65,16.47,4,4,0,0,0,3.95,4.64h60.3a8,8,0,0,0,7.73-5.93A8.22,8.22,0,0,0,252.38,195.48Z",
    bolt: "M213.85,125.46l-112,120a8,8,0,0,1-13.69-7l14.66-73.33L45.19,143.49a8,8,0,0,1-3-13l112-120a8,8,0,0,1,13.69,7L153.18,90.9l57.63,21.61a8,8,0,0,1,3,12.95Z",
    api: "M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40ZM88,155.84c.29,14.26.41,20.16,16,20.16a8,8,0,0,1,0,16c-31.27,0-31.72-22.43-32-35.84C71.71,141.9,71.59,136,56,136a8,8,0,0,1,0-16c15.59,0,15.71-5.9,16-20.16C72.28,86.43,72.73,64,104,64a8,8,0,0,1,0,16c-15.59,0-15.71,5.9-16,20.16-.17,8.31-.41,20.09-8,27.84C87.59,135.75,87.83,147.53,88,155.84ZM200,136c-15.59,0-15.71,5.9-16,20.16-.28,13.41-.73,35.84-32,35.84a8,8,0,0,1,0-16c15.59,0,15.71-5.9,16-20.16.17-8.31.41-20.09,8-27.84-7.6-7.75-7.84-19.53-8-27.84C167.71,85.9,167.59,80,152,80a8,8,0,0,1,0-16c31.27,0,31.72,22.43,32,35.84.29,14.26.41,20.16,16,20.16a8,8,0,0,1,0,16Z",
    coin: "M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm12,152h-4v8a8,8,0,0,1-16,0v-8H104a8,8,0,0,1,0-16h36a12,12,0,0,0,0-24H116a28,28,0,0,1,0-56h4V72a8,8,0,0,1,16,0v8h16a8,8,0,0,1,0,16H116a12,12,0,0,0,0,24h24a28,28,0,0,1,0,56Z",
    trendUp: "M244,56v64a12,12,0,0,1-24,0V85l-75.51,75.52a12,12,0,0,1-17,0L96,129,32.49,192.49a12,12,0,0,1-17-17l72-72a12,12,0,0,1,17,0L136,135l67-67H168a12,12,0,0,1,0-24h64A12,12,0,0,1,244,56Z",
    trendDown: "M244,128v64a12,12,0,0,1-12,12H168a12,12,0,0,1,0-24h35l-67-67-31.51,31.52a12,12,0,0,1-17,0l-72-72a12,12,0,0,1,17-17L96,119l31.51-31.52a12,12,0,0,1,17,0L220,163V128a12,12,0,0,1,24,0Z",
    pulse: "M240,102c0,70-103.79,126.66-108.21,129a8,8,0,0,1-7.58,0c-3.35-1.8-63.55-34.69-92.68-80.89A4,4,0,0,1,34.92,144H72a8,8,0,0,0,6.66-3.56l9.34-14,25.34,38a8,8,0,0,0,9.16,3.16,8.23,8.23,0,0,0,4.28-3.34L140.28,144H160a8,8,0,0,0,8-8.53,8.18,8.18,0,0,0-8.25-7.47H136a8,8,0,0,0-6.66,3.56l-9.34,14-25.34-38a8,8,0,0,0-9.17-3.16,8.25,8.25,0,0,0-4.27,3.34L67.72,128H23.53a4,4,0,0,1-3.83-2.81A76.93,76.93,0,0,1,16,102,62.07,62.07,0,0,1,78,40c20.65,0,38.73,8.88,50,23.89C139.27,48.88,157.35,40,178,40A62.07,62.07,0,0,1,240,102Z",
    ping: "M244,56v48a12,12,0,0,1-12,12H184a12,12,0,1,1,0-24H201.1l-19-17.38c-.13-.12-.26-.24-.38-.37A76,76,0,1,0,127,204h1a75.53,75.53,0,0,0,52.15-20.72,12,12,0,0,1,16.49,17.45A99.45,99.45,0,0,1,128,228h-1.37A100,100,0,1,1,198.51,57.06L220,76.72V56a12,12,0,0,1,24,0Z",
    target: "M221.87,83.16A104.1,104.1,0,1,1,195.67,49l22.67-22.68a8,8,0,0,1,11.32,11.32L167.6,99.71h0l-37.71,37.71-23.95,23.95a40,40,0,0,0,62-35.67,8,8,0,1,1,16-.9,56,56,0,0,1-95.5,42.79h0a56,56,0,0,1,73.13-84.43L184.3,60.39a87.88,87.88,0,1,0,23.13,29.67,8,8,0,0,1,14.44-6.9Z",
    check: "M232.49,80.49l-128,128a12,12,0,0,1-17,0l-56-56a12,12,0,1,1,17-17L96,183,215.51,63.51a12,12,0,0,1,17,17Z",
    layers: "M230.91,172A8,8,0,0,1,228,182.91l-96,56a8,8,0,0,1-8.06,0l-96-56A8,8,0,0,1,36,169.09l92,53.65,92-53.65A8,8,0,0,1,230.91,172ZM220,121.09l-92,53.65L36,121.09A8,8,0,0,0,28,134.91l96,56a8,8,0,0,0,8.06,0l96-56A8,8,0,1,0,220,121.09ZM24,80a8,8,0,0,1,4-6.91l96-56a8,8,0,0,1,8.06,0l96,56a8,8,0,0,1,0,13.82l-96,56a8,8,0,0,1-8.06,0l-96-56A8,8,0,0,1,24,80Zm23.88,0L128,126.74,208.12,80,128,33.26Z",
    list: "M88,64a8,8,0,0,1,8-8H216a8,8,0,0,1,0,16H96A8,8,0,0,1,88,64Zm128,56H96a8,8,0,0,0,0,16H216a8,8,0,0,0,0-16Zm0,64H96a8,8,0,0,0,0,16H216a8,8,0,0,0,0-16ZM44,52A12,12,0,1,0,56,64,12,12,0,0,0,44,52Zm0,64a12,12,0,1,0,12,12A12,12,0,0,0,44,116Zm0,64a12,12,0,1,0,12,12A12,12,0,0,0,44,180Z",
    chats: "M169.57,72.59A80,80,0,0,0,32.73,149.84l-8.1,28.34a16,16,0,0,0,19.19,19.19l28.34-8.1a80.13,80.13,0,0,0,19.65,7.39,72,72,0,0,0,104,28.62l23.51,6.71a16,16,0,0,0,19.19-19.19l-6.71-23.51A72,72,0,0,0,169.57,72.59ZM75.1,173.45a8,8,0,0,0-5.86.08l-28.42,8.12,8.12-28.42a8,8,0,0,0,.08-5.86A64,64,0,1,1,168,128,64.07,64.07,0,0,1,75.1,173.45Z",
  };

  const owMix = (c, pct, base = "transparent") => `color-mix(in oklab, ${c} ${pct}%, ${base})`;
  const owInk = c => owMix(c, 72, "#000");

  function owIcon(d, size = 20, color = "currentColor") {
    const svg = svgEl("svg", {
      width: size,
      height: size,
      viewBox: "0 0 256 256",
      fill: color,
      "aria-hidden": "true",
    });
    svg.style.flex = "none";
    svg.style.display = "block";
    svg.append(svgEl("path", {d}));
    return svg;
  }

  function owPlate(hue, glow = 0.2, sizeClass = "ow-plate-wide") {
    const plate = el("div", `ow-plate ${sizeClass}`);
    plate.setAttribute("data-ow-theme", "light");
    plate.style.setProperty("--ow-hue", hue);
    const glowDiv = el("div", "ow-glow");
    glowDiv.setAttribute("aria-hidden", "true");
    glowDiv.style.opacity = String(glow);
    plate.append(glowDiv);
    return {plate, glowDiv};
  }

  function owHead(hue, iconPath, title, rightNode) {
    const head = el("div", "ow-head");
    const titleSpan = el("span", "ow-head-title", title);
    head.append(owIcon(iconPath, 20, owInk(hue)), titleSpan);
    if (rightNode) {
      const right = el("div", "ow-head-right");
      right.append(rightNode);
      head.append(right);
    }
    return head;
  }

  function owSegmented(options, value, onChange, ariaLabel) {
    const grp = el("div", "ow-seg");
    grp.setAttribute("role", "radiogroup");
    grp.setAttribute("aria-label", ariaLabel);
    for (const opt of options) {
      const btn = el("button", "", opt);
      btn.type = "button";
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(opt === value));
      btn.addEventListener("click", () => {
        if (opt !== value) onChange(opt);
      });
      grp.append(btn);
    }
    return grp;
  }

  function owChip(hue, children) {
    const chip = el("span", "ow-chip");
    chip.style.color = owInk(hue);
    chip.style.backgroundColor = owMix(hue, 12);
    chip.style.boxShadow = `inset 0 0 0 1px ${owMix(hue, 24)}`;
    for (const child of children) {
      if (typeof child === "string") chip.append(document.createTextNode(child));
      else if (child) chip.append(child);
    }
    return chip;
  }

  function owTrack(hue, value, marker = null, height = 8) {
    const clamp = v => Math.max(0, Math.min(1, Number(v) || 0));
    const track = el("div", "ow-track");
    track.style.height = `${height}px`;
    const fill = el("div", "ow-track-fill");
    fill.style.width = `${clamp(value) * 100}%`;
    fill.style.backgroundImage = `linear-gradient(90deg, ${owMix(hue, 55, OW_LIGHT.lo)}, ${hue})`;
    fill.style.boxShadow = `0 0 18px -3px ${owMix(hue, 75)}`;
    track.append(fill);
    if (marker !== null && marker !== undefined) {
      const mk = el("div", "ow-track-marker");
      mk.style.left = `calc(${clamp(marker) * 100}% - 1px)`;
      track.append(mk);
    }
    return track;
  }

  function tweenNumber(node, from, to, ms, formatFn, onDone) {
    const prevRaf = owState.rafs.get(node);
    if (prevRaf) cancelAnimationFrame(prevRaf);
    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || Math.abs(to - from) < 1e-9 || ms <= 0) {
      node.textContent = formatFn(to);
      if (onDone) onDone(to);
      return;
    }
    const t0 = performance.now();
    const step = now => {
      const p = Math.min(1, (now - t0) / ms);
      const e = 1 - Math.pow(1 - p, 3);
      const cur = from + (to - from) * e;
      node.textContent = formatFn(cur);
      if (p < 1) {
        owState.rafs.set(node, requestAnimationFrame(step));
      } else {
        owState.rafs.delete(node);
        node.textContent = formatFn(to);
        if (onDone) onDone(to);
      }
    };
    owState.rafs.set(node, requestAnimationFrame(step));
  }

  const PT_MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  function formatDayPt(dayObj, isLast) {
    if (isLast) return "Hoje";
    if (dayObj?.date) {
      const parts = String(dayObj.date).split("-");
      if (parts.length === 3) {
        const m = Number(parts[1]) - 1;
        const d = Number(parts[2]);
        if (m >= 0 && m < 12 && d > 0) return `${d} ${PT_MONTHS[m]}`;
      }
    }
    return dayObj?.label || "—";
  }

  function formatHistAxisTime(iso, sameDay) {
    if (!iso) return "—";
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return "—";
    if (sameDay) {
      return dt.toLocaleTimeString("pt-BR", {hour: "2-digit", minute: "2-digit"});
    }
    return dt.toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).replace(",", "");
  }

  function truncateText(text, max = 38) {
    const s = String(text || "").trim();
    if (s.length <= max) return s;
    return `${s.slice(0, max - 1).trimEnd()}…`;
  }

  function smoothCurve(pts, minY, maxY) {
    const clampY = y => Math.max(minY, Math.min(maxY, y));
    return pts.reduce((d, p, i, a) => {
      if (i === 0) return `M${p[0]},${p[1]}`;
      const p0 = a[i - 2] ?? a[i - 1];
      const p1 = a[i - 1];
      const p3 = a[i + 1] ?? p;
      const c1x = p1[0] + (p[0] - p0[0]) / 6;
      const c1y = clampY(p1[1] + (p[1] - p0[1]) / 6);
      const c2x = p[0] - (p3[0] - p1[0]) / 6;
      const c2y = clampY(p[1] - (p3[1] - p1[1]) / 6);
      return `${d} C${c1x},${c1y} ${c2x},${c2y} ${p[0]},${p[1]}`;
    }, "");
  }

  // ---------------- 1. TokenUsage -> Perguntas por dia ----------------

  function renderOwTokenUsage(stats) {
    const host = $("ow-token-usage");
    if (!host) return;
    const accent = "#165b3a";
    const tints = [100, 48];
    const daysMap = {"7D": 7, "14D": 14, "30D": 30};
    const range = owState.tuRange;
    const allDays = stats?.daily || [];
    const slice = allDays.slice(-daysMap[range]);

    const seriesMeta = [
      {name: "Com IA", key: "ai"},
      {name: "Sem gastar IA", key: "saved"},
    ];
    const rows = slice.map(d => {
      const q = Math.max(0, Number(d.questions || 0));
      const sv = Math.min(q, Math.max(0, Number(d.saved_count || 0)));
      return [q - sv, sv];
    });
    const shown = rows.map(r => r.map((v, m) => (owState.tuOff.includes(m) ? 0 : v)));
    const rowSum = r => r.reduce((a, b) => a + b, 0);
    const peak = Math.max(1, ...shown.map(rowSum));

    const h = owState.tuHover !== null && owState.tuHover < slice.length ? owState.tuHover : null;
    const totalShown = shown.reduce((a, r) => a + rowSum(r), 0);
    const totalCostRange = slice.reduce((a, d) => a + Number(d.cost_usd || 0), 0);
    const shownCount = h !== null ? rowSum(shown[h]) : totalShown;
    const shownCost = h !== null ? Number(slice[h]?.cost_usd || 0) : totalCostRange;
    const cr = stats?.cache_replay || {};
    const savedRatio = cr.total_questions > 0 ? cr.saved_count / cr.total_questions : 0;

    const {plate, glowDiv} = owPlate(accent, h !== null ? 0.28 : 0.2, "ow-plate-wide");
    const seg = owSegmented(["7D", "14D", "30D"], range, next => {
      owState.tuRange = next;
      owState.tuHover = null;
      renderOwTokenUsage(state.stats);
    }, "Período");
    plate.append(owHead(accent, OW_ICONS.coins, "Perguntas por dia", seg));

    const labelEl = el("div", "ow-label", h !== null ? formatDayPt(slice[h], h === slice.length - 1) : `Últimos ${slice.length || daysMap[range]} dias`);
    labelEl.style.color = OW_LIGHT.fg3;
    labelEl.style.marginTop = "18px";
    labelEl.style.fontVariantNumeric = "tabular-nums";
    plate.append(labelEl);

    const statusRow = document.createElement("div");
    statusRow.setAttribute("role", "status");
    statusRow.style.cssText = "display:flex;align-items:baseline;column-gap:10px;row-gap:4px;margin-top:8px;flex-wrap:wrap;";
    const numSpan = el("span", "ow-num", fmtInt.format(shownCount));
    numSpan.style.fontSize = "52px";
    const unitSpan = el("span", "", shownCount === 1 ? "pergunta" : "perguntas");
    unitSpan.style.cssText = `font-size:14px;font-weight:500;color:${OW_LIGHT.fg2};`;
    const costSpan = el("span", "", `· ${formatUsdTotal(shownCost)}`);
    costSpan.style.cssText = `font-size:14px;font-weight:600;color:${OW_LIGHT.fg};font-variant-numeric:tabular-nums;`;
    statusRow.append(numSpan, unitSpan, costSpan);
    plate.append(statusRow);

    tweenNumber(numSpan, owState.tuLastNum, shownCount, h !== null ? 240 : 550, v => fmtInt.format(Math.round(v)), v => {
      owState.tuLastNum = v;
    });

    const chart = el("div", "ow-tu-chart");
    chart.tabIndex = slice.length ? 0 : -1;
    chart.setAttribute("role", "group");
    chart.setAttribute("aria-label", "Perguntas por dia. Use as setas esquerda e direita para ler cada dia.");
    chart.style.cssText = `position:relative;display:flex;align-items:flex-end;gap:${slice.length > 14 ? 3 : 6}px;height:132px;margin-top:20px;outline:none;`;

    const barCols = [];
    const barSegs = [];
    const legendReadouts = [];

    const applyHover = nextIdx => {
      owState.tuHover = nextIdx;
      const active = nextIdx !== null && nextIdx < slice.length ? nextIdx : null;
      glowDiv.style.opacity = String(active !== null ? 0.28 : 0.2);
      labelEl.textContent = active !== null
        ? formatDayPt(slice[active], active === slice.length - 1)
        : `Últimos ${slice.length || daysMap[range]} dias`;
      const targetN = active !== null ? rowSum(shown[active]) : totalShown;
      const targetC = active !== null ? Number(slice[active]?.cost_usd || 0) : totalCostRange;
      unitSpan.textContent = targetN === 1 ? "pergunta" : "perguntas";
      costSpan.textContent = `· ${formatUsdTotal(targetC)}`;
      tweenNumber(numSpan, owState.tuLastNum, targetN, 220, v => fmtInt.format(Math.round(v)), v => {
        owState.tuLastNum = v;
      });
      barSegs.forEach((segs, idx) => {
        const lit = active === null || active === idx;
        segs.forEach(({node, isTop}) => {
          node.style.opacity = lit ? "1" : "0.32";
          node.style.boxShadow = active === idx && isTop ? `0 -6px 16px -6px ${owMix(accent, 80)}` : "none";
        });
      });
      legendReadouts.forEach((node, m) => {
        const val = active !== null
          ? rows[active][m]
          : rows.reduce((acc, r) => acc + r[m], 0);
        node.textContent = fmtInt.format(val);
      });
    };

    if (!slice.length) {
      const empty = el("div", "", "Ainda sem uso neste período");
      empty.style.cssText = `position:absolute;inset:0;display:grid;place-items:center;font-size:13px;color:${OW_LIGHT.fg3};`;
      chart.append(empty);
    } else {
      shown.forEach((r, i) => {
        const t = rowSum(r);
        const lit = h === null || h === i;
        let topMost = -1;
        r.forEach((v, m) => { if (v > 0) topMost = m; });
        const col = document.createElement("div");
        col.setAttribute("data-ow-hover", "off");
        col.style.cssText = "flex:1;height:100%;display:flex;flex-direction:column-reverse;gap:1px;cursor:default;";
        col.addEventListener("pointerenter", () => applyHover(i));
        const segNodes = [];
        r.forEach((v, m) => {
          if (v > 0) {
            const segEl = document.createElement("span");
            const isTop = m === topMost;
            segEl.style.cssText = `height:${(v / peak) * 100}%;min-height:2px;border-radius:${isTop ? "4px 4px 1px 1px" : "1px"};background-color:${owMix(accent, tints[m], OW_LIGHT.lo)};opacity:${lit ? 1 : 0.32};box-shadow:${h === i && isTop ? `0 -6px 16px -6px ${owMix(accent, 80)}` : "none"};transition:height .8s cubic-bezier(.2,.8,.2,1),opacity .2s;`;
            col.append(segEl);
            segNodes.push({node: segEl, isTop});
          }
        });
        if (t === 0) {
          const zero = document.createElement("span");
          zero.style.cssText = `height:2px;border-radius:1px;background-color:${OW_LIGHT.tick};`;
          col.append(zero);
        }
        barCols.push(col);
        barSegs.push(segNodes);
        chart.append(col);
      });
    }

    chart.addEventListener("pointerleave", () => applyHover(null));
    chart.addEventListener("blur", () => applyHover(null));
    chart.addEventListener("keydown", e => {
      if (!slice.length) return;
      if (e.key === "Escape") { applyHover(null); return; }
      if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        applyHover(e.key === "Home" ? 0 : slice.length - 1);
        return;
      }
      const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      const cur = owState.tuHover;
      const next = Math.max(0, Math.min(slice.length - 1, (cur ?? slice.length - 1) + (cur === null ? 0 : d)));
      applyHover(next);
    });
    plate.append(chart);

    const ruler = document.createElement("div");
    ruler.setAttribute("aria-hidden", "true");
    ruler.style.cssText = `height:8px;margin-top:8px;border-radius:99px;background-image:repeating-linear-gradient(90deg,${OW_LIGHT.tick} 0 2px,transparent 2px 6px);`;
    plate.append(ruler);

    const datesRow = document.createElement("div");
    datesRow.setAttribute("aria-hidden", "true");
    datesRow.style.cssText = `display:flex;justify-content:space-between;margin-top:6px;font-size:11px;color:${OW_LIGHT.fg3};font-variant-numeric:tabular-nums;`;
    if (slice.length > 0) {
      const midIdx = Math.floor((slice.length - 1) / 2);
      datesRow.append(
        el("span", "", formatDayPt(slice[0], false)),
        el("span", "", formatDayPt(slice[midIdx], false)),
        el("span", "", formatDayPt(slice[slice.length - 1], true))
      );
    }
    plate.append(datesRow);

    const legend = document.createElement("div");
    legend.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;margin-top:16px;";
    seriesMeta.forEach((md, m) => {
      const on = !owState.tuOff.includes(m);
      const btn = el("button", "ow-tu-btn");
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(on));
      btn.style.cssText = `display:inline-flex;align-items:center;gap:7px;height:30px;padding:0 12px 0 10px;border:0;border-radius:999px;font:inherit;font-size:12px;font-weight:600;color:${on ? OW_LIGHT.fg : OW_LIGHT.fg3};background-color:${on ? OW_LIGHT.well : "transparent"};box-shadow:inset 0 0 0 1px ${OW_LIGHT.hair};transition:color .2s,background-color .2s;`;
      const sw = document.createElement("span");
      sw.setAttribute("aria-hidden", "true");
      sw.style.cssText = `width:9px;height:9px;border-radius:3px;background-color:${on ? owMix(accent, tints[m], OW_LIGHT.lo) : "transparent"};box-shadow:${on ? "none" : `inset 0 0 0 1.5px ${OW_LIGHT.tick}`};`;
      const totM = h !== null ? rows[h][m] : rows.reduce((acc, r) => acc + r[m], 0);
      const valSpan = el("span", "", fmtInt.format(totM));
      valSpan.style.cssText = `font-weight:500;color:${OW_LIGHT.fg3};font-variant-numeric:tabular-nums;`;
      legendReadouts.push(valSpan);
      btn.append(sw, document.createTextNode(md.name), valSpan);
      btn.addEventListener("click", () => {
        if (owState.tuOff.includes(m)) {
          owState.tuOff = owState.tuOff.filter(x => x !== m);
        } else if (owState.tuOff.length < seriesMeta.length - 1) {
          owState.tuOff = [...owState.tuOff, m];
        }
        renderOwTokenUsage(state.stats);
      });
      legend.append(btn);
    });
    plate.append(legend);

    // Rodapé com trilha real: % de respostas economizadas sem IA
    const foot = document.createElement("div");
    foot.style.marginTop = "20px";
    const footTop = document.createElement("div");
    footTop.style.cssText = "display:flex;align-items:baseline;justify-content:space-between;gap:10px;flex-wrap:wrap;";
    const footLbl = el("span", "ow-label", "Economia sem IA");
    footLbl.style.color = OW_LIGHT.fg3;
    const footNum = document.createElement("span");
    footNum.style.cssText = `font-size:13px;font-weight:600;font-variant-numeric:tabular-nums;color:${OW_LIGHT.fg};`;
    footNum.append(document.createTextNode(`${fmtInt.format(cr.saved_count || 0)} `));
    const footDen = el("span", "", `/ ${fmtInt.format(cr.total_questions || 0)}`);
    footDen.style.cssText = `color:${OW_LIGHT.fg3};font-weight:500;`;
    footNum.append(footDen);
    footTop.append(footLbl, footNum);

    const trackWrap = document.createElement("div");
    trackWrap.style.marginTop = "10px";
    trackWrap.append(owTrack(accent, savedRatio, null, 8));

    const footSub = el(
      "div",
      "",
      `${fmtPct.format(cr.pct || 0)}% sem gastar IA (${fmtInt.format(cr.cached_count || 0)} do cache · ${fmtInt.format(cr.replayed_count || 0)} gravadas).`
    );
    footSub.style.cssText = `margin-top:9px;font-size:12.5px;color:${OW_LIGHT.fg2};`;
    foot.append(footTop, trackWrap, footSub);
    plate.append(foot);

    host.replaceChildren(plate);
  }

  // ---------------- 2. RevenuePulse -> Custo estimado ----------------

  function renderOwRevenuePulse(stats) {
    const host = $("ow-revenue-pulse");
    if (!host) return;
    const accent = "#1f7a4d";
    const stroke = owInk(accent);
    const daysMap = {"7D": 7, "14D": 14, "30D": 30};
    const period = owState.rpPeriod;
    const allDays = stats?.daily || [];
    const slice = allDays.slice(-daysMap[period]);
    const series = slice.map(d => Number(d.cost_usd || 0));
    const ok = series.length >= 2;

    const total = series.reduce((a, b) => a + b, 0);
    const half = Math.floor(series.length / 2);
    const before = series.slice(0, half).reduce((a, b) => a + b, 0);
    const after = series.slice(-half).reduce((a, b) => a + b, 0);
    const delta = before > 0 ? ((after - before) / before) * 100 : 0;
    const costInfo = stats?.cost || {};

    const W = 520;
    const H = 140;
    const maxV = ok ? Math.max(...series) : 0;
    const minV = ok ? Math.min(...series) : 0;
    const span = maxV - minV || maxV || 1;
    const topV = maxV + span * 0.12;
    const bottomV = Math.max(0, minV - span * 0.45);
    const pts = ok
      ? series.map((v, i) => [
          (i / (series.length - 1)) * W,
          maxV === 0 ? H - 2 : H - ((v - bottomV) / (topV - bottomV || 1)) * H,
        ])
      : [];
    const lineD = ok ? smoothCurve(pts, 2, H - 1) : "";
    const areaD = ok ? `${lineD} L${W},${H} L0,${H} Z` : "";

    const h = owState.rpHover !== null && owState.rpHover < series.length ? owState.rpHover : null;
    const {plate, glowDiv} = owPlate(accent, h === null ? 0.2 : 0.32, "ow-plate-wide");
    const seg = owSegmented(["7D", "14D", "30D"], period, next => {
      owState.rpPeriod = next;
      owState.rpHover = null;
      owState.rpRevealPeriod = "";
      renderOwRevenuePulse(state.stats);
    }, "Período");
    plate.append(owHead(accent, OW_ICONS.coin, "Custo estimado", seg));

    const heroRow = document.createElement("div");
    heroRow.style.cssText = "margin-top:20px;display:flex;align-items:flex-end;gap:14px;flex-wrap:wrap;";
    const heroVal = el("div", "ow-num", formatUsdTotal(h === null ? total : series[h]));
    heroVal.style.fontSize = "52px";
    heroRow.append(heroVal);

    const chipSlot = document.createElement("div");
    chipSlot.style.marginBottom = "6px";
    if (ok && before > 0) {
      const up = delta >= 0;
      const chipHue = up ? OW_LIGHT.down : OW_LIGHT.up;
      chipSlot.append(owChip(chipHue, [
        owIcon(up ? OW_ICONS.trendUp : OW_ICONS.trendDown, 14),
        `${up ? "+" : "−"}${Math.abs(delta).toFixed(1).replace(".", ",")}%`,
      ]));
    } else if (ok) {
      chipSlot.append(owChip(accent, [`Hoje ${formatUsdTotal(costInfo.today_usd || 0)}`]));
    }
    chipSlot.hidden = h !== null;
    heroRow.append(chipSlot);
    plate.append(heroRow);

    const targetVal = h === null ? total : series[h];
    tweenNumber(heroVal, owState.rpLastVal, targetVal, h === null ? 800 : 180, usdFormatterFor(targetVal, false), v => {
      owState.rpLastVal = v;
    });

    const defaultSub = !ok
      ? "Ainda sem histórico de custo"
      : before > 0
        ? `vs os ${half} dias anteriores · Média ${formatUsdDetail(costInfo.avg_per_question_usd || 0)}/pergunta`
        : `Média ${formatUsdDetail(costInfo.avg_per_question_usd || 0)}/pergunta`;
    const subEl = el("div", "", h === null ? defaultSub : `${formatDayPt(slice[h], h === slice.length - 1)} · ${fmtInt.format(slice[h]?.questions || 0)} pergunta(s)`);
    subEl.style.cssText = `font-size:13px;color:${OW_LIGHT.fg2};margin-top:8px;min-height:18px;font-variant-numeric:tabular-nums;`;
    plate.append(subEl);

    if (ok) {
      const chartBox = el("div", "ow-rp-chart");
      chartBox.tabIndex = 0;
      chartBox.setAttribute("role", "img");
      chartBox.setAttribute("aria-label", `Custo estimado, ${period}: ${formatUsdTotal(total)}. Use as setas para ler cada dia.`);
      chartBox.style.cssText = `position:relative;margin-top:16px;flex:1;min-height:${H}px;cursor:crosshair;touch-action:pan-y;outline:none;`;

      const revealWrap = document.createElement("div");
      const shouldReveal = owState.rpRevealPeriod !== period;
      owState.rpRevealPeriod = period;
      revealWrap.style.cssText = `position:absolute;inset:0;${shouldReveal ? "animation:ow-rp-reveal 1s cubic-bezier(.3,.7,.2,1) both;" : ""}`;

      const gid = `ow-rp-grad-${period}`;
      const svg = svgEl("svg", {viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none"});
      svg.style.cssText = "width:100%;height:100%;display:block;overflow:visible;";
      const defs = svgEl("defs");
      const grad = svgEl("linearGradient", {id: gid, x1: 0, x2: 0, y1: 0, y2: 1});
      grad.append(
        svgEl("stop", {offset: "0", "stop-color": accent, "stop-opacity": "0.24"}),
        svgEl("stop", {offset: "1", "stop-color": accent, "stop-opacity": "0"})
      );
      defs.append(grad);
      svg.append(defs);
      svg.append(svgEl("path", {d: areaD, fill: `url(#${gid})`}));
      svg.append(svgEl("path", {
        d: lineD,
        fill: "none",
        stroke,
        "stroke-width": "2.4",
        "stroke-linejoin": "round",
        "vector-effect": "non-scaling-stroke",
      }));

      const guideLine = svgEl("line", {
        x1: 0,
        x2: 0,
        y1: 0,
        y2: H,
        stroke,
        "stroke-opacity": "0.45",
        "stroke-dasharray": "2 4",
        "vector-effect": "non-scaling-stroke",
      });
      guideLine.style.display = "none";
      svg.append(guideLine);
      revealWrap.append(svg);

      const dot = document.createElement("span");
      dot.style.cssText = `position:absolute;width:10px;height:10px;border-radius:99px;background-color:${stroke};transform:translate(-50%,-50%);pointer-events:none;box-shadow:0 0 0 4px ${owMix(accent, 22)},0 0 12px ${owMix(accent, 55)};display:none;`;
      chartBox.append(revealWrap, dot);
      plate.append(chartBox);

      const rulerSvg = svgEl("svg", {viewBox: `0 0 ${W} 14`, preserveAspectRatio: "none", "aria-hidden": "true"});
      rulerSvg.style.cssText = "width:100%;height:14px;display:block;margin-top:6px;";
      const rulerLines = [];
      series.forEach((_, i) => {
        const x = (i / (series.length - 1)) * W;
        const major = (series.length - 1 - i) % 7 === 0;
        const ln = svgEl("line", {
          x1: x,
          x2: x,
          y1: major ? 3 : 7,
          y2: 14,
          stroke: OW_LIGHT.tick,
          "stroke-width": "1.4",
          "stroke-linecap": "round",
          "vector-effect": "non-scaling-stroke",
        });
        rulerLines.push({ln, major});
        rulerSvg.append(ln);
      });
      plate.append(rulerSvg);

      const dates = el("div", "ow-label");
      dates.style.cssText = `display:flex;justify-content:space-between;color:${OW_LIGHT.fg3};margin-top:8px;`;
      dates.append(
        el("span", "", formatDayPt(slice[0], false)),
        el("span", "", formatDayPt(slice[half], false)),
        el("span", "", formatDayPt(slice[slice.length - 1], true))
      );
      plate.append(dates);

      const applyScrub = idx => {
        const next = idx === null ? null : Math.max(0, Math.min(series.length - 1, idx));
        owState.rpHover = next;
        glowDiv.style.opacity = String(next === null ? 0.2 : 0.32);
        chipSlot.hidden = next !== null;
        if (next === null) {
          heroVal.textContent = formatUsdTotal(total);
          owState.rpLastVal = total;
          subEl.textContent = defaultSub;
          guideLine.style.display = "none";
          dot.style.display = "none";
        } else {
          const v = series[next];
          heroVal.textContent = formatUsdTotal(v);
          owState.rpLastVal = v;
          subEl.textContent = `${formatDayPt(slice[next], next === slice.length - 1)} · ${fmtInt.format(slice[next]?.questions || 0)} pergunta(s)`;
          const [px, py] = pts[next];
          guideLine.setAttribute("x1", px);
          guideLine.setAttribute("x2", px);
          guideLine.setAttribute("y1", py);
          guideLine.style.display = "";
          dot.style.left = `${(px / W) * 100}%`;
          dot.style.top = `${(py / H) * 100}%`;
          dot.style.display = "";
        }
        rulerLines.forEach(({ln, major}, i) => {
          const on = i === next;
          ln.setAttribute("y1", on ? 0 : major ? 3 : 7);
          ln.setAttribute("stroke", on ? stroke : OW_LIGHT.tick);
          ln.setAttribute("stroke-width", on ? "2" : "1.4");
        });
      };

      chartBox.addEventListener("pointermove", e => {
        const r = chartBox.getBoundingClientRect();
        if (r.width <= 0) return;
        applyScrub(Math.round(((e.clientX - r.left) / r.width) * (series.length - 1)));
      });
      chartBox.addEventListener("pointerleave", () => applyScrub(null));
      chartBox.addEventListener("blur", () => applyScrub(null));
      chartBox.addEventListener("keydown", e => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          const step = e.key === "ArrowLeft" ? -1 : 1;
          applyScrub(owState.rpHover === null ? (step < 0 ? series.length - 1 : 0) : owState.rpHover + step);
        } else if (e.key === "Escape") {
          applyScrub(null);
        }
      });
    } else {
      const empty = document.createElement("div");
      empty.style.cssText = `margin-top:18px;flex:1;min-height:${H + 42}px;border-radius:20px;display:grid;place-items:center;`;
      const msg = el("span", "", "O custo diário aparecerá aqui conforme o uso.");
      msg.style.cssText = `font-size:13px;color:${OW_LIGHT.fg3};`;
      empty.append(msg);
      plate.append(empty);
    }

    const rpFooter = el("div", "ow-rp-footer");
    for (const [lblTxt, valTxt] of [
      ["Hoje", formatUsdTotal(costInfo.today_usd || 0)],
      ["7 dias", formatUsdTotal(costInfo.last_7d_usd || 0)],
      ["Média / perg.", formatUsdDetail(costInfo.avg_per_question_usd || 0)],
    ]) {
      const box = el("div", "ow-rp-stat");
      const lEl = el("span", "ow-label", lblTxt);
      lEl.style.color = OW_LIGHT.fg3;
      const vEl = el("span", "ow-rp-stat-val", valTxt);
      box.append(lEl, vEl);
      rpFooter.append(box);
    }
    plate.append(rpFooter);

    host.replaceChildren(plate);
  }

  // ---------------- 3. UsageMeters -> Resumo de uso ----------------

  function renderOwUsageMeters(stats) {
    const host = $("ow-usage-meters");
    if (!host) return;
    const accent = "#1b6b45";
    const q = stats?.questions || {};
    const cr = stats?.cache_replay || {};
    const lat = stats?.latency || {};

    const items = [
      {
        label: "Perguntas hoje",
        icon: OW_ICONS.seats,
        used: Number(q.today || 0),
        limit: Math.max(Number(q.last_30d || 0), Number(q.today || 0)),
        usedText: fmtInt.format(q.today || 0),
        limitText: `/ ${fmtInt.format(q.last_30d || 0)} (30d)`,
        flipMain: fmtInt.format(q.last_7d || 0),
        flipSub: `nos últimos 7 dias · total ${fmtInt.format(q.total || 0)}`,
        pct: q.last_30d > 0 ? (q.today / q.last_30d) * 100 : 0,
      },
      {
        label: "Sem gastar IA",
        icon: OW_ICONS.bolt,
        used: Number(cr.saved_count || 0),
        limit: Number(cr.total_questions || 0),
        usedText: fmtInt.format(cr.saved_count || 0),
        limitText: `/ ${fmtInt.format(cr.total_questions || 0)}`,
        flipMain: fmtInt.format(cr.cached_count || 0),
        flipSub: `cache · ${fmtInt.format(cr.replayed_count || 0)} gravadas`,
        pct: Number(cr.pct || 0),
      },
      {
        label: "Tempo médio",
        icon: OW_ICONS.api,
        used: Number(lat.avg_seconds || 0),
        limit: Math.max(Number(lat.max_seconds || 0), Number(lat.avg_seconds || 0)),
        usedText: fmtSec.format(lat.avg_seconds || 0),
        limitText: `/ ${fmtSec.format(lat.max_seconds || 0)} s`,
        flipMain: fmtSec.format(lat.max_seconds || 0),
        flipSub: "s na pergunta mais lenta",
        pct: lat.max_seconds > 0 ? (lat.avg_seconds / lat.max_seconds) * 100 : 0,
      },
    ];

    const {plate} = owPlate(accent, 0.2, "ow-plate-narrow");
    const chip = owChip(accent, [`Hoje · ${fmtInt.format(q.today || 0)}`]);
    plate.append(owHead(accent, OW_ICONS.gauge, "Resumo de uso", chip));

    const grid = document.createElement("div");
    grid.style.cssText = "display:grid;margin-top:8px;";

    items.forEach((it, i) => {
      const flipped = Boolean(owState.umFlip[i]);
      const btn = el("button", "ow-um-row");
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(flipped));
      btn.setAttribute("aria-label", `${it.label}: ${it.usedText} ${it.limitText}. Clique para alternar detalhe.`);
      btn.style.cssText = `display:block;width:100%;padding:16px 0 18px;border:0;border-top:${i ? `1px solid ${OW_LIGHT.hair}` : "0"};border-radius:0;background:transparent;color:${OW_LIGHT.fg};font:inherit;text-align:left;cursor:pointer;`;

      const top = document.createElement("span");
      top.style.cssText = `display:flex;align-items:center;gap:8px;font-size:13px;color:${OW_LIGHT.fg2};`;
      const iconWrap = document.createElement("span");
      iconWrap.style.cssText = `display:flex;color:${OW_LIGHT.fg3};`;
      iconWrap.append(owIcon(it.icon, 16));
      const lbl = el("span", "", it.label);
      lbl.style.cssText = "white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";
      top.append(iconWrap, lbl);

      const vals = document.createElement("span");
      vals.style.cssText = "display:flex;align-items:baseline;gap:8px;margin-top:10px;animation:ow-um-in .3s ease both;";
      const mainN = el("span", "ow-num", flipped ? it.flipMain : it.usedText);
      mainN.style.fontSize = "32px";
      const subN = el("span", "", flipped ? it.flipSub : it.limitText);
      subN.style.cssText = `font-size:14px;color:${OW_LIGHT.fg3};font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`;
      const pctSpan = el("span", "", `${Math.round(it.pct)}%`);
      pctSpan.style.cssText = `margin-left:auto;font-size:13px;font-weight:600;font-variant-numeric:tabular-nums;color:${OW_LIGHT.fg2};`;
      vals.append(mainN, subN, pctSpan);

      const trackWrap = document.createElement("span");
      trackWrap.style.cssText = "display:block;margin-top:12px;";
      trackWrap.append(owTrack(accent, it.pct / 100, null, 8));

      btn.append(top, vals, trackWrap);
      btn.addEventListener("click", () => {
        owState.umFlip[i] = !owState.umFlip[i];
        renderOwUsageMeters(state.stats);
      });
      grid.append(btn);
    });

    plate.append(grid);
    host.replaceChildren(plate);
  }

  // ---------------- 4. GoalRings -> Custo por área ----------------

  function renderOwGoalRings(stats) {
    const host = $("ow-goal-rings");
    if (!host) return;
    const accent = "#24724a";
    const base = owInk(accent);
    const SHADES = [100, 66, 40];
    const SIZE = 156;
    const TICKS = 48;
    const thickness = 10;
    const c = SIZE / 2;
    const r0 = c - thickness / 2 - 2;

    const byPart = stats?.by_part || {};
    const ordered = [
      {key: "chat", short: "Chat", part: byPart.chat},
      {key: "dashboard", short: "Painel", part: byPart.dashboard},
      {key: "laws", short: "Leis", part: byPart.laws},
    ].map(item => ({
      key: item.key,
      label: item.short,
      cost: Number(item.part?.cost_usd || 0),
      pct: Number(item.part?.pct || 0),
      questions: Number(item.part?.questions || 0),
    }));
    const totalCost = ordered.reduce((s, g) => s + g.cost, 0);
    const shade = i => (i === 0 ? base : owMix(base, SHADES[i], OW_LIGHT.lo));
    const activeIdx = owState.grFocus ?? owState.grPinned ?? 0;
    const avgShare = ordered.length ? ordered.reduce((s, g) => s + Math.min(1, g.pct / 100), 0) / ordered.length : 0;

    const {plate} = owPlate(accent, 0.14 + avgShare * 0.28, "ow-plate-narrow");
    const rightLbl = el("span", "ow-label", `${formatUsdTotal(totalCost)} total`);
    plate.append(owHead(accent, OW_ICONS.target, "Custo por área", rightLbl));

    const body = document.createElement("div");
    body.style.cssText = "display:flex;align-items:center;gap:14px;margin-top:18px;flex:1;";

    const ringWrap = document.createElement("div");
    ringWrap.style.cssText = `position:relative;width:${SIZE}px;height:${SIZE}px;flex:none;`;
    const svg = svgEl("svg", {width: SIZE, height: SIZE, viewBox: `0 0 ${SIZE} ${SIZE}`, "aria-hidden": "true"});

    const ringGroups = [];
    const litLines = [];
    const legendButtons = [];

    const centerWrap = document.createElement("div");
    centerWrap.style.cssText = "position:absolute;inset:0;display:grid;place-items:center;text-align:center;pointer-events:none;";
    const centerInner = document.createElement("div");
    const centerPct = el("div", "ow-num", `${Math.round(ordered[activeIdx]?.pct || 0)}%`);
    centerPct.style.fontSize = "26px";
    const centerLbl = el("div", "ow-label", ordered[activeIdx]?.label || "");
    centerLbl.style.cssText = `font-size:9px;letter-spacing:0.08em;color:${OW_LIGHT.fg3};margin-top:4px;max-width:58px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;`;
    centerInner.append(centerPct, centerLbl);
    centerWrap.append(centerInner);

    const syncFocus = () => {
      const sel = owState.grFocus ?? owState.grPinned;
      const shown = sel ?? 0;
      ringGroups.forEach((g, idx) => {
        const dim = sel !== null && sel !== idx;
        g.setAttribute("opacity", dim ? "0.28" : "1");
      });
      legendButtons.forEach((btn, idx) => {
        const dim = sel !== null && sel !== idx;
        btn.style.opacity = dim ? "0.42" : "1";
        btn.style.backgroundColor = sel === idx ? OW_LIGHT.well : "transparent";
        btn.setAttribute("aria-pressed", String(owState.grPinned === idx));
      });
      const item = ordered[shown] || ordered[0];
      const targetPct = Math.round(item?.pct || 0);
      centerLbl.textContent = item?.label || "";
      tweenNumber(centerPct, owState.grLastPct, targetPct, 420, v => `${Math.round(v)}%`, v => {
        owState.grLastPct = v;
      });
    };

    ordered.forEach((g, i) => {
      const r = r0 - i * (thickness + 6);
      const lit = Math.round(Math.min(1, g.pct / 100) * TICKS);
      const w = i === 0 ? 2.6 : i === 1 ? 2.2 : 1.9;
      const grp = svgEl("g", {opacity: "1"});
      grp.style.transition = "opacity .25s";
      grp.addEventListener("pointerenter", () => { owState.grFocus = i; syncFocus(); });
      grp.addEventListener("pointerleave", () => { owState.grFocus = null; syncFocus(); });

      for (let j = 0; j < TICKS; j++) {
        const a = (j / TICKS) * Math.PI * 2 - Math.PI / 2;
        const x1 = c + Math.cos(a) * (r - thickness / 2);
        const y1 = c + Math.sin(a) * (r - thickness / 2);
        const x2 = c + Math.cos(a) * (r + thickness / 2);
        const y2 = c + Math.sin(a) * (r + thickness / 2);
        const cell = svgEl("g");
        cell.append(svgEl("line", {x1, y1, x2, y2, stroke: OW_LIGHT.tick, "stroke-width": w, "stroke-linecap": "round"}));
        if (j < lit) {
          const onLine = svgEl("line", {x1, y1, x2, y2, stroke: shade(i), "stroke-width": w, "stroke-linecap": "round"});
          onLine.style.opacity = owState.grDrawn ? "1" : "0";
          onLine.style.transition = `opacity 0.25s ${j * 14}ms`;
          litLines.push(onLine);
          cell.append(onLine);
        }
        grp.append(cell);
      }
      ringGroups.push(grp);
      svg.append(grp);
    });

    ringWrap.append(svg, centerWrap);

    const legend = document.createElement("div");
    legend.style.cssText = "display:grid;gap:4px;min-width:0;flex:1;";
    ordered.forEach((g, i) => {
      const btn = el("button", "ow-gr-row");
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(owState.grPinned === i));
      const top = document.createElement("div");
      top.style.cssText = `display:flex;align-items:center;gap:7px;font-size:12px;color:${OW_LIGHT.fg2};`;
      const sw = document.createElement("span");
      sw.style.cssText = `width:8px;height:8px;border-radius:3px;flex:none;background-color:${shade(i)};`;
      const nameSpan = el("span", "", g.label);
      nameSpan.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
      top.append(sw, nameSpan);

      const valRow = document.createElement("div");
      valRow.style.cssText = `font-size:15px;font-weight:600;margin-top:3px;font-variant-numeric:tabular-nums;white-space:nowrap;color:${OW_LIGHT.fg};`;
      valRow.append(document.createTextNode(formatUsdTotal(g.cost)));
      const qSub = el("span", "", ` / ${fmtInt.format(g.questions)} perg.`);
      qSub.style.cssText = `color:${OW_LIGHT.fg3};font-weight:500;font-size:12px;`;
      valRow.append(qSub);

      btn.append(top, valRow);
      btn.addEventListener("pointerenter", () => { owState.grFocus = i; syncFocus(); });
      btn.addEventListener("pointerleave", () => { owState.grFocus = null; syncFocus(); });
      btn.addEventListener("focus", () => { owState.grFocus = i; syncFocus(); });
      btn.addEventListener("blur", () => { owState.grFocus = null; syncFocus(); });
      btn.addEventListener("click", () => {
        owState.grPinned = owState.grPinned === i ? null : i;
        syncFocus();
      });
      legendButtons.push(btn);
      legend.append(btn);
    });

    body.append(ringWrap, legend);
    plate.append(body);
    host.replaceChildren(plate);

    syncFocus();
    if (!owState.grDrawn) {
      requestAnimationFrame(() => {
        owState.grDrawn = true;
        for (const ln of litLines) ln.style.opacity = "1";
      });
    }
  }

  // ---------------- 5. ApiHealth -> Saúde das respostas ----------------

  function classifyEventPart(ev) {
    const st = String(ev?.stage || "").trim().toLowerCase();
    const rt = String(ev?.route || "").trim().toLowerCase();
    if (st.startsWith("dashboard.") || rt.includes("/api/dashboard")) return "dashboard";
    if (st.startsWith("rag.") || st.includes("law") || st.includes("lei")) return "laws";
    return "chat";
  }

  function renderOwApiHealth(stats, payload) {
    const host = $("ow-api-health");
    if (!host) return;
    const accent = "#1e8250";
    const N = 30;
    const slowMs = 30000;
    const events = payload?.events || [];

    const grouped = {chat: [], dashboard: [], laws: []};
    for (const ev of events) {
      const part = classifyEventPart(ev);
      const ms = ev.ms != null && Number.isFinite(Number(ev.ms))
        ? Math.max(1, Math.round(Number(ev.ms)))
        : Math.max(1, Math.round(Number(ev.seconds || 0) * 1000));
      grouped[part].push({ms, ok: ev.ok !== false});
    }

    const list = [
      {key: "chat", label: "Chat"},
      {key: "dashboard", label: "Painel (Dashboard)"},
      {key: "laws", label: "Leis"},
    ]
      .filter(a => grouped[a.key].length > 0)
      .map(a => {
        const items = grouped[a.key].slice(-N);
        return {
          path: a.label,
          latency: items.map(x => x.ms),
          up: items.map(x => x.ok),
        };
      });

    const statusOf = e => {
      if (!e.up.length) return "up";
      if (!e.up[e.up.length - 1]) return "down";
      return (e.latency[e.latency.length - 1] ?? 0) > slowMs ? "slow" : "up";
    };
    const statuses = list.map(statusOf);
    const worst = statuses.includes("down") ? "down" : statuses.includes("slow") ? "slow" : "up";
    const tone = s => (s === "down" ? OW_LIGHT.down : s === "slow" ? OW_LIGHT.amber : accent);
    const hue = tone(worst);
    const checks = list.reduce((a, e) => a + e.up.length, 0);
    const ups = list.reduce((a, e) => a + e.up.filter(Boolean).length, 0);
    const uptime = checks ? (ups / checks) * 100 : 100;
    const labelMap = {up: "Operacional", slow: "Lento", down: "Com erros"};
    const glowMap = {up: 0.2, slow: 0.36, down: 0.48};

    const {plate} = owPlate(hue, glowMap[worst], "ow-plate-narrow");
    plate.append(owHead(hue, OW_ICONS.pulse, "Saúde das respostas", owChip(hue, [labelMap[worst]])));

    const hero = document.createElement("div");
    hero.style.cssText = "display:flex;align-items:baseline;gap:10px;margin-top:18px;flex-wrap:wrap;";
    const upSpan = el("span", "ow-num", `${uptime >= 99.995 ? "100" : uptime.toFixed(2).replace(".", ",")}%`);
    upSpan.style.fontSize = "52px";
    const subU = el("span", "", "de sucesso");
    subU.style.cssText = `font-size:14px;font-weight:500;color:${OW_LIGHT.fg2};`;
    hero.append(upSpan, subU);
    plate.append(hero);

    tweenNumber(upSpan, owState.ahLastUp, uptime, 550, v => `${v >= 99.995 ? "100" : v.toFixed(2).replace(".", ",")}%`, v => {
      owState.ahLastUp = v;
    });

    const statusLine = document.createElement("div");
    statusLine.style.cssText = `display:flex;align-items:center;gap:8px;margin-top:10px;font-size:12.5px;color:${OW_LIGHT.fg2};`;
    const dotBox = document.createElement("span");
    dotBox.setAttribute("aria-hidden", "true");
    dotBox.style.cssText = "position:relative;width:8px;height:8px;flex:none;";
    const ring = el("span", "ow-ah-ring");
    ring.style.cssText = `position:absolute;inset:0;border-radius:99px;background-color:${hue};`;
    const dot = document.createElement("span");
    dot.style.cssText = `position:absolute;inset:0;border-radius:99px;background-color:${hue};`;
    dotBox.append(ring, dot);
    const maxChecks = Math.max(0, ...list.map(e => e.up.length));
    const avgSec = stats?.latency?.avg_seconds ?? 0;
    statusLine.append(
      dotBox,
      document.createTextNode(`${list.length} ${list.length === 1 ? "área" : "áreas"} · últimas ${maxChecks} respostas · ${fmtSec.format(avgSec)} s`)
    );
    plate.append(statusLine);

    const listEl = document.createElement("div");
    listEl.style.cssText = "display:grid;grid-template-columns:minmax(0,1fr);margin-top:auto;padding-top:16px;";

    if (!list.length) {
      const empty = el("div", "", "Ainda não há respostas registradas");
      empty.style.cssText = `padding:18px 0;text-align:center;font-size:13px;color:${OW_LIGHT.fg3};`;
      listEl.append(empty);
    } else {
      list.forEach((e, i) => {
        const s = statuses[i];
        const ms = e.latency[e.latency.length - 1];
        const peak = Math.max(1, ...e.latency.slice(-N)) * 1.15;
        const pctUp = e.up.length ? (e.up.filter(Boolean).length / e.up.length) * 100 : 100;
        const bars = e.latency.slice(-N);
        const oks = e.up.slice(-N);

        const row = document.createElement("div");
        row.style.cssText = `padding:12px 0;border-top:${i ? `1px solid ${OW_LIGHT.hair}` : "0"};`;

        const top = document.createElement("div");
        top.style.cssText = "display:flex;align-items:center;gap:8px;min-width:0;";
        const name = el("span", "", e.path);
        name.style.cssText = `font-family:var(--ow-font-mono);font-size:12.5px;color:${OW_LIGHT.fg};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;`;
        top.append(name);

        if (s !== "up") {
          const stLbl = el("span", "", s === "down" ? "Erro" : "Lento");
          stLbl.style.cssText = `font-size:11.5px;font-weight:600;color:${owInk(tone(s))};white-space:nowrap;`;
          top.append(stLbl);
        }

        const latSpan = document.createElement("span");
        latSpan.style.cssText = `margin-left:auto;font-size:13px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;color:${s === "down" ? owInk(OW_LIGHT.down) : OW_LIGHT.fg};`;
        if (s === "down" || ms == null) {
          latSpan.textContent = "—";
        } else if (ms >= 1000) {
          latSpan.append(document.createTextNode(fmtSec.format(ms / 1000)));
          const u = el("span", "", " s");
          u.style.cssText = `font-weight:500;color:${OW_LIGHT.fg3};`;
          latSpan.append(u);
        } else {
          latSpan.append(document.createTextNode(String(ms)));
          const u = el("span", "", " ms");
          u.style.cssText = `font-weight:500;color:${OW_LIGHT.fg3};`;
          latSpan.append(u);
        }

        const pingBtn = el("button", "ow-ah-btn");
        pingBtn.type = "button";
        pingBtn.setAttribute("aria-label", `Atualizar ${e.path}`);
        pingBtn.disabled = owState.ahPinging === e.path;
        pingBtn.style.cssText = `display:grid;place-items:center;width:28px;height:28px;flex:none;padding:0;border:0;border-radius:10px;color:${OW_LIGHT.fg2};background-color:transparent;margin-right:-6px;`;
        const iconSpan = el("span", owState.ahPinging === e.path ? "ow-ah-spin" : "");
        iconSpan.style.display = "flex";
        iconSpan.append(owIcon(OW_ICONS.ping, 13));
        pingBtn.append(iconSpan);
        pingBtn.addEventListener("click", () => {
          owState.ahPinging = e.path;
          renderOwApiHealth(state.stats, state.payload);
          refresh().finally(() => {
            setTimeout(() => {
              owState.ahPinging = null;
              if (state.stats && state.payload) renderOwApiHealth(state.stats, state.payload);
            }, 450);
          });
        });

        top.append(latSpan, pingBtn);

        const bottom = document.createElement("div");
        bottom.style.cssText = "display:flex;align-items:center;gap:10px;margin-top:8px;";
        const barsWrap = document.createElement("div");
        barsWrap.setAttribute("aria-hidden", "true");
        barsWrap.style.cssText = "flex:1;min-width:0;display:flex;align-items:flex-end;gap:2px;height:20px;";

        for (let j = 0; j < N; j++) {
          const idx = bars.length - N + j;
          const v = bars[idx];
          const okVal = oks[idx];
          const b = document.createElement("span");
          if (v == null) {
            b.style.cssText = `flex:1;height:3px;border-radius:1px;background-color:${OW_LIGHT.tick};`;
          } else {
            const c = okVal === false ? OW_LIGHT.down : v > slowMs ? OW_LIGHT.amber : accent;
            const hPct = okVal === false ? "100%" : `${Math.max(22, (v / peak) * 100)}%`;
            const bg = okVal === false ? owMix(c, 85) : owMix(c, j === N - 1 ? 100 : 70);
            b.style.cssText = `flex:1;height:${hPct};border-radius:2px;background-color:${bg};transition:height .4s ease;`;
          }
          barsWrap.append(b);
        }

        const pctEl = el("span", "", `${pctUp.toFixed(1).replace(".", ",")}%`);
        pctEl.style.cssText = `width:46px;text-align:right;font-size:11.5px;color:${OW_LIGHT.fg3};font-variant-numeric:tabular-nums;`;
        bottom.append(barsWrap, pctEl);

        row.append(top, bottom);
        listEl.append(row);
      });
    }

    plate.append(listEl);
    host.replaceChildren(plate);
  }

  // ---------------- 6. OpenRouter Credits -> Saldo ----------------

  function renderOwCredits(credits) {
    const host = $("ow-credits");
    if (!host) return;
    if (!credits || !credits.available) {
      const hue = "#546c5c";
      const {plate} = owPlate(hue, 0.14, "ow-plate-narrow ow-plate-credits");
      plate.append(owHead(hue, OW_ICONS.coins, "Saldo", owChip(hue, ["Indisponível"])));
      const msgTitle = el("div", "", "Saldo indisponível");
      msgTitle.style.cssText = `margin-top:22px;font-size:20px;font-weight:700;color:${OW_LIGHT.fg};letter-spacing:-0.02em;`;
      const msgSub = el(
        "p",
        "ow-tbl-hint",
        credits?.reason === "missing_key"
          ? "Chave de acesso não configurada no servidor."
          : "Não foi possível consultar o saldo agora."
      );
      msgSub.style.marginTop = "8px";
      const foot = el("div", "ow-credits-foot");
      const pace = el(
        "div",
        "ow-credits-foot-sub",
        `Média dos últimos 7 dias: ${formatUsdDetail(credits?.avg_daily_7d_usd || 0)}/dia.`
      );
      foot.append(pace);
      plate.append(msgTitle, msgSub, foot);
      host.replaceChildren(plate);
      return;
    }

    const isLow = Boolean(credits.low_balance);
    const hue = isLow ? "#b07219" : "#165b3a";
    const {plate} = owPlate(hue, isLow ? 0.28 : 0.2, "ow-plate-narrow ow-plate-credits");
    plate.append(owHead(hue, OW_ICONS.coins, "Saldo", owChip(hue, [isLow ? "Saldo baixo" : "Ativo"])));

    const eyebrow = el("div", "ow-label", "DISPONÍVEL");
    eyebrow.style.cssText = `color:${OW_LIGHT.fg3};margin-top:18px;`;
    plate.append(eyebrow);

    const bal = Number(credits.balance_usd || 0);
    const heroVal = el("div", "ow-num", formatUsdFixed2(bal));
    heroVal.style.cssText = "font-size:48px;margin-top:8px;";
    plate.append(heroVal);
    tweenNumber(heroVal, owState.creditsLastVal, bal, 520, formatUsdFixed2, v => {
      owState.creditsLastVal = v;
    });

    const forecastWrap = el("div", "ow-credits-forecast");
    if (credits.days_remaining === null || credits.days_remaining === undefined) {
      forecastWrap.append(owChip("#546c5c", ["Sem gasto recente"]));
    } else if (credits.days_remaining < 1) {
      forecastWrap.append(owChip(hue, ["Dura menos de 1 dia no ritmo atual"]));
    } else {
      const approxDays = Math.max(1, Math.round(Number(credits.days_remaining)));
      const text = `Dura cerca de ${fmtInt.format(approxDays)} ${approxDays === 1 ? "dia" : "dias"} no ritmo atual`;
      if (isLow) {
        forecastWrap.append(owChip(hue, [text]));
      } else {
        forecastWrap.textContent = text;
      }
    }
    plate.append(forecastWrap);

    const foot = el("div", "ow-credits-foot");
    const footTop = el("div", "ow-credits-foot-top");
    const footLbl = el("span", "ow-label", "USADO DO TOTAL");
    footLbl.style.color = OW_LIGHT.fg3;
    const footNums = el(
      "span",
      "ow-credits-foot-nums",
      `${formatUsdFixed2(credits.total_usage_usd || 0)} / ${formatUsdFixed2(credits.total_credits_usd || 0)}`
    );
    footTop.append(footLbl, footNums);

    const trackWrap = document.createElement("div");
    trackWrap.style.marginTop = "10px";
    trackWrap.append(owTrack(hue, (credits.used_pct || 0) / 100, null, 8));

    const footSub = el(
      "div",
      "ow-credits-foot-sub",
      `${fmtPct.format(credits.used_pct || 0)}% usado · média de ${formatUsdDetail(credits.avg_daily_7d_usd || 0)}/dia (7d)`
    );
    foot.append(footTop, trackWrap, footSub);
    plate.append(foot);

    host.replaceChildren(plate);
  }

  // ---------------- 7. Quality -> Qualidade das respostas ----------------

  const QUALITY_COLORS = {
    normal: "#165b3a",
    extra_step: "#b07219",
    fallback_answer: "#c27824",
    missing_map: "#0f766e",
    error: "#c84b31",
    unknown: "#7a827d",
  };

  function renderOwQuality(stats) {
    const host = $("ow-quality");
    if (!host) return;
    const accent = "#1b6b45";
    const quality = stats?.quality || {};
    const categories = (quality.categories || []).filter(c => c.key !== "unknown" || Number(c.count || 0) > 0);
    const problematic = quality.problematic || [];

    const {plate} = owPlate(accent, problematic.length ? 0.2 : 0.16, "ow-plate-full ow-plate-quality");
    const badgeHue = problematic.length ? "#b07219" : "#165b3a";
    const badgeText = problematic.length
      ? `${fmtInt.format(problematic.length)} com atenção`
      : "Sem alertas";
    plate.append(owHead(accent, OW_ICONS.check, "Qualidade das respostas", owChip(badgeHue, [badgeText])));

    if (!categories.length || !quality.total) {
      const empty = el("p", "monitor-empty", "Ainda não há respostas registradas para avaliar.");
      plate.append(empty);
      host.replaceChildren(plate);
      return;
    }

    const grid = el("div", "ow-quality-grid");
    for (const cat of categories) {
      const hue = QUALITY_COLORS[cat.key] || "#546c5c";
      const box = el("div", "ow-quality-cat");
      const top = el("div", "ow-quality-cat-top");
      const nameWrap = el("span", "ow-quality-cat-name");
      const dot = document.createElement("span");
      dot.className = "ow-quality-dot";
      dot.style.backgroundColor = hue;
      nameWrap.append(dot, document.createTextNode(cat.label));

      const statsSpan = el(
        "span",
        "ow-quality-cat-val",
        `${fmtInt.format(cat.count || 0)} · ${fmtPct.format(cat.pct || 0)}%`
      );
      top.append(nameWrap, statsSpan);
      box.append(top, owTrack(hue, Number(cat.pct || 0) / 100, null, 6));
      grid.append(box);
    }
    plate.append(grid);

    const subHead = el("div", "ow-quality-subhead");
    const subTitle = el("span", "ow-label", "Últimas perguntas com atenção");
    subTitle.style.color = OW_LIGHT.fg3;
    subHead.append(subTitle);
    plate.append(subHead);

    if (!problematic.length) {
      plate.append(el("p", "ow-tbl-hint", "Nenhuma pergunta recente precisou de passo extra, reserva ou deu erro."));
    } else {
      const listEl = el("div", "ow-quality-list");
      const shown = problematic.slice(0, state.limits.problematic);
      for (const item of shown) {
        const hue = QUALITY_COLORS[item.quality] || "#b07219";
        const row = el("button", "ow-quality-row");
        row.type = "button";
        row.setAttribute("data-ow-hover", "off");
        if (!item.trace_id) row.disabled = true;

        const qLabel = item.question || MISSING_QUESTION_LABEL;
        const qEl = el("span", "ow-quality-q", qLabel);
        qEl.title = qLabel;

        const chip = owChip(hue, [item.quality_label || "Com atenção"]);
        chip.classList.add("ow-area-chip");

        const dtEl = el("span", "ow-date-cell", formatRelativeDate(item.timestamp));
        dtEl.title = formatTimestamp(item.timestamp);

        const secEl = el("span", "num nowrap ow-sub-val", `${fmtSec.format(item.seconds || 0)} s`);
        row.append(chip, qEl, dtEl, secEl);
        if (item.trace_id) {
          row.addEventListener("click", () => openTraceDrawer(item.trace_id));
        }
        listEl.append(row);
      }
      plate.append(listEl);

      if (problematic.length > 5) {
        const footer = owShowMoreFooter(
          shown.length,
          problematic.length,
          () => { state.limits.problematic = problematic.length; renderOwQuality(stats); },
          () => { state.limits.problematic = 5; renderOwQuality(stats); }
        );
        if (footer) {
          footer.firstElementChild.textContent =
            shown.length < problematic.length
              ? `Ver mais (${fmtInt.format(problematic.length - shown.length)} ${problematic.length - shown.length === 1 ? "restante" : "restantes"})`
              : "Mostrar menos";
          plate.append(footer);
        }
      }
    }

    host.replaceChildren(plate);
  }

  function renderTopQuestionsTable(containerId, items, opts) {
    const host = $(containerId);
    if (!host) return;
    const list = items || [];
    const {
      title,
      hint,
      icon,
      accent = "#165b3a",
      primary = "cost",
      emptyText = "Ainda não há perguntas registradas.",
    } = opts;

    const {plate} = owPlate(accent, 0.16, "ow-plate-full ow-plate-list");
    plate.append(owHead(accent, icon, title, owChip(accent, [`${fmtInt.format(list.length)} ${list.length === 1 ? "pergunta" : "perguntas"}`])));
    plate.append(el("p", "ow-tbl-hint", hint));

    const maxVal = Math.max(
      primary === "cost" ? 1e-9 : 1e-6,
      ...list.map(it => (primary === "cost" ? Number(it.cost_usd || 0) : Number(it.seconds || 0)))
    );

    const rows = list.map((item, idx) => {
      const tr = document.createElement("tr");
      const qLabel = item.question || MISSING_QUESTION_LABEL;
      if (item.trace_id) {
        makeInteractiveRow(tr, {
          onActivate: () => openTraceDrawer(item.trace_id),
          ariaLabel: `Posição ${idx + 1}: ${qLabel}, ${formatUsdDetail(item.cost_usd || 0)}, ${fmtSec.format(item.seconds || 0)} s`,
        });
      } else {
        tr.className = "ow-tbl-row";
      }

      const qCell = el("td", "ow-cell-main");
      const qWrap = el("div", "ow-q-wrap");
      const qText = el("span", "ow-q-text", qLabel);
      qText.title = qLabel;
      qWrap.append(qText);
      if (item.no_ai) {
        const subMeta = el("div", "ow-q-submeta");
        const replayed = isReplayedRecord(item);
        const cached = isCachedRecord(item);
        const c = owChip("#546c5c", [noAiBadgeLabel(replayed, cached)]);
        c.classList.add("ow-area-chip");
        subMeta.append(c);
        qWrap.append(subMeta);
      }
      qCell.append(qWrap);

      const areaCell = el("td", "ow-cell-area");
      areaCell.append(owAreaChip(item.part || item.part_label));

      const dateCell = el("td", "ow-cell-date ow-date-cell", formatRelativeDate(item.timestamp));
      dateCell.title = formatTimestamp(item.timestamp);

      const secVal = Number(item.seconds || 0);
      const costVal = Number(item.cost_usd || 0);
      const primaryVal = primary === "cost" ? costVal : secVal;

      const secondaryCell = el(
        "td",
        "num ow-cell-sub ow-sub-val",
        primary === "cost" ? `${fmtSec.format(secVal)} s` : formatUsdDetail(costVal)
      );
      secondaryCell.setAttribute("data-label", primary === "cost" ? "Tempo" : "Custo");
      if (item.no_ai && Number(item.original_seconds || 0) > 0 && primary === "cost") {
        secondaryCell.title = `Tempo original: ${fmtSec.format(item.original_seconds)} s`;
      }

      const metricCell = owMetricCell({
        valueText: primary === "cost" ? formatUsdDetail(costVal) : `${fmtSec.format(secVal)} s`,
        ratio: maxVal > 0 ? primaryVal / maxVal : 0,
        hue: accent,
        label: primary === "cost" ? "Custo" : "Tempo",
        noteText: item.no_ai && primary === "cost" ? originalCostNote(item) : "",
      });

      tr.append(owRankCell(idx), qCell, areaCell, dateCell, secondaryCell, metricCell);
      return tr;
    });

    const table = buildOwTable(
      [
        {label: "#", className: "ow-col-rank"},
        {label: "Pergunta", className: "ow-col-q"},
        {label: "Área", className: "ow-col-area"},
        {label: "Data", className: "ow-col-date"},
        {label: primary === "cost" ? "Tempo" : "Custo", num: true, className: "ow-col-sub"},
        {label: primary === "cost" ? "Custo" : "Tempo", num: true, className: "ow-col-metric"},
      ],
      rows,
      emptyText
    );
    const wrap = el("div", "ow-table-wrap");
    wrap.append(table);
    plate.append(wrap);
    host.replaceChildren(plate);
  }

  function owRankCell(idx) {
    const td = el("td", "ow-cell-rank");
    const badge = el("span", `ow-rank${idx < 3 ? " is-top" : ""}${idx === 0 ? " is-first" : ""}`, String(idx + 1));
    td.append(badge);
    return td;
  }

  function owMetricCell({valueText, ratio, hue, subText = "", label = "", noteText = ""}) {
    const td = el("td", "num ow-cell-metric");
    if (label) td.setAttribute("data-label", label);
    const wrap = el("div", "ow-metric-cell");
    const top = el("div", "ow-metric-top");
    if (label) top.append(el("span", "ow-metric-mob-lbl", label));
    top.append(el("span", "ow-metric-val", valueText));
    if (subText) top.append(el("span", "ow-metric-pct", subText));
    const fillRatio = ratio > 0 ? Math.max(0.04, Math.min(1, ratio)) : 0;
    wrap.append(top, owTrack(hue, fillRatio, null, 5));
    if (noteText) wrap.append(el("div", "ow-metric-note", noteText));
    td.append(wrap);
    return td;
  }

  function makeInteractiveRow(tr, {onActivate, ariaLabel = "", selected = false}) {
    tr.classList.add("ow-tbl-row", "is-clickable");
    if (selected) tr.classList.add("is-selected");
    tr.setAttribute("data-ow-hover", "off");
    tr.tabIndex = 0;
    tr.setAttribute("role", "button");
    if (ariaLabel) tr.setAttribute("aria-label", ariaLabel);
    tr.addEventListener("click", event => {
      if (event.target.closest("a, button")) return;
      onActivate();
    });
    tr.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        if (event.target.closest("a, button") && event.target !== tr) return;
        event.preventDefault();
        onActivate();
      }
    });
  }

  function owShowMoreFooter(shown, total, onMore, onCollapse) {
    if (total <= 10) return null;
    const footer = el("div", "ow-more-wrap");
    const rem = total - shown;
    const btn = el(
      "button",
      "ow-more-btn",
      rem > 0
        ? `Ver mais (${fmtInt.format(rem)} ${rem === 1 ? "restante" : "restantes"})`
        : "Mostrar menos"
    );
    btn.type = "button";
    btn.addEventListener("click", () => {
      if (rem > 0) onMore();
      else onCollapse();
    });
    footer.append(btn);
    return footer;
  }

  function renderFrequentQuestionsTable(items) {
    const host = $("admin-frequent-questions");
    if (!host) return;
    const accent = "#165b3a";
    const list = items || [];

    const {plate} = owPlate(accent, 0.16, "ow-plate-full ow-plate-list");
    plate.append(
      owHead(
        accent,
        OW_ICONS.target,
        "Perguntas mais feitas",
        owChip(accent, [`Top ${fmtInt.format(list.length)}`])
      )
    );
    plate.append(el("p", "ow-tbl-hint", "Agrupadas pela mesma pergunta e ordenadas pelo maior custo total."));

    const maxCost = Math.max(1e-9, ...list.map(it => Number(it.total_cost_usd || 0)));
    const rows = list.map((item, idx) => {
      const tr = document.createElement("tr");
      const qLabel = item.question || MISSING_QUESTION_LABEL;
      const area = resolveArea(item.part || item.part_label);
      const count = Number(item.count || 0);
      const cost = Number(item.total_cost_usd || 0);
      const recLabel = item.recorded ? "Gravada" : "Não gravada";

      if (item.latest_trace_id) {
        makeInteractiveRow(tr, {
          onActivate: () => openTraceDrawer(item.latest_trace_id),
          ariaLabel: `Posição ${idx + 1}: ${qLabel}, ${count} vezes, ${formatUsdTotal(cost)}, ${recLabel}`,
        });
      } else {
        tr.className = "ow-tbl-row";
      }

      const qCell = el("td", "ow-cell-main");
      const qSpan = el("span", "ow-q-text", qLabel);
      qSpan.title = qLabel;
      qCell.append(qSpan);

      const areaCell = el("td", "ow-cell-area");
      areaCell.append(owAreaChip(item.part || item.part_label));

      const countCell = el("td", "num ow-cell-date ow-sub-val");
      countCell.append(document.createTextNode(fmtInt.format(count)));
      countCell.append(el("span", "ow-mob-suffix", count === 1 ? " vez" : " vezes"));

      const statusCell = el("td", "ow-cell-status");
      statusCell.setAttribute("data-label", "Gravação");
      const recChip = owChip(item.recorded ? "#165b3a" : "#b07219", [recLabel]);
      recChip.classList.add("ow-area-chip");
      statusCell.append(recChip);

      const metricCell = owMetricCell({
        valueText: formatUsdTotal(cost),
        ratio: maxCost > 0 ? cost / maxCost : 0,
        hue: area.hue,
        label: "Custo total",
      });

      tr.append(owRankCell(idx), qCell, areaCell, statusCell, countCell, metricCell);
      return tr;
    });

    const table = buildOwTable(
      [
        {label: "#", className: "ow-col-rank"},
        {label: "Pergunta", className: "ow-col-q"},
        {label: "Área", className: "ow-col-area"},
        {label: "Gravação", className: "ow-col-status"},
        {label: "Vezes", num: true, className: "ow-col-date"},
        {label: "Custo total", num: true, className: "ow-col-metric"},
      ],
      rows,
      "Ainda não há perguntas registradas."
    );
    const wrap = el("div", "ow-table-wrap");
    wrap.append(table);
    plate.append(wrap);
    host.replaceChildren(plate);
  }

  function buildOwTable(headers, rows, emptyText, tableClass = "") {
    if (!rows.length) {
      return el("p", "monitor-empty", emptyText);
    }
    const table = el("table", tableClass ? `ow-table ${tableClass}` : "ow-table");
    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    for (const h of headers) {
      const th = el("th", h.num ? "num" : "", h.label);
      if (h.className) th.classList.add(h.className);
      headRow.append(th);
    }
    thead.append(headRow);
    const tbody = document.createElement("tbody");
    for (const row of rows) tbody.append(row);
    table.append(thead, tbody);
    return table;
  }

  // ---------------- Detalhamento (reaproveitado do Monitor) ----------------

  function renderHeader(summary, events) {
    const link = $("monitor-lf-link");
    const lfUrl = langfuseProjectUrl(summary);

    if (summary?.langfuse_configured && lfUrl) {
      link.href = lfUrl;
      link.hidden = false;
    } else {
      link.hidden = true;
    }

    const updated = state.lastUpdated ? fmtTime.format(state.lastUpdated) : "—";
    $("monitor-status").textContent = `Atualizado às ${updated}.`;
  }

  function renderHistogram(summary) {
    const host = $("monitor-histogram");
    if (!host) return;
    const accent = "#165b3a";
    const metric = owState.histMetric;
    const entries = Object.entries(summary?.by_trace || {})
      .sort((a, b) => String(a[1].last_timestamp || a[1].first_timestamp || "").localeCompare(String(b[1].last_timestamp || b[1].first_timestamp || "")))
      .slice(-24);

    const items = entries.map(([tid, b]) => {
      const replayed = isReplayedRecord(b);
      const cached = isCachedRecord(b);
      const genCount = Number(b.generation_count || b.calls || 0);
      return {
        tid,
        bucket: b,
        cost: Number(b.estimated_cost_usd || 0),
        seconds: Number(b.seconds || 0),
        hasErr: b.ok === false || Number(b.error_calls || 0) > 0,
        noAi: Boolean(b.no_ai || ((replayed || cached) && genCount === 0)),
        replayed,
        cached,
        origCost: Number(b.original_cost_usd || 0),
        label: b.question || MISSING_QUESTION_LABEL,
        time: b.last_timestamp || b.first_timestamp || "",
      };
    });

    const {plate, glowDiv} = owPlate(accent, 0.2, "ow-plate-full");
    const seg = owSegmented(["Custo", "Tempo"], metric, next => {
      owState.histMetric = next;
      owState.histHover = null;
      renderHistogram(state.payload?.summary || {});
    }, "Métrica da atividade recente");
    plate.append(owHead(accent, OW_ICONS.bolt, "Atividade recente", seg));

    if (!items.length) {
      const empty = el("div", "", "Sem perguntas suficientes para exibir a atividade recente.");
      empty.style.cssText = `padding:36px 12px;text-align:center;font-size:13px;color:${OW_LIGHT.fg3};`;
      plate.append(empty);
      host.replaceChildren(plate);
      return;
    }

    const totalCost = items.reduce((s, it) => s + it.cost, 0);
    const totalSec = items.reduce((s, it) => s + it.seconds, 0);
    const valOf = it => (metric === "Custo" ? it.cost : it.seconds);
    const totalMetric = metric === "Custo" ? totalCost : totalSec;
    const peak = Math.max(metric === "Custo" ? 1e-9 : 1e-6, ...items.map(valOf));

    const h = owState.histHover !== null && owState.histHover < items.length ? owState.histHover : null;
    const activeItem = h !== null ? items[h] : null;
    const defaultEyebrow = items.length === 1 ? "ÚLTIMA PERGUNTA" : `ÚLTIMAS ${items.length} PERGUNTAS`;
    const labelEl = el(
      "div",
      "ow-label",
      activeItem
        ? `${formatDateShort(activeItem.time)} · ${humanizeRouteName(activeItem.bucket.name, activeItem.bucket.route)}`
        : defaultEyebrow
    );
    labelEl.style.cssText = `color:${OW_LIGHT.fg3};margin-top:18px;font-variant-numeric:tabular-nums;`;
    plate.append(labelEl);

    const statusRow = document.createElement("div");
    statusRow.setAttribute("role", "status");
    statusRow.style.cssText = "display:flex;align-items:baseline;column-gap:10px;row-gap:4px;margin-top:8px;flex-wrap:wrap;";
    const initialVal = activeItem ? valOf(activeItem) : totalMetric;
    const fmtHero = (val, isDetail) => (metric === "Custo" ? usdFormatterFor(val, isDetail)(val) : `${fmtSec.format(val)} s`);
    const numSpan = el("span", "ow-num", fmtHero(initialVal, activeItem !== null));
    numSpan.style.fontSize = "52px";
    const defaultSubText = `em ${items.length} ${items.length === 1 ? "pergunta" : "perguntas"} · ${
      metric === "Custo" ? `${fmtSec.format(totalSec)} s no total` : formatUsdTotal(totalCost)
    }`;
    const histDetailSub = it => {
      const base = metric === "Custo" ? `${fmtSec.format(it.seconds)} s` : formatUsdDetail(it.cost);
      const parts = [base];
      if (it.hasErr) parts.push("Com erro");
      else if (it.noAi) parts.push(noAiBadgeLabel(it.replayed, it.cached));
      if (it.noAi && it.origCost > 0) parts.push(`custo original ${formatUsdDetail(it.origCost)}`);
      return `· ${parts.join(" · ")}`;
    };
    const subSpan = el(
      "span",
      "",
      activeItem ? histDetailSub(activeItem) : defaultSubText
    );
    subSpan.style.cssText = `font-size:14px;font-weight:500;color:${OW_LIGHT.fg2};font-variant-numeric:tabular-nums;`;
    statusRow.append(numSpan, subSpan);
    plate.append(statusRow);

    const defaultPreviewText = "Passe o mouse ou clique em uma barra.";
    const previewEl = el("div", `ow-hist-preview${activeItem ? "" : " is-muted"}`, activeItem ? activeItem.label : defaultPreviewText);
    if (activeItem) previewEl.title = activeItem.label;
    plate.append(previewEl);

    const startFrom = owState.histLastMetric === metric ? owState.histLastVal : 0;
    owState.histLastMetric = metric;
    tweenNumber(
      numSpan,
      startFrom,
      initialVal,
      activeItem ? 200 : 480,
      v => fmtHero(v, activeItem !== null),
      v => { owState.histLastVal = v; }
    );

    const chart = el("div", "ow-hist-chart");
    chart.setAttribute("role", "group");
    chart.setAttribute("aria-label", "Atividade recente. Clique em uma barra ou use as setas para navegar.");

    const barNodes = [];
    const colNodes = [];

    const applyHover = nextIdx => {
      const active = nextIdx !== null && nextIdx < items.length ? nextIdx : null;
      owState.histHover = active;
      const it = active !== null ? items[active] : null;
      glowDiv.style.opacity = String(it ? 0.28 : 0.2);

      labelEl.textContent = it
        ? `${formatDateShort(it.time)} · ${humanizeRouteName(it.bucket.name, it.bucket.route)}`
        : defaultEyebrow;
      subSpan.textContent = it ? histDetailSub(it) : defaultSubText;
      previewEl.textContent = it ? it.label : defaultPreviewText;
      previewEl.classList.toggle("is-muted", !it);
      if (it) previewEl.title = it.label;
      else previewEl.removeAttribute("title");

      const targetVal = it ? valOf(it) : totalMetric;
      const fmtFn = metric === "Custo" ? usdFormatterFor(targetVal, it !== null) : (v => `${fmtSec.format(v)} s`);
      tweenNumber(numSpan, owState.histLastVal, targetVal, 200, fmtFn, v => {
        owState.histLastVal = v;
      });

      barNodes.forEach(({node, hue: barHue}, idx) => {
        const isLit = active === null || active === idx;
        node.style.opacity = isLit ? "1" : "0.32";
        node.style.boxShadow = active === idx ? `0 -6px 16px -6px ${owMix(barHue, 80)}` : "none";
      });
    };

    items.forEach((it, idx) => {
      const val = valOf(it);
      const col = el("button", "ow-hist-col");
      col.type = "button";
      col.setAttribute("data-ow-hover", "off");
      col.setAttribute(
        "aria-label",
        `${it.label} · ${formatUsdDetail(it.cost)} · ${fmtSec.format(it.seconds)} s`
      );
      col.title = `${it.label}\n${formatUsdDetail(it.cost)} · ${fmtSec.format(it.seconds)} s`;

      const barHue = it.hasErr ? OW_LIGHT.down : accent;
      const bar = document.createElement("span");
      if (val > 0) {
        const pct = Math.max(5, (val / peak) * 100);
        const bg = it.hasErr ? owMix(OW_LIGHT.down, 78, OW_LIGHT.lo) : accent;
        bar.style.cssText = `width:100%;height:${pct}%;min-height:4px;border-radius:4px 4px 1px 1px;background-color:${bg};opacity:${h === null || h === idx ? 1 : 0.32};box-shadow:${h === idx ? `0 -6px 16px -6px ${owMix(barHue, 80)}` : "none"};transition:height .55s cubic-bezier(.2,.8,.2,1),opacity .2s;`;
      } else {
        const bg = it.hasErr ? owMix(OW_LIGHT.down, 78, OW_LIGHT.lo) : OW_LIGHT.tick;
        bar.style.cssText = `width:100%;height:3px;border-radius:2px;background-color:${bg};opacity:${h === null || h === idx ? 1 : 0.32};`;
      }

      col.addEventListener("pointerenter", () => applyHover(idx));
      col.addEventListener("focus", () => applyHover(idx));
      col.addEventListener("click", () => {
        if (it.tid !== "(sem-trace)") openTraceDrawer(it.tid);
      });
      col.append(bar);
      colNodes.push(col);
      barNodes.push({node: bar, hue: barHue});
      chart.append(col);
    });

    chart.addEventListener("pointerleave", () => applyHover(null));
    chart.addEventListener("focusout", e => {
      if (!chart.contains(e.relatedTarget)) applyHover(null);
    });
    chart.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        applyHover(null);
        return;
      }
      if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        const target = e.key === "Home" ? 0 : items.length - 1;
        colNodes[target]?.focus();
        return;
      }
      const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      const cur = owState.histHover ?? colNodes.indexOf(document.activeElement);
      const next = cur < 0 ? (d > 0 ? 0 : items.length - 1) : Math.max(0, Math.min(items.length - 1, cur + d));
      colNodes[next]?.focus();
    });
    plate.append(chart);

    const ruler = document.createElement("div");
    ruler.setAttribute("aria-hidden", "true");
    ruler.style.cssText = `height:8px;margin-top:8px;border-radius:99px;background-image:repeating-linear-gradient(90deg,${OW_LIGHT.tick} 0 2px,transparent 2px 6px);`;
    plate.append(ruler);

    const datesRow = el("div", "ow-hist-dates");
    datesRow.setAttribute("aria-hidden", "true");
    datesRow.style.cssText = `display:flex;justify-content:space-between;margin-top:6px;font-size:11px;color:${OW_LIGHT.fg3};font-variant-numeric:tabular-nums;`;
    const dtFirst = items[0]?.time ? new Date(items[0].time) : null;
    const dtLast = items[items.length - 1]?.time ? new Date(items[items.length - 1].time) : null;
    const sameDay = Boolean(
      dtFirst && dtLast && !Number.isNaN(dtFirst.getTime()) && !Number.isNaN(dtLast.getTime())
      && dtFirst.toDateString() === dtLast.toDateString()
    );
    const tickIndices = items.length === 1
      ? [0]
      : items.length === 2
        ? [0, 1]
        : [0, Math.floor((items.length - 1) / 2), items.length - 1];
    for (const idx of tickIndices) {
      datesRow.append(el("span", "", formatHistAxisTime(items[idx].time, sameDay)));
    }
    plate.append(datesRow);

    let mostExp = items[0];
    let slowest = items[0];
    for (const it of items) {
      if (it.cost > mostExp.cost || (it.cost === mostExp.cost && it.seconds > mostExp.seconds)) mostExp = it;
      if (it.seconds > slowest.seconds || (it.seconds === slowest.seconds && it.cost > slowest.cost)) slowest = it;
    }
    const buildHighlightChip = (prefix, metricText, item, hue) => {
      const chip = owChip(hue, [
        el("span", "ow-hist-chip-text", `${prefix}: ${metricText} · ${truncateText(item.label, 38)}`),
      ]);
      chip.classList.add("ow-hist-chip-btn");
      chip.title = `${prefix}: ${metricText} — ${item.label}`;
      if (item.tid !== "(sem-trace)") {
        chip.setAttribute("role", "button");
        chip.tabIndex = 0;
        chip.addEventListener("click", () => openTraceDrawer(item.tid));
        chip.addEventListener("keydown", e => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openTraceDrawer(item.tid);
          }
        });
      }
      return chip;
    };
    const chipsRow = el("div", "ow-hist-chips");
    chipsRow.append(
      buildHighlightChip("Mais cara", formatUsdDetail(mostExp.cost), mostExp, accent),
      buildHighlightChip("Mais lenta", `${fmtSec.format(slowest.seconds)} s`, slowest, "#24724a")
    );
    plate.append(chipsRow);

    host.replaceChildren(plate);
  }

  function renderStages(summary) {
    const host = $("monitor-stages");
    if (!host) return;
    const accent = "#1f7a4d";
    const metric = owState.stagesMetric;
    const entries = Object.entries(summary?.by_stage || {}).sort((a, b) => {
      if (metric === "Tempo") return (Number(b[1].seconds || 0)) - (Number(a[1].seconds || 0));
      return (Number(b[1].estimated_cost_usd || 0)) - (Number(a[1].estimated_cost_usd || 0));
    });

    const totalCost = entries.reduce((s, [, b]) => s + Number(b.estimated_cost_usd || 0), 0);
    const totalSec = entries.reduce((s, [, b]) => s + Number(b.seconds || 0), 0);
    const maxCost = Math.max(1e-9, ...entries.map(([, b]) => Number(b.estimated_cost_usd || 0)));
    const maxSec = Math.max(1e-6, ...entries.map(([, b]) => Number(b.seconds || 0)));

    const {plate} = owPlate(accent, 0.16, "ow-plate-full ow-plate-list");
    const seg = owSegmented(["Custo", "Tempo"], metric, next => {
      owState.stagesMetric = next;
      renderStages(state.payload?.summary || {});
    }, "Ordenar etapas por");
    plate.append(owHead(accent, OW_ICONS.layers, "Etapas", seg));
    plate.append(el("p", "ow-tbl-hint", "Clique em uma etapa para filtrar a aba Respostas."));

    const shownEntries = entries.slice(0, state.limits.stages);
    const rows = shownEntries.map(([stageName, bucket], idx) => {
      const tr = document.createElement("tr");
      const {area, stageLabel} = splitStageDisplay(stageName);
      const calls = Number(bucket.calls || 0);
      const cost = Number(bucket.estimated_cost_usd || 0);
      const sec = Number(bucket.seconds || 0);
      const pct = metric === "Tempo"
        ? (totalSec > 0 ? (sec / totalSec) * 100 : 0)
        : (totalCost > 0 ? (cost / totalCost) * 100 : 0);

      makeInteractiveRow(tr, {
        selected: state.stage === stageName,
        ariaLabel: `Etapa ${idx + 1}: ${area.label} ${stageLabel}, ${calls} vezes, ${formatUsdTotal(cost)}, ${fmtSec.format(sec)} s`,
        onActivate: () => {
          state.stage = stageName;
          state.limits.events = 10;
          syncFilterControls();
          renderFilteredSections();
          switchTab("generations");
        },
      });

      const stageCell = el("td", "ow-cell-main");
      const nameSpan = el("span", "ow-q-text", stageLabel);
      nameSpan.title = humanizeStage(stageName);
      stageCell.append(nameSpan);

      const areaCell = el("td", "ow-cell-area");
      areaCell.append(owAreaChip("", "", stageName));

      const callsCell = el("td", "num ow-cell-date ow-sub-val");
      callsCell.append(document.createTextNode(fmtInt.format(calls)));
      callsCell.append(el("span", "ow-mob-suffix", calls === 1 ? " vez" : " vezes"));

      const secondaryCell = el(
        "td",
        "num ow-cell-sub ow-sub-val",
        metric === "Custo" ? `${fmtSec.format(sec)} s` : formatUsdTotal(cost)
      );
      secondaryCell.setAttribute("data-label", metric === "Custo" ? "Tempo" : "Custo");

      const metricCell = owMetricCell({
        valueText: metric === "Custo" ? formatUsdTotal(cost) : `${fmtSec.format(sec)} s`,
        subText: `${fmtPct.format(pct)}%`,
        ratio: metric === "Custo" ? cost / maxCost : sec / maxSec,
        hue: area.hue,
        label: metric === "Custo" ? "Custo" : "Tempo",
      });

      tr.append(owRankCell(idx), stageCell, areaCell, callsCell, secondaryCell, metricCell);
      return tr;
    });

    const table = buildOwTable(
      [
        {label: "#", className: "ow-col-rank"},
        {label: "Etapa", className: "ow-col-q"},
        {label: "Área", className: "ow-col-area"},
        {label: "Vezes", num: true, className: "ow-col-date"},
        {label: metric === "Custo" ? "Tempo" : "Custo", num: true, className: "ow-col-sub"},
        {label: metric === "Custo" ? "Custo" : "Tempo", num: true, className: "ow-col-metric"},
      ],
      rows,
      "Nenhuma etapa registrada ainda."
    );
    const wrap = el("div", "ow-table-wrap");
    wrap.append(table);
    plate.append(wrap);

    const footer = owShowMoreFooter(
      shownEntries.length,
      entries.length,
      () => { state.limits.stages += 10; renderStages(summary); },
      () => { state.limits.stages = 10; renderStages(summary); }
    );
    if (footer) plate.append(footer);
    host.replaceChildren(plate);
  }

  function renderTraces(summary) {
    const host = $("monitor-traces");
    if (!host) return;
    const accent = "#165b3a";
    const entries = Object.entries(summary?.by_trace || {}).sort((a, b) =>
      String(b[1].last_timestamp || b[1].first_timestamp || "").localeCompare(String(a[1].last_timestamp || a[1].first_timestamp || ""))
    );

    const maxCost = Math.max(1e-9, ...entries.map(([, b]) => Number(b.estimated_cost_usd || 0)));
    const {plate} = owPlate(accent, 0.16, "ow-plate-full ow-plate-list");
    plate.append(owHead(accent, OW_ICONS.list, "Perguntas recentes", owChip(accent, [`${fmtInt.format(entries.length)} registradas`])));
    plate.append(el("p", "ow-tbl-hint", "Clique em uma linha para abrir as etapas da resposta."));

    const shownEntries = entries.slice(0, state.limits.traces);
    const rows = shownEntries.map(([tid, bucket], idx) => {
      const tr = document.createElement("tr");
      const qTitle = bucket.question || MISSING_QUESTION_LABEL;
      const area = resolveArea(bucket.name, bucket.route);
      const ts = bucket.last_timestamp || bucket.first_timestamp;
      const genCount = Number(bucket.generation_count || bucket.calls || 0);
      const replayed = isReplayedRecord(bucket);
      const cached = isCachedRecord(bucket);
      const noAi = Boolean(bucket.no_ai || ((replayed || cached) && genCount === 0));
      const cost = Number(bucket.estimated_cost_usd || 0);
      const sec = Number(bucket.seconds || 0);
      const ok = bucket.ok !== false && Number(bucket.error_calls || 0) === 0;

      if (tid !== "(sem-trace)") {
        makeInteractiveRow(tr, {
          selected: state.drawer.open && state.drawer.traceId === tid,
          ariaLabel: `Pergunta ${idx + 1}: ${qTitle}, ${area.label}, ${formatUsdDetail(cost)}, ${fmtSec.format(sec)} s`,
          onActivate: () => openTraceDrawer(tid),
        });
      } else {
        tr.className = "ow-tbl-row";
      }

      const qCell = el("td", "ow-cell-main");
      const qSpan = el("span", "ow-q-text", qTitle);
      qSpan.title = qTitle;
      qCell.append(qSpan);

      const areaCell = el("td", "ow-cell-area");
      areaCell.append(owAreaChip(bucket.name, bucket.route));

      const dateCell = el("td", "ow-cell-date ow-date-cell", formatRelativeDate(ts));
      dateCell.title = formatTimestamp(ts);

      const stepsCell = el("td", "ow-cell-extra");
      stepsCell.setAttribute("data-label", "Etapas");
      const stepsLabel = noAi
        ? "Reaproveitada"
        : `${fmtInt.format(genCount)} ${genCount === 1 ? "etapa" : "etapas"}`;
      const stepsChip = owChip("#546c5c", [stepsLabel]);
      stepsChip.classList.add("ow-area-chip");
      if (noAi && Number(bucket.original_calls || 0) > 0) {
        stepsChip.title = `Originalmente ${fmtInt.format(bucket.original_calls)} ${bucket.original_calls === 1 ? "etapa" : "etapas"}`;
      }
      stepsCell.append(stepsChip);

      const timeCell = el("td", "num ow-cell-sub ow-sub-val", `${fmtSec.format(sec)} s`);
      timeCell.setAttribute("data-label", "Tempo");
      if (noAi && Number(bucket.original_seconds || 0) > 0) {
        timeCell.title = `Tempo original: ${fmtSec.format(bucket.original_seconds)} s`;
      }

      const metricCell = owMetricCell({
        valueText: formatUsdDetail(cost),
        ratio: cost / maxCost,
        hue: area.hue,
        label: "Custo",
        noteText: noAi ? originalCostNote(bucket) : "",
      });

      const statusCell = el("td", "ow-cell-status");
      statusCell.setAttribute("data-label", "Resultado");
      let stHue = "#165b3a";
      let stText = "Concluída";
      if (!ok) {
        stHue = OW_LIGHT.down;
        stText = `${bucket.error_calls} erro(s)`;
      } else if (noAi) {
        stHue = "#546c5c";
        stText = noAiBadgeLabel(replayed, cached);
      }
      const stChip = owChip(stHue, [stText]);
      stChip.classList.add("ow-area-chip");
      statusCell.append(stChip);

      tr.append(owRankCell(idx), qCell, areaCell, dateCell, stepsCell, timeCell, metricCell, statusCell);
      return tr;
    });

    const table = buildOwTable(
      [
        {label: "#", className: "ow-col-rank"},
        {label: "Pergunta", className: "ow-col-q"},
        {label: "Área", className: "ow-col-area"},
        {label: "Data", className: "ow-col-date"},
        {label: "Etapas", className: "ow-col-extra"},
        {label: "Tempo", num: true, className: "ow-col-sub"},
        {label: "Custo", num: true, className: "ow-col-metric"},
        {label: "Resultado", className: "ow-col-status"},
      ],
      rows,
      "Nenhuma pergunta registrada até o momento."
    );
    const wrap = el("div", "ow-table-wrap");
    wrap.append(table);
    plate.append(wrap);

    const footer = owShowMoreFooter(
      shownEntries.length,
      entries.length,
      () => { state.limits.traces += 10; renderTraces(summary); },
      () => { state.limits.traces = 10; renderTraces(summary); }
    );
    if (footer) plate.append(footer);
    host.replaceChildren(plate);
  }

  function renderSessions(summary) {
    const host = $("monitor-sessions");
    if (!host) return;
    const accent = "#24724a";
    const sessions = Object.values(summary?.by_session || {}).sort((a, b) =>
      String(b.last_timestamp || "").localeCompare(String(a.last_timestamp || ""))
    );

    const {plate} = owPlate(accent, 0.16, "ow-plate-full ow-plate-list");
    plate.append(owHead(accent, OW_ICONS.chats, "Conversas", owChip(accent, [`${fmtInt.format(sessions.length)} conversas`])));
    plate.append(el("p", "ow-tbl-hint", "Perguntas feitas em sequência na mesma conversa."));

    if (!sessions.length) {
      plate.append(el("p", "monitor-empty", "Nenhuma conversa agrupada encontrada."));
      host.replaceChildren(plate);
      return;
    }

    const listWrap = el("div", "ow-sessions-grid");
    const shownSessions = sessions.slice(0, state.limits.sessions);
    shownSessions.forEach((sess, idx) => {
      const card = el("article", "ow-session-card");
      const head = el("div", "ow-session-head");
      const titleGroup = el("div", "ow-session-title-group");
      const rank = el("span", `ow-rank${idx < 3 ? " is-top" : ""}${idx === 0 ? " is-first" : ""}`, String(idx + 1));
      const titleText = sess.first_question || MISSING_QUESTION_LABEL;
      const h3 = el("h3", "ow-q-text ow-session-title", titleText);
      h3.title = titleText;
      titleGroup.append(rank, h3);

      const stats = el("div", "ow-session-stats");
      const promptBase = (sess.input_tokens || 0) + (sess.cache_read_tokens || 0);
      const cachePct = promptBase > 0 ? ((sess.cache_read_tokens || 0) / promptBase) * 100 : 0;
      const dateChip = owChip("#546c5c", [formatRelativeDate(sess.last_timestamp)]);
      dateChip.classList.add("ow-area-chip");
      dateChip.title = formatTimestamp(sess.last_timestamp);
      stats.append(dateChip);
      for (const pillTxt of [
        `${formatTokens(sess.trace_count)} pergunta(s)`,
        `Reuso ${fmtPct.format(cachePct)}%`,
        formatUsdTotal(sess.estimated_cost_usd || 0),
        `${fmtSec.format(sess.seconds || 0)} s`,
      ]) {
        const c = owChip(accent, [pillTxt]);
        c.classList.add("ow-area-chip");
        stats.append(c);
      }
      head.append(titleGroup, stats);
      card.append(head);

      const list = el("div", "ow-session-list");
      const byTrace = summary?.by_trace || {};
      const orderedIds = [...(sess.trace_ids || [])].reverse();
      for (const tid of orderedIds) {
        const tb = byTrace[tid] || {};
        const item = el("button", "ow-session-row");
        item.type = "button";
        item.setAttribute("data-ow-hover", "off");
        const qTitle = tb.question || MISSING_QUESTION_LABEL;
        const dt = el("span", "ow-date-cell", formatRelativeDate(tb.last_timestamp || tb.first_timestamp));
        dt.title = formatTimestamp(tb.last_timestamp || tb.first_timestamp);
        const qEl = el("span", "ow-session-q", qTitle);
        qEl.title = qTitle;
        item.append(
          dt,
          owAreaChip(tb.name, tb.route),
          qEl,
          el("span", "num nowrap ow-sub-val", `${fmtSec.format(tb.seconds || 0)} s`),
          el("span", "num nowrap ow-metric-val", formatUsdDetail(tb.estimated_cost_usd || 0))
        );
        item.addEventListener("click", () => openTraceDrawer(tid));
        list.append(item);
      }
      card.append(list);
      listWrap.append(card);
    });
    plate.append(listWrap);

    const footer = owShowMoreFooter(
      shownSessions.length,
      sessions.length,
      () => { state.limits.sessions += 10; renderSessions(summary); },
      () => { state.limits.sessions = 10; renderSessions(summary); }
    );
    if (footer) plate.append(footer);
    host.replaceChildren(plate);
  }

  function renderEvents(summary, allEvents) {
    const accent = "#1e8250";
    const filtered = [...allEvents]
      .reverse()
      .filter(ev => {
        if (state.stage && (ev.stage || "untagged") !== state.stage) return false;
        if (state.traceId && (ev.trace_id || "(sem-trace)") !== state.traceId) return false;
        if (state.status === "ok" && !ev.ok) return false;
        if (state.status === "error" && ev.ok) return false;
        return true;
      });

    const headHost = $("ow-events-head");
    if (headHost) {
      headHost.replaceChildren(
        owHead(accent, OW_ICONS.bolt, "Respostas por etapa", owChip(accent, [`${fmtInt.format(filtered.length)} registros`]))
      );
    }

    const shown = filtered.slice(0, state.limits.events);
    $("monitor-events-count").textContent =
      `Mostrando ${fmtInt.format(shown.length)} de ${fmtInt.format(filtered.length)} registros. Clique em uma linha para abrir os detalhes.`;

    const maxCost = Math.max(1e-9, ...filtered.map(ev => Number(ev.estimated_cost_usd || 0)));
    const rows = shown.map((ev, idx) => {
      const tr = document.createElement("tr");
      const tid = ev.trace_id || "(sem-trace)";
      const {area, stageLabel} = splitStageDisplay(ev.stage || "untagged");
      const traceQ = (tid !== "(sem-trace)" ? summary?.by_trace?.[tid]?.question : "") || ev.question || "";
      const mainLabel = traceQ || MISSING_QUESTION_LABEL;
      const cost = Number(ev.estimated_cost_usd || 0);
      const ts = ev.timestamp || ev.start_timestamp;

      if (tid !== "(sem-trace)") {
        makeInteractiveRow(tr, {
          ariaLabel: `Registro ${idx + 1}: ${mainLabel}, ${area.label} ${stageLabel}, ${formatUsdDetail(cost)}`,
          onActivate: () => openTraceDrawer(tid, ev.obs_id || ""),
        });
      } else {
        tr.className = "ow-tbl-row";
      }

      const mainCell = el("td", "ow-cell-main");
      const qSpan = el("span", "ow-q-text", mainLabel);
      qSpan.title = mainLabel;
      mainCell.append(qSpan);
      mainCell.append(el("span", "ow-stage-sub", stageLabel));

      const areaCell = el("td", "ow-cell-area");
      areaCell.append(owAreaChip("", ev.route, ev.stage));

      const dateCell = el("td", "ow-cell-date ow-date-cell", formatRelativeDate(ts));
      dateCell.title = formatTimestamp(ts);

      const timeCell = el("td", "num ow-cell-sub ow-sub-val", formatDurationMs(ev.ms, ev.seconds));
      timeCell.setAttribute("data-label", "Tempo");

      const metricCell = owMetricCell({
        valueText: formatUsdDetail(cost),
        ratio: cost / maxCost,
        hue: area.hue,
        label: "Custo",
        noteText: ev.type === "event" ? originalCostNote(ev) : "",
      });

      const statusCell = el("td", "ow-cell-status");
      statusCell.setAttribute("data-label", "Resultado");
      const evReplayed = isReplayedRecord(ev);
      const evCached = isCachedRecord(ev);
      const evNoAi = ev.type === "event" && (evReplayed || evCached);
      const stChip = owChip(
        !ev.ok ? OW_LIGHT.down : (evNoAi ? "#546c5c" : accent),
        [!ev.ok ? "Erro" : (evNoAi ? noAiBadgeLabel(evReplayed, evCached) : "Sucesso")]
      );
      stChip.classList.add("ow-area-chip");
      if (!ev.ok && ev.error) stChip.title = ev.error;
      statusCell.append(stChip);

      tr.append(owRankCell(idx), mainCell, areaCell, dateCell, timeCell, metricCell, statusCell);
      return tr;
    });

    const host = $("monitor-events");
    const table = buildOwTable(
      [
        {label: "#", className: "ow-col-rank"},
        {label: "Pergunta e etapa", className: "ow-col-q"},
        {label: "Área", className: "ow-col-area"},
        {label: "Data", className: "ow-col-date"},
        {label: "Tempo", num: true, className: "ow-col-sub"},
        {label: "Custo", num: true, className: "ow-col-metric"},
        {label: "Resultado", className: "ow-col-status"},
      ],
      rows,
      "Nenhum registro corresponde aos filtros selecionados."
    );
    host.replaceChildren(table);
    const footer = owShowMoreFooter(
      shown.length,
      filtered.length,
      () => { state.limits.events += 10; renderEvents(summary, allEvents); },
      () => { state.limits.events = 10; renderEvents(summary, allEvents); }
    );
    if (footer) host.append(footer);
  }

  function syncStageSelect(summary) {
    const select = $("monitor-filter-stage");
    const stages = Object.keys(summary?.by_stage || {}).sort();
    const current = state.stage;
    select.replaceChildren(el("option", "", "Todas as etapas"));
    select.firstElementChild.value = "";
    for (const st of stages) {
      const opt = el("option", "", humanizeStage(st));
      opt.value = st;
      select.append(opt);
    }
    select.value = stages.includes(current) ? current : "";
    if (select.value !== current) state.stage = "";
  }

  function syncFilterControls() {
    $("monitor-filter-stage").value = state.stage;
    $("monitor-filter-status").value = state.status;
    const pill = $("monitor-trace-pill");
    if (state.traceId) {
      pill.textContent = "Filtro: pergunta selecionada";
      pill.title = state.traceId;
      pill.hidden = false;
    } else {
      pill.hidden = true;
    }
    $("monitor-clear-filters").hidden = !state.stage && !state.traceId && state.status === "all";
  }

  function computeTablesSig(events, summary) {
    const lastEv = events[events.length - 1];
    const stageKeys = Object.keys(summary?.by_stage || {}).length;
    const traceKeys = Object.keys(summary?.by_trace || {}).length;
    return [
      events.length,
      lastEv?.obs_id || lastEv?.timestamp || "",
      stageKeys,
      traceKeys,
      state.stage,
      state.traceId,
      state.status,
      owState.stagesMetric,
      state.limits.stages,
      state.limits.traces,
      state.limits.sessions,
      state.limits.events,
      state.drawer.open ? state.drawer.traceId : "",
    ].join("|");
  }

  function renderFilteredSections() {
    if (!state.payload) return;
    const {events = [], summary = {}} = state.payload;
    owState.tablesSig = computeTablesSig(events, summary);
    renderStages(summary);
    renderTraces(summary);
    renderSessions(summary);
    renderEvents(summary, events);
  }

  function renderAll() {
    if (state.stats) {
      const nextStatsSig = JSON.stringify(state.stats);
      if (nextStatsSig !== owState.statsSig) {
        owState.statsSig = nextStatsSig;
        renderOwTokenUsage(state.stats);
        renderOwRevenuePulse(state.stats);
        renderOwUsageMeters(state.stats);
        renderOwGoalRings(state.stats);
        renderOwQuality(state.stats);
        renderFrequentQuestionsTable(state.stats.frequent_questions);
        renderTopQuestionsTable("admin-top-expensive", state.stats.top_expensive, {
          title: "10 perguntas mais caras",
          hint: "Clique em uma pergunta para ver as etapas da resposta.",
          icon: OW_ICONS.coin,
          accent: "#165b3a",
          primary: "cost",
        });
        renderTopQuestionsTable("admin-top-slowest", state.stats.top_slowest, {
          title: "10 perguntas mais lentas",
          hint: "Clique em uma pergunta para ver onde o tempo foi gasto.",
          icon: OW_ICONS.gauge,
          accent: "#24724a",
          primary: "time",
        });
      }
    }
    const nextCreditsSig = JSON.stringify(state.credits || null);
    if (nextCreditsSig !== owState.creditsSig) {
      owState.creditsSig = nextCreditsSig;
      renderOwCredits(state.credits);
    }
    if (state.payload) {
      const {events = [], summary = {}} = state.payload;
      const nextEventsSig = `${events.length}:${events[events.length - 1]?.obs_id || events[events.length - 1]?.timestamp || ""}:${state.stats?.latency?.avg_seconds || 0}`;
      if (nextEventsSig !== owState.eventsSig) {
        owState.eventsSig = nextEventsSig;
        renderOwApiHealth(state.stats, state.payload);
      }
      const traceEntries = Object.entries(summary?.by_trace || {})
        .sort((a, b) => String(a[1].last_timestamp || a[1].first_timestamp || "").localeCompare(String(b[1].last_timestamp || b[1].first_timestamp || "")))
        .slice(-24);
      const nextHistSig = traceEntries
        .map(([tid, b]) => `${tid}:${b.last_timestamp || ""}:${b.estimated_cost_usd || 0}:${b.seconds || 0}:${b.ok === false ? 0 : 1}`)
        .join("|");
      if (nextHistSig !== owState.histSig || !traceEntries.length) {
        owState.histSig = nextHistSig || "__empty__";
        renderHistogram(summary);
      }
      renderHeader(summary, events);
      syncStageSelect(summary);
      syncFilterControls();
      const nextTablesSig = computeTablesSig(events, summary);
      if (nextTablesSig !== owState.tablesSig) {
        renderFilteredSections();
      }
    }
  }

  // ---------------- Gaveta de detalhes da pergunta ----------------

  function closeTraceDrawer() {
    state.drawer.open = false;
    $("trace-drawer").hidden = true;
    document.body.classList.remove("drawer-open");
    renderTraces(state.payload?.summary || {});
  }

  async function openTraceDrawer(traceId, focusObsId = "") {
    if (!traceId || traceId === "(sem-trace)") return;
    state.drawer.open = true;
    state.drawer.traceId = traceId;
    state.drawer.detail = null;
    state.drawer.selectedObsId = focusObsId || "";
    state.drawer.obsSubTab = "prompt";
    state.drawer.promptSearch = "";
    state.drawer.promptRole = "all";
    state.drawer.promptMsgIdx = 0;
    state.drawer.promptRaw = false;

    $("trace-drawer").hidden = false;
    document.body.classList.add("drawer-open");
    $("drawer-title").textContent = "Etapas da resposta";
    $("drawer-badges").replaceChildren();
    $("drawer-io").replaceChildren();
    $("drawer-waterfall").replaceChildren(el("p", "monitor-empty", "Carregando etapas da pergunta…"));
    $("drawer-obs-detail").replaceChildren();
    renderTraces(state.payload?.summary || {});

    try {
      const res = await fetch(`/api/llm/trace?id=${encodeURIComponent(traceId)}`, {cache: "no-store"});
      if (res.status === 401 || res.status === 404) {
        if (res.status === 401) {
          window.location.href = "/admin/login";
          return;
        }
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const detail = await res.json();
      if (!state.drawer.open || state.drawer.traceId !== traceId) return;
      state.drawer.detail = detail;
      const obsList = detail.observations || [];
      if (!state.drawer.selectedObsId || !obsList.some(o => o.id === state.drawer.selectedObsId)) {
        const firstGen = obsList.find(o => o.type === "generation");
        state.drawer.selectedObsId = (firstGen || obsList[0])?.id || "";
      }
      renderDrawer();
    } catch (err) {
      $("drawer-waterfall").replaceChildren(
        el("p", "monitor-empty", `Não foi possível carregar os detalhes desta pergunta: ${err.message}`)
      );
    }
  }

  function renderDrawer() {
    const detail = state.drawer.detail;
    if (!detail) return;
    const totals = detail.totals || {};
    const obsList = detail.observations || [];
    const out = detail.output && typeof detail.output === "object" ? detail.output : {};
    const hasReplayObs = obsList.some(
      o => o.stage === "ask_replay_hit" || o.name === "ask_replay_hit" || o.replayed
    );
    const hasCacheObs = obsList.some(
      o =>
        o.stage === "ask_cache_hit" ||
        o.stage === "dashboard_cache_hit" ||
        o.name === "ask_cache_hit" ||
        o.name === "dashboard_cache_hit" ||
        o.cached_response
    );
    const replayed = Boolean(detail.replayed || detail.replay || out.replayed || out.replay || hasReplayObs);
    const cached = Boolean(detail.cached_response || out.cached_response || hasCacheObs);
    const genCount = Number(totals.generations || 0);
    const noAi = Boolean((detail.no_ai || replayed || cached) && genCount === 0);

    $("drawer-title").textContent = `Etapas da resposta · ${humanizeRouteName(detail.name, detail.route)}`;
    const ok = detail.ok !== false && Number(totals.error_calls || 0) === 0;
    const statusPill = $("drawer-status-pill");
    if (!ok) {
      statusPill.textContent = `${totals.error_calls || 1} erro(s)`;
      statusPill.className = "monitor-status-err";
    } else if (noAi) {
      statusPill.textContent = noAiBadgeLabel(replayed, cached);
      statusPill.className = "monitor-status-reused";
    } else {
      statusPill.textContent = "Concluída";
      statusPill.className = "monitor-status-ok";
    }

    const badges = $("drawer-badges");
    badges.replaceChildren();
    const promptBase = (totals.input_tokens || 0) + (totals.cache_read_tokens || 0);
    const cachePct = promptBase > 0 ? ((totals.cache_read_tokens || 0) / promptBase) * 100 : 0;
    const badgeList = [
      `Código ${detail.trace_id}`,
      detail.session_id ? `Conversa ${detail.session_id}` : "Pergunta avulsa",
      noAi ? "Reaproveitada" : `${obsList.length} etapa(s)`,
      `${formatDurationMs(detail.ms, detail.seconds)}`,
    ];
    if (!noAi) {
      badgeList.push(`Reuso ${fmtPct.format(cachePct)}%`);
    }
    badgeList.push(formatUsdDetail(totals.estimated_cost_usd || 0));

    const origCalls = Number(out.original_calls || detail.original_calls || 0);
    const origSec = Number(out.original_seconds || detail.original_seconds || 0);
    const origCost = Number(out.original_cost_usd || detail.original_cost_usd || 0);
    if (noAi && origCalls > 0) {
      badgeList.push(`Original: ${fmtInt.format(origCalls)} ${origCalls === 1 ? "etapa" : "etapas"}`);
    }
    if (noAi && origSec > 0) {
      badgeList.push(`Tempo original ${fmtSec.format(origSec)} s`);
    }
    if (noAi && origCost > 0) {
      badgeList.push(`Custo original ${formatUsdDetail(origCost)}`);
    }

    for (const txt of badgeList) {
      badges.append(el("span", "monitor-chip", txt));
    }

    const lfLink = $("drawer-lf-link");
    const lfHref = langfuseTraceUrl(detail, detail.trace_id);
    if (detail.langfuse_configured && lfHref) {
      lfLink.href = lfHref;
      lfLink.hidden = false;
    } else {
      lfLink.hidden = true;
    }

    renderDrawerIO(detail);
    renderDrawerWaterfall(detail);
    renderDrawerObservation();
  }

  function renderDrawerIO(detail) {
    const container = $("drawer-io");
    container.replaceChildren();

    const makeBox = (title, value, extraMeta) => {
      const card = el("div", "drawer-io-card");
      const head = el("div", "drawer-io-head");
      head.append(el("strong", "", title), copyButton(() => formatJson(value)));
      card.append(head);
      if (extraMeta) card.append(el("small", "monitor-hint", extraMeta));
      const pre = el("pre", "code-pre code-pre-sm", formatJson(value));
      card.append(pre);
      return card;
    };

    const inp = detail.input;
    let inpText = typeof inp === "object" && inp && inp.question ? inp.question : inp;
    if (!inpText) {
      for (const obs of detail.observations || []) {
        const userMsg = (obs.prompt_messages || []).find(m => m.role === "user");
        const candidate = String(userMsg?.content || userMsg?.preview || "").trim();
        if (candidate) {
          inpText = candidate
            .replace(/^(?:Pergunta do usuário|Pedido)\s*:\s*/i, "")
            .split("<documento")[0]
            .split("\n")[0]
            .trim();
          break;
        }
      }
    }
    const inpMeta = typeof inp === "object" && inp
      ? [
          inp.mode && `modo=${inp.mode}`,
          inp.domain && `área=${inp.domain}`,
          inp.history_turns ? `histórico=${inp.history_turns} turno(s)` : "",
        ].filter(Boolean).join(" · ")
      : "";

    const out = detail.output;
    const outText = typeof out === "object" && out && (out.answer || out.title)
      ? (out.answer || out.title)
      : out;
    const outObj = typeof out === "object" && out ? out : {};
    const origCostTxt = originalCostNote(outObj) || originalCostNote(detail);
    const origSecVal = Number(outObj.original_seconds || detail.original_seconds || 0);
    const origCallsVal = Number(outObj.original_calls || detail.original_calls || 0);
    const outMeta = typeof out === "object" && out
      ? [
          out.cached_response ? "vinda do cache (sem gastar IA)" : "",
          (out.replayed || out.replay) ? "resposta gravada (sem gastar IA)" : "",
          origCallsVal > 0 ? `${fmtInt.format(origCallsVal)} etapa(s) originais` : "",
          origSecVal > 0 ? `tempo original ${fmtSec.format(origSecVal)} s` : "",
          origCostTxt,
          out.views?.length ? `visões: ${out.views.join(", ")}` : "",
          out.sources_count ? `${out.sources_count} fonte(s)` : "",
        ].filter(Boolean).join(" · ")
      : "";

    container.append(
      makeBox("Pergunta enviada", inpText || MISSING_QUESTION_LABEL, inpMeta),
      makeBox("Resposta gerada", outText || detail.error || "Não registrada", outMeta)
    );
  }

  function renderDrawerWaterfall(detail) {
    const container = $("drawer-waterfall");
    const obsList = detail.observations || [];
    const totals = detail.totals || {};
    const out = detail.output && typeof detail.output === "object" ? detail.output : {};
    const isNoAi = Boolean(
      (detail.no_ai || isReplayedRecord(detail) || isCachedRecord(detail) || out.replayed || out.replay || out.cached_response) &&
      Number(totals.generations || 0) === 0
    );
    const origSec = Number(out.original_seconds || detail.original_seconds || 0);
    $("drawer-wf-summary").textContent = isNoAi
      ? `Reaproveitada sem chamada de IA · ${obsList.length} evento(s) · total ${formatDurationMs(detail.ms, detail.seconds)}${origSec > 0 ? ` (original ${fmtSec.format(origSec)} s)` : ""}`
      : `${totals.generations || 0} etapa(s) com IA · ${totals.spans || 0} tarefa(s) · ${totals.events || 0} evento(s) · total ${formatDurationMs(detail.ms, detail.seconds)}`;

    if (!obsList.length) {
      container.replaceChildren(el("p", "monitor-empty", "Nenhuma etapa interna registrada para esta pergunta."));
      return;
    }

    const obsById = Object.fromEntries(obsList.map(o => [o.id, o]));
    const depthOf = obs => {
      let d = 0;
      let cur = obs;
      const seen = new Set();
      while (cur?.parent_observation_id && obsById[cur.parent_observation_id] && !seen.has(cur.id)) {
        seen.add(cur.id);
        cur = obsById[cur.parent_observation_id];
        d++;
      }
      return Math.min(d, 4);
    };

    const maxTimelineMs = Math.max(
      Number(detail.ms || 0),
      ...obsList.map(o => Number(o.offset_ms || 0) + Number(o.duration_ms || 0)),
      1
    );

    const rows = obsList.map(obs => {
      const row = el("button", "waterfall-row");
      row.type = "button";
      if (obs.id === state.drawer.selectedObsId) row.classList.add("is-selected");
      const depth = depthOf(obs);

      const labelWrap = el("div", "waterfall-label");
      labelWrap.style.paddingLeft = `${depth * 18}px`;
      const otype = (obs.type || "span").toLowerCase();
      const badgeLabel = otype === "generation" ? "IA" : (otype === "event" ? "EVENTO" : "ETAPA");
      const badge = el("span", `obs-type-badge is-${otype}`, badgeLabel);
      const nameSpan = el("span", "waterfall-name", humanizeStage(obs.name || obs.stage || "Etapa"));
      labelWrap.append(badge, nameSpan);
      if (otype === "generation" && Number(obs.cache_read_tokens || 0) > 0) {
        labelWrap.append(el("span", "monitor-chip obs-chip-cached", "Reuso"));
      }
      if (obs.ok === false) {
        labelWrap.append(el("span", "monitor-status-err", "Erro"));
      }

      const track = el("div", "waterfall-track");
      const leftPct = Math.min(96, Math.max(0, (Number(obs.offset_ms || 0) / maxTimelineMs) * 100));
      const rawWidthPct = (Number(obs.duration_ms || 0) / maxTimelineMs) * 100;
      const widthPct = Math.max(otype === "event" ? 1.5 : 2.5, Math.min(100 - leftPct, rawWidthPct));
      const bar = el("span", `waterfall-bar is-${otype}${obs.ok === false ? " is-error" : ""}`);
      bar.style.left = `${leftPct.toFixed(2)}%`;
      bar.style.width = `${widthPct.toFixed(2)}%`;
      track.append(bar);

      const metrics = el("div", "waterfall-metrics");
      metrics.append(el("strong", "nowrap", formatDurationMs(obs.duration_ms, obs.seconds)));
      if (otype === "generation") {
        metrics.append(el("small", "nowrap", formatUsdDetail(obs.estimated_cost_usd || 0)));
      } else {
        metrics.append(el("small", "nowrap", `+${Math.round(obs.offset_ms || 0)} ms`));
      }

      row.append(labelWrap, track, metrics);
      row.addEventListener("click", () => {
        state.drawer.selectedObsId = obs.id;
        state.drawer.obsSubTab = otype === "generation" ? "prompt" : "io";
        state.drawer.promptSearch = "";
        state.drawer.promptRole = "all";
        state.drawer.promptMsgIdx = 0;
        renderDrawerWaterfall(detail);
        renderDrawerObservation();
      });
      return row;
    });

    container.replaceChildren(...rows);
  }

  function renderDrawerObservation() {
    const container = $("drawer-obs-detail");
    const detail = state.drawer.detail;
    const obs = (detail?.observations || []).find(o => o.id === state.drawer.selectedObsId);
    if (!obs) {
      container.replaceChildren(el("p", "monitor-empty", "Selecione uma etapa na linha do tempo acima."));
      return;
    }

    container.replaceChildren();
    const otype = (obs.type || "span").toLowerCase();

    const head = el("div", "drawer-card-head");
    const titleBox = el("div", "drawer-obs-title");
    const typeLabel = otype === "generation" ? "ETAPA IA" : (otype === "event" ? "EVENTO" : "ETAPA");
    titleBox.append(
      el("span", `obs-type-badge is-${otype}`, typeLabel),
      el("h3", "", humanizeStage(obs.name || obs.stage || "Etapa"))
    );
    const pills = el("div", "drawer-badges");
    if (obs.model) pills.append(el("span", "monitor-chip", obs.model));
    if (Number(obs.cache_read_tokens || 0) > 0) pills.append(el("span", "monitor-chip obs-chip-cached", "Com reuso de cache"));
    if (obs.tok_per_sec) pills.append(el("span", "monitor-chip", `${fmtPct.format(obs.tok_per_sec)} unid./s`));
    pills.append(el("span", "monitor-chip", formatDurationMs(obs.duration_ms, obs.seconds)));
    if (otype === "generation") pills.append(el("span", "monitor-chip", formatUsdDetail(obs.estimated_cost_usd || 0)));
    head.append(titleBox, pills);
    container.append(head);

    if (otype !== "generation") {
      renderSpanOrEventDetail(container, obs);
      return;
    }

    const tabs = el("div", "monitor-tabs drawer-subtabs");
    for (const [key, label] of [
      ["prompt", `Texto enviado (${obs.prompt_messages?.length || obs.messages_count || 0} mensagens)`],
      ["completion", `Resposta gerada (${formatTokens(obs.output_tokens)} unid.)`],
      ["usage", "Consumo e dados completos"],
    ]) {
      const btn = el("button", `monitor-tab${state.drawer.obsSubTab === key ? " is-active" : ""}`, label);
      btn.type = "button";
      btn.addEventListener("click", () => {
        state.drawer.obsSubTab = key;
        renderDrawerObservation();
      });
      tabs.append(btn);
    }
    container.append(tabs);

    const body = el("div", "drawer-obs-body");
    container.append(body);

    if (state.drawer.obsSubTab === "completion") {
      renderGenerationCompletion(body, obs);
    } else if (state.drawer.obsSubTab === "usage") {
      renderGenerationUsageAndRaw(body, obs);
    } else {
      renderGenerationPromptInspector(body, obs);
    }
  }

  function renderSpanOrEventDetail(container, obs) {
    const grid = el("div", "drawer-io-grid");
    const mk = (title, val) => {
      const card = el("div", "drawer-io-card");
      const h = el("div", "drawer-io-head");
      h.append(el("strong", "", title), copyButton(() => formatJson(val)));
      card.append(h, el("pre", "code-pre", formatJson(val)));
      return card;
    };
    grid.append(mk("Dados de entrada", obs.input), mk("Resultado da etapa", obs.error || obs.output));
    container.append(grid);

    const rawDetails = el("details", "drawer-raw-details");
    rawDetails.append(el("summary", "", "Registro completo da etapa"));
    rawDetails.append(el("pre", "code-pre", formatJson(obs)));
    container.append(rawDetails);
  }

  function renderGenerationPromptInspector(body, obs) {
    const msgs = obs.prompt_messages || [];
    const roleBreakdown = obs.role_breakdown || {};

    const summaryGrid = el("div", "prompt-summary-grid");

    const chartCard = el("div", "prompt-chart-card");
    const chartHead = el("div", "drawer-io-head");
    chartHead.append(
      el("strong", "", "Volume por mensagem"),
      el("small", "monitor-hint", `${formatTokens(obs.input_tokens + obs.cache_read_tokens + obs.cache_creation_tokens)} unid. enviadas`)
    );
    chartCard.append(chartHead);

    const barTrack = el("div", "prompt-msg-chart");
    if (msgs.length) {
      const totalMsgChars = msgs.reduce((s, m) => s + Number(m.chars || 0), 0) || 1;
      for (const m of msgs) {
        const share = Math.max(2, (Number(m.chars || 0) / totalMsgChars) * 100);
        const seg = el("button", `prompt-msg-seg role-${m.role}${m.cached_hint ? " is-cached" : ""}`);
        seg.type = "button";
        seg.style.width = `${share}%`;
        seg.title = `#${m.index} · ${ROLE_LABELS[m.role] || m.role} · ~${formatTokens(m.est_tokens)} unid.${m.cached_hint ? " (reaproveitado)" : ""}\n${m.preview}`;
        seg.addEventListener("click", () => {
          state.drawer.promptRole = "all";
          state.drawer.promptSearch = "";
          state.drawer.promptMsgIdx = m.index - 1;
          renderDrawerObservation();
        });
        barTrack.append(seg);
      }
    } else {
      barTrack.append(el("span", "monitor-hint", "Sem divisão de mensagens registrada."));
    }
    chartCard.append(barTrack);

    const legend = el("div", "prompt-role-legend");
    for (const [role, color] of Object.entries(ROLE_COLORS)) {
      const item = el("span", "prompt-legend-item");
      const dot = el("i");
      dot.style.background = color;
      item.append(dot, ROLE_LABELS[role]);
      legend.append(item);
    }
    const cachedLegend = el("span", "prompt-legend-item");
    cachedLegend.append(el("i", "is-cached-swatch"), "Reaproveitado");
    legend.append(cachedLegend);
    chartCard.append(legend);

    const statsCard = el("div", "prompt-meta-card");
    const promptTotal = Number(obs.input_tokens || 0) + Number(obs.cache_read_tokens || 0) + Number(obs.cache_creation_tokens || 0);
    const uncachedPct = promptTotal > 0 ? (Number(obs.input_tokens || 0) / promptTotal) * 100 : 0;
    const cachedPct = promptTotal > 0 ? (Number(obs.cache_read_tokens || 0) / promptTotal) * 100 : 0;
    const statsRows = [
      ["Entrada nova", `${formatTokens(obs.input_tokens)} (${fmtPct.format(uncachedPct)}%)`],
      ["Reuso de cache", `${formatTokens(obs.cache_read_tokens)} (${fmtPct.format(cachedPct)}%)`],
      ["Gravação cache", formatTokens(obs.cache_creation_tokens)],
      ["Saída", formatTokens(obs.output_tokens)],
      ["Custo est.", formatUsdDetail(obs.estimated_cost_usd || 0)],
      ["Ferramentas", String(obs.tools_names?.length || obs.tools_count || 0)],
    ];
    const dl = el("dl", "prompt-kv-list");
    for (const [k, v] of statsRows) {
      dl.append(el("dt", "", k), el("dd", "num", v));
    }
    statsCard.append(el("strong", "prompt-subhead", "Consumo & Cache"), dl);

    const roleCard = el("div", "prompt-meta-card");
    const roleTable = el("table", "prompt-role-table");
    const rHead = document.createElement("thead");
    const rHr = document.createElement("tr");
    rHr.append(el("th", "", "Por tipo"), el("th", "num", "%"), el("th", "num", "#"));
    rHead.append(rHr);
    const rBody = document.createElement("tbody");
    for (const role of ["system", "assistant", "tool", "user"]) {
      const rb = roleBreakdown[role] || {count: 0, pct: 0};
      const tr = document.createElement("tr");
      const tdRole = document.createElement("td");
      tdRole.append(el("span", `role-badge role-${role}`, ROLE_LABELS[role]));
      tr.append(tdRole, el("td", "num", `${fmtPct.format(rb.pct || 0)}%`), el("td", "num", String(rb.count || 0)));
      rBody.append(tr);
    }
    roleTable.append(rHead, rBody);
    roleCard.append(roleTable);

    summaryGrid.append(chartCard, statsCard, roleCard);
    body.append(summaryGrid);

    if (!msgs.length) {
      body.append(
        el(
          "p",
          "monitor-empty",
          "O conteúdo detalhado das mensagens não foi salvo para esta etapa."
        )
      );
      return;
    }

    const browser = el("div", "prompt-browser");
    const leftPane = el("div", "prompt-list-pane");
    const searchBar = el("div", "prompt-search-bar");
    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.className = "prompt-search-input";
    searchInput.placeholder = "Buscar nas mensagens…";
    searchInput.value = state.drawer.promptSearch;

    const roleSelect = el("select", "monitor-select");
    for (const [val, label] of [
      ["all", "Todos os tipos"],
      ["system", "Instruções"],
      ["user", "Usuário"],
      ["assistant", "Assistente"],
      ["tool", "Dados consultados"],
    ]) {
      const opt = el("option", "", label);
      opt.value = val;
      roleSelect.append(opt);
    }
    roleSelect.value = state.drawer.promptRole;
    searchBar.append(searchInput, roleSelect);

    const listEl = el("div", "prompt-msg-list");
    leftPane.append(searchBar, listEl);
    const rightPane = el("div", "prompt-viewer-pane");
    browser.append(leftPane, rightPane);
    body.append(browser);

    function renderBrowserPanels() {
      const q = state.drawer.promptSearch.trim().toLowerCase();
      const filtered = msgs.filter(m => {
        if (state.drawer.promptRole !== "all" && m.role !== state.drawer.promptRole) return false;
        if (!q) return true;
        const hay = `${m.preview || ""} ${m.content || ""} ${formatJson(m.tool_calls || "")}`.toLowerCase();
        return hay.includes(q);
      });

      if (state.drawer.promptMsgIdx >= filtered.length) {
        state.drawer.promptMsgIdx = Math.max(0, filtered.length - 1);
      }
      const selectedMsg = filtered[state.drawer.promptMsgIdx] || null;

      listEl.replaceChildren();
      filtered.forEach((m, i) => {
        const row = el("button", `prompt-msg-item${i === state.drawer.promptMsgIdx ? " is-selected" : ""}`);
        row.type = "button";
        const top = el("div", "prompt-msg-item-top");
        top.append(
          el("span", "prompt-msg-num", `#${m.index}`),
          el("span", `role-badge role-${m.role}`, ROLE_LABELS[m.role] || m.role)
        );
        if (m.cached_hint) top.append(el("span", "monitor-chip obs-chip-cached", "reuso"));
        top.append(el("small", "prompt-msg-tok", `~${formatTokens(m.est_tokens)} unid.`));

        const prev = el("div", "prompt-msg-preview", m.preview);
        row.append(top, prev);
        if (m.tool_calls?.length) {
          const tcNames = m.tool_calls.map(tc => humanizeStage(`tool:${tc.name}`)).filter(Boolean).join(", ");
          row.append(el("div", "prompt-msg-tools", `${m.tool_calls.length} consulta(s): ${tcNames}`));
        }
        row.addEventListener("click", () => {
          state.drawer.promptMsgIdx = i;
          renderBrowserPanels();
        });
        listEl.append(row);
      });
      if (!filtered.length) {
        listEl.append(el("p", "monitor-empty", "Nenhuma mensagem corresponde ao filtro."));
      }

      const viewerHead = el("div", "prompt-viewer-head");
      const navGroup = el("div", "prompt-viewer-nav");
      const prevBtn = el("button", "monitor-btn monitor-btn-sm", "‹");
      prevBtn.type = "button";
      prevBtn.disabled = state.drawer.promptMsgIdx <= 0;
      prevBtn.addEventListener("click", () => {
        state.drawer.promptMsgIdx = Math.max(0, state.drawer.promptMsgIdx - 1);
        renderBrowserPanels();
      });
      const nextBtn = el("button", "monitor-btn monitor-btn-sm", "›");
      nextBtn.type = "button";
      nextBtn.disabled = state.drawer.promptMsgIdx >= filtered.length - 1;
      nextBtn.addEventListener("click", () => {
        state.drawer.promptMsgIdx = Math.min(filtered.length - 1, state.drawer.promptMsgIdx + 1);
        renderBrowserPanels();
      });
      const counter = el(
        "span",
        "monitor-hint",
        filtered.length ? `Mensagem ${state.drawer.promptMsgIdx + 1} de ${filtered.length}` : "0 mensagens"
      );
      navGroup.append(prevBtn, counter, nextBtn);

      const viewActions = el("div", "prompt-viewer-actions");
      const rawBtn = el("button", `monitor-btn monitor-btn-sm${state.drawer.promptRaw ? " is-active" : ""}`, "Registro completo");
      rawBtn.type = "button";
      rawBtn.addEventListener("click", () => {
        state.drawer.promptRaw = !state.drawer.promptRaw;
        renderBrowserPanels();
      });
      viewActions.append(
        copyButton(() => (selectedMsg ? (state.drawer.promptRaw ? formatJson(selectedMsg) : selectedMsg.content || formatJson(selectedMsg.tool_calls)) : "")),
        rawBtn
      );
      viewerHead.append(navGroup, viewActions);

      const viewerBody = el("div", "prompt-viewer-body");
      if (selectedMsg) {
        if (state.drawer.promptRaw) {
          viewerBody.append(el("pre", "code-pre", formatJson(selectedMsg)));
        } else {
          const metaLine = el("div", "prompt-viewer-meta");
          metaLine.append(el("span", `role-badge role-${selectedMsg.role}`, ROLE_LABELS[selectedMsg.role] || selectedMsg.role));
          metaLine.append(el("span", "monitor-chip", `${formatTokens(selectedMsg.chars)} caracteres · ~${formatTokens(selectedMsg.est_tokens)} unid.`));
          viewerBody.append(metaLine);
          if (selectedMsg.content) {
            viewerBody.append(el("pre", "code-pre prompt-content-pre", selectedMsg.content));
          }
          if (selectedMsg.tool_calls?.length) {
            for (const tc of selectedMsg.tool_calls) {
              const tcCard = el("div", "tool-call-card");
              tcCard.append(
                el("strong", "", humanizeStage(`tool:${tc.name}`)),
                el("pre", "code-pre", formatJson(tc.input))
              );
              viewerBody.append(tcCard);
            }
          }
        }
      } else {
        viewerBody.append(el("p", "monitor-empty", "Selecione uma mensagem à esquerda."));
      }
      rightPane.replaceChildren(viewerHead, viewerBody);
    }

    searchInput.addEventListener("input", e => {
      state.drawer.promptSearch = e.target.value;
      state.drawer.promptMsgIdx = 0;
      renderBrowserPanels();
    });
    roleSelect.addEventListener("change", e => {
      state.drawer.promptRole = e.target.value;
      state.drawer.promptMsgIdx = 0;
      renderBrowserPanels();
    });
    renderBrowserPanels();
  }

  function renderGenerationCompletion(body, obs) {
    const blocks = obs.completion_blocks || [];
    if (!blocks.length) {
      if (obs.error) {
        body.append(el("pre", "code-pre", obs.error));
      } else if (obs.tool_calls_returned?.length) {
        body.append(el("p", "monitor-hint", `Consultas solicitadas: ${obs.tool_calls_returned.map(t => humanizeStage(`tool:${t}`)).join(", ")}`));
      } else {
        body.append(el("p", "monitor-empty", "Sem texto de resposta detalhado para esta etapa."));
      }
      return;
    }

    const head = el("div", "drawer-io-head");
    head.append(
      el("strong", "", `Resposta gerada (${formatTokens(obs.output_tokens)} unid.)`),
      copyButton(() => formatJson(blocks))
    );
    body.append(head);

    for (const block of blocks) {
      if (block.type === "text") {
        body.append(el("pre", "code-pre prompt-content-pre", block.text || ""));
      } else if (block.type === "tool_use") {
        const card = el("div", "tool-call-card");
        card.append(
          el("strong", "", humanizeStage(`tool:${block.name}`)),
          el("pre", "code-pre", formatJson(block.input))
        );
        body.append(card);
      } else {
        body.append(el("pre", "code-pre", formatJson(block)));
      }
    }
  }

  function renderGenerationUsageAndRaw(body, obs) {
    const head = el("div", "drawer-io-head");
    head.append(el("strong", "", "Números e registro da etapa"), copyButton(() => formatJson(obs)));
    body.append(head);

    const grid = el("div", "drawer-usage-grid");
    for (const [k, v] of [
      ["Etapa", humanizeStage(obs.stage || obs.name || "—")],
      ["Modelo", obs.model || "—"],
      ["Entrada nova", formatTokens(obs.input_tokens)],
      ["Reuso de cache", formatTokens(obs.cache_read_tokens)],
      ["Gravação cache", formatTokens(obs.cache_creation_tokens)],
      ["Saída", formatTokens(obs.output_tokens)],
      ["Volume total", formatTokens(obs.total_tokens)],
      ["Velocidade", obs.tok_per_sec ? `${fmtPct.format(obs.tok_per_sec)} unid./s` : "—"],
      ["Custo estimado", formatUsdDetail(obs.estimated_cost_usd || 0)],
      ["Tempo", formatDurationMs(obs.duration_ms, obs.seconds)],
      ["Limite de saída", obs.max_tokens ? formatTokens(obs.max_tokens) : "—"],
      ["Ferramentas disponíveis", obs.tools_names?.length ? obs.tools_names.map(t => humanizeStage(`tool:${t}`)).join(", ") : String(obs.tools_count || 0)],
    ]) {
      const box = el("div", "drawer-usage-box");
      box.append(el("small", "", k), el("strong", "", v));
      grid.append(box);
    }
    body.append(grid, el("pre", "code-pre", formatJson(obs)));
  }

  async function refresh() {
    if (state.loading) return;
    state.loading = true;
    const refreshBtn = $("monitor-refresh");
    refreshBtn.disabled = true;
    try {
      const limit = Number($("monitor-limit").value || 200);
      const [statsRes, trackerRes, creditsRes] = await Promise.all([
        fetch("/api/admin/stats", {cache: "no-store"}),
        fetch(`/api/llm/tracker?limit=${encodeURIComponent(limit)}`, {cache: "no-store"}),
        fetch("/api/admin/credits", {cache: "no-store"}).catch(() => null),
      ]);
      if (
        statsRes.status === 401
        || trackerRes.status === 401
        || statsRes.status === 404
        || trackerRes.status === 404
        || creditsRes?.status === 401
        || creditsRes?.status === 404
      ) {
        window.location.href = "/admin/login";
        return;
      }
      if (!statsRes.ok) throw new Error(`HTTP ${statsRes.status}`);
      if (!trackerRes.ok) throw new Error(`HTTP ${trackerRes.status}`);
      state.stats = await statsRes.json();
      state.payload = await trackerRes.json();
      if (creditsRes && creditsRes.ok) {
        state.credits = await creditsRes.json();
      } else if (!state.credits) {
        state.credits = {available: false, reason: "fetch_failed"};
      }
      state.lastUpdated = new Date();
      renderAll();
    } catch (err) {
      $("monitor-status").textContent = `Falha ao carregar estatísticas: ${err.message}`;
    } finally {
      state.loading = false;
      refreshBtn.disabled = false;
    }
  }

  async function handleLogout() {
    const btn = $("admin-logout");
    btn.disabled = true;
    try {
      await fetch("/admin/logout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
        },
        body: "{}",
        cache: "no-store",
      });
    } finally {
      window.location.href = "/admin/login";
    }
  }

  function init() {
    document.querySelectorAll(".monitor-tab[data-monitor-tab]").forEach(btn => {
      btn.addEventListener("click", () => switchTab(btn.dataset.monitorTab));
    });

    $("admin-logout").addEventListener("click", handleLogout);
    $("monitor-refresh").addEventListener("click", refresh);
    $("monitor-limit").addEventListener("change", refresh);
    $("monitor-filter-stage").addEventListener("change", event => {
      state.stage = event.target.value;
      state.limits.events = 10;
      syncFilterControls();
      renderFilteredSections();
    });
    $("monitor-filter-status").addEventListener("change", event => {
      state.status = event.target.value;
      state.limits.events = 10;
      syncFilterControls();
      renderFilteredSections();
    });
    $("monitor-clear-filters").addEventListener("click", () => {
      state.stage = "";
      state.traceId = "";
      state.status = "all";
      state.limits.events = 10;
      syncFilterControls();
      renderFilteredSections();
    });

    $("drawer-close").addEventListener("click", closeTraceDrawer);
    $("trace-drawer-backdrop").addEventListener("click", closeTraceDrawer);
    window.addEventListener("keydown", event => {
      if (event.key === "Escape" && state.drawer.open) closeTraceDrawer();
    });

    setInterval(() => {
      if ($("monitor-auto").checked && !document.hidden) refresh();
    }, 10000);
    refresh();
  }

  window.addEventListener("DOMContentLoaded", init);
})();
