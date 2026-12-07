"use strict";

(() => {
  const $ = id => document.getElementById(id);
  const fmtInt = new Intl.NumberFormat("pt-BR", {maximumFractionDigits: 0});
  const fmtPct = new Intl.NumberFormat("pt-BR", {maximumFractionDigits: 1});
  const fmtSec = new Intl.NumberFormat("pt-BR", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const fmtUsd = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 4,
    maximumFractionDigits: 5,
  });
  const fmtUsdShort = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });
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

  const state = {
    stats: null,
    payload: null,
    dailyDays: 30,
    activeTab: "traces",
    stage: "",
    traceId: "",
    status: "all",
    loading: false,
    lastUpdated: null,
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
    if (!raw || raw === "untagged") return "Outras chamadas";
    if (raw === "agro_chat.synthesis_fallback") return "Chat · Resumo final";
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
    if (!key || key === "ambiance-llm") return "Chamadas avulsas";
    if (key === "chatbot-request" || key === "POST /api/ask") return "Chat";
    if (key === "pergunta-legislacao") return "Leis";
    if (key === "mapa-soja") return "Mapa";
    if (key === "painel-dashboard" || key === "POST /api/dashboard") return "Painel (Dashboard)";
    if (key === "POST /api/chat") return "Conversa";
    return key;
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

  // ---------------- Resumo administrativo (topo) ----------------

  function renderAdminSummaryKpis(stats) {
    const container = $("admin-summary-kpis");
    container.replaceChildren();
    const q = stats?.questions || {};
    const cost = stats?.cost || {};
    const lat = stats?.latency || {};
    const cr = stats?.cache_replay || {};

    const cards = [
      {
        label: "Perguntas respondidas",
        value: `${fmtInt.format(q.last_30d || 0)} nos últimos 30 dias`,
        sub: `Hoje: ${fmtInt.format(q.today || 0)} · 7 dias: ${fmtInt.format(q.last_7d || 0)} · Total: ${fmtInt.format(q.total || 0)}`,
      },
      {
        label: "Custo estimado (US$)",
        value: fmtUsdShort.format(cost.last_30d_usd || 0),
        sub: `Hoje: ${fmtUsd.format(cost.today_usd || 0)} · 7 dias: ${fmtUsd.format(cost.last_7d_usd || 0)} · Média: ${fmtUsd.format(cost.avg_per_question_usd || 0)}/pergunta`,
      },
      {
        label: "Tempo de resposta",
        value: `${fmtSec.format(lat.avg_seconds || 0)} s em média`,
        sub: `Mais lento: ${fmtSec.format(lat.max_seconds || 0)} s`,
      },
      {
        label: "Sem gastar IA",
        value: `${fmtPct.format(cr.pct || 0)}%`,
        sub: `${fmtInt.format(cr.cached_count || 0)} do cache · ${fmtInt.format(cr.replayed_count || 0)} de respostas gravadas (${fmtInt.format(cr.saved_count || 0)}/${fmtInt.format(cr.total_questions || 0)})`,
      },
    ];

    for (const card of cards) {
      const box = document.createElement("div");
      box.append(el("small", "", card.label), el("strong", "", card.value), el("small", "", card.sub));
      container.append(box);
    }
  }

  function renderDailyChart(stats) {
    const container = $("admin-daily-chart");
    const readout = $("admin-daily-readout");
    const allDays = stats?.daily || [];
    const slice = allDays.slice(-state.dailyDays);

    if (!slice.length) {
      container.replaceChildren(el("p", "monitor-empty", "Ainda não há histórico diário registrado."));
      return;
    }

    const totalQ = slice.reduce((acc, d) => acc + Number(d.questions || 0), 0);
    const totalCost = slice.reduce((acc, d) => acc + Number(d.cost_usd || 0), 0);
    readout.textContent = `${slice.length} dias · ${fmtInt.format(totalQ)} pergunta(s) · ${fmtUsd.format(totalCost)}. Passe o mouse ou toque em um dia para detalhar.`;

    const W = 680;
    const H = 210;
    const padL = 34;
    const padR = 54;
    const padT = 18;
    const padB = 30;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const maxQ = Math.max(1, ...slice.map(d => Number(d.questions || 0)));
    const maxCost = Math.max(0.0001, ...slice.map(d => Number(d.cost_usd || 0)));

    const svg = svgEl("svg", {
      viewBox: `0 0 ${W} ${H}`,
      class: "admin-daily-svg",
      role: "img",
      "aria-label": "Gráfico de perguntas e custo por dia",
    });

    // Linhas horizontais discretas
    for (let step = 0; step <= 3; step++) {
      const ratio = step / 3;
      const y = padT + plotH * (1 - ratio);
      svg.append(svgEl("line", {
        x1: padL,
        y1: y.toFixed(1),
        x2: W - padR,
        y2: y.toFixed(1),
        stroke: "#e0e3d6",
        "stroke-width": 1,
      }));
      const qTick = Math.round(maxQ * ratio);
      const tLeft = svgEl("text", {
        x: padL - 6,
        y: (y + 3).toFixed(1),
        "text-anchor": "end",
        class: "admin-svg-axis",
      });
      tLeft.textContent = String(qTick);
      svg.append(tLeft);

      const cTick = maxCost * ratio;
      const tRight = svgEl("text", {
        x: W - padR + 6,
        y: (y + 3).toFixed(1),
        "text-anchor": "start",
        class: "admin-svg-axis is-cost",
      });
      tRight.textContent = `$${cTick.toFixed(cTick >= 0.01 ? 2 : 4)}`;
      svg.append(tRight);
    }

    const n = slice.length;
    const slotW = plotW / n;
    const barW = Math.max(4, Math.min(24, slotW * 0.6));
    const labelEvery = n <= 10 ? 1 : (n <= 18 ? 2 : 5);
    const linePts = [];

    slice.forEach((day, idx) => {
      const cx = padL + slotW * idx + slotW / 2;
      const qVal = Number(day.questions || 0);
      const cVal = Number(day.cost_usd || 0);
      const barH = qVal > 0 ? Math.max(3, (qVal / maxQ) * plotH) : 0;
      const barY = padT + plotH - barH;
      const costY = padT + plotH - (cVal / maxCost) * plotH;
      linePts.push(`${cx.toFixed(1)},${costY.toFixed(1)}`);

      if (barH > 0) {
        svg.append(svgEl("rect", {
          x: (cx - barW / 2).toFixed(1),
          y: barY.toFixed(1),
          width: barW.toFixed(1),
          height: barH.toFixed(1),
          rx: 3,
          fill: "#216247",
          opacity: "0.86",
        }));
      }

      if (idx % labelEvery === 0 || idx === n - 1) {
        const lbl = svgEl("text", {
          x: cx.toFixed(1),
          y: H - 8,
          "text-anchor": "middle",
          class: "admin-svg-axis",
        });
        lbl.textContent = day.label;
        svg.append(lbl);
      }
    });

    if (linePts.length > 1) {
      svg.append(svgEl("polyline", {
        fill: "none",
        stroke: "#d97706",
        "stroke-width": 2.2,
        "stroke-linejoin": "round",
        "stroke-linecap": "round",
        points: linePts.join(" "),
      }));
    }

    slice.forEach((day, idx) => {
      const cx = padL + slotW * idx + slotW / 2;
      const cVal = Number(day.cost_usd || 0);
      const costY = padT + plotH - (cVal / maxCost) * plotH;

      if (cVal > 0 || Number(day.questions || 0) > 0) {
        svg.append(svgEl("circle", {
          cx: cx.toFixed(1),
          cy: costY.toFixed(1),
          r: 3.2,
          fill: "#d97706",
          stroke: "#fffef9",
          "stroke-width": 1.2,
        }));
      }

      const hit = svgEl("rect", {
        x: (padL + slotW * idx).toFixed(1),
        y: padT,
        width: slotW.toFixed(1),
        height: plotH,
        fill: "transparent",
        class: "admin-svg-hit",
        tabindex: "0",
      });
      const titleNode = svgEl("title");
      titleNode.textContent = `${day.label}: ${fmtInt.format(day.questions)} pergunta(s) · ${fmtUsd.format(cVal)}`;
      hit.append(titleNode);
      const showDay = () => {
        readout.textContent = `${day.label}: ${fmtInt.format(day.questions || 0)} pergunta(s) · Custo ${fmtUsd.format(cVal)} · ${fmtInt.format(day.saved_count || 0)} sem gastar IA`;
      };
      hit.addEventListener("mouseenter", showDay);
      hit.addEventListener("focus", showDay);
      hit.addEventListener("click", showDay);
      svg.append(hit);
    });

    const legend = el("div", "admin-chart-legend");
    const lQ = el("span", "admin-legend-item");
    lQ.append(el("i", "is-q"), "Perguntas (barras)");
    const lC = el("span", "admin-legend-item");
    lC.append(el("i", "is-c"), "Custo em US$ (linha)");
    legend.append(lQ, lC);

    container.replaceChildren(svg, legend);
  }

  function renderPartsBreakdown(stats) {
    const container = $("admin-parts-breakdown");
    const byPart = stats?.by_part || {};
    const ordered = ["chat", "dashboard", "laws"].map(k => byPart[k]).filter(Boolean);

    if (!ordered.length) {
      container.replaceChildren(el("p", "monitor-empty", "Sem dados por área até o momento."));
      return;
    }

    const rows = ordered.map(part => {
      const row = el("div", "admin-part-row");
      const top = el("div", "admin-part-head");
      top.append(
        el("strong", "", part.label),
        el("span", "num admin-part-cost", `${fmtUsd.format(part.cost_usd || 0)} (${fmtPct.format(part.pct || 0)}%)`)
      );

      const track = el("div", "admin-part-track");
      const fill = el("div", `admin-part-fill is-${part.key}`);
      fill.style.width = `${part.pct > 0 ? Math.max(4, Math.round(part.pct)) : 0}%`;
      track.append(fill);

      const meta = el(
        "small",
        "monitor-hint",
        `${fmtInt.format(part.questions || 0)} pergunta(s) · ${fmtInt.format(part.calls || 0)} chamada(s) · ${fmtSec.format(part.seconds || 0)} s`
      );
      row.append(top, track, meta);
      return row;
    });

    container.replaceChildren(...rows);
  }

  function renderTopQuestionsTable(containerId, items, emptyText) {
    const container = $(containerId);
    const rows = (items || []).map(item => {
      const tr = document.createElement("tr");
      if (item.trace_id) {
        tr.className = "monitor-row-interactive";
        tr.title = "Clique para ver as etapas desta pergunta";
        tr.addEventListener("click", () => openTraceDrawer(item.trace_id));
      }

      const qCell = document.createElement("td");
      const qWrap = el("div", "admin-top-q-wrap");
      const qText = el(
        "span",
        "admin-top-q",
        item.question || item.part_label || "Pergunta sem texto registrado"
      );
      if (item.question) qText.title = item.question;
      qWrap.append(qText);
      const metaBadges = el("div", "admin-top-meta");
      metaBadges.append(el("span", "monitor-chip", item.part_label || "Chat"));
      if (item.no_ai) {
        metaBadges.append(el("span", "monitor-chip obs-chip-cached", "Sem IA"));
      }
      qWrap.append(metaBadges);
      qCell.append(qWrap);

      tr.append(
        qCell,
        el("td", "nowrap", formatDateShort(item.timestamp)),
        el("td", "num nowrap", `${fmtSec.format(item.seconds || 0)} s`),
        el("td", "num nowrap", fmtUsd.format(item.cost_usd || 0))
      );
      return tr;
    });

    const table = buildTable(
      [
        {label: "Pergunta", className: "admin-col-q"},
        {label: "Data", className: "admin-col-date"},
        {label: "Tempo", num: true, className: "admin-col-time"},
        {label: "Custo", num: true, className: "admin-col-cost"},
      ],
      rows,
      emptyText,
      "admin-top-table"
    );
    container.replaceChildren(table);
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
    $("monitor-status").textContent =
      `Atualizado às ${updated} · ${fmtInt.format(events.length)} chamada(s) carregada(s) no detalhe.`;
  }

  function renderHistogram(summary) {
    const container = $("monitor-histogram");
    const entries = Object.entries(summary?.by_trace || {})
      .sort((a, b) => String(a[1].last_timestamp || "").localeCompare(String(b[1].last_timestamp || "")))
      .slice(-24);

    if (!entries.length) {
      container.replaceChildren(el("p", "monitor-empty", "Sem perguntas suficientes para exibir a atividade recente."));
      return;
    }

    const maxTok = entries.reduce((m, [, b]) => Math.max(m, b.total_tokens || 0), 0) || 1;
    const barsWrap = el("div", "monitor-hist-bars");
    for (const [tid, bucket] of entries) {
      const col = el("button", "monitor-hist-col");
      col.type = "button";
      const pct = Math.max(8, Math.round(((bucket.total_tokens || 0) / maxTok) * 100));
      const bar = el("span", `monitor-hist-bar${bucket.ok === false ? " is-error" : ""}`);
      bar.style.height = `${pct}%`;
      const shortLabel = formatTimestamp(bucket.last_timestamp).split(", ")[1] || tid.slice(0, 6);
      col.title = `${bucket.question || humanizeRouteName(bucket.name, bucket.route)}\n${fmtUsd.format(bucket.estimated_cost_usd || 0)} · ${fmtSec.format(bucket.seconds || 0)} s`;
      col.append(bar, el("small", "monitor-hist-lbl", shortLabel));
      col.addEventListener("click", () => openTraceDrawer(tid));
      barsWrap.append(col);
    }
    container.replaceChildren(barsWrap);
  }

  function renderStages(summary) {
    const container = $("monitor-stages");
    const entries = Object.entries(summary?.by_stage || {}).sort(
      (a, b) => (b[1].total_tokens || 0) - (a[1].total_tokens || 0)
    );
    const maxTokens = entries.reduce((mx, [, bucket]) => Math.max(mx, bucket.total_tokens || 0), 0) || 1;

    const rows = entries.map(([stageName, bucket]) => {
      const tr = document.createElement("tr");
      tr.className = "monitor-row-interactive";
      if (state.stage === stageName) tr.classList.add("is-selected");
      tr.title = "Clique para filtrar as chamadas por esta etapa";
      tr.addEventListener("click", () => {
        state.stage = stageName;
        syncFilterControls();
        renderFilteredSections();
        switchTab("generations");
      });

      const stageCell = document.createElement("td");
      stageCell.append(el("strong", "admin-stage-name", humanizeStage(stageName)));

      const barCell = document.createElement("td");
      barCell.className = "num";
      const wrap = el("div", "monitor-token-bar");
      wrap.append(el("span", "", formatTokens(bucket.total_tokens)));
      const track = el("div", "monitor-bar");
      const fill = el("div", "monitor-bar-fill");
      fill.style.width = `${Math.max(3, Math.round(((bucket.total_tokens || 0) / maxTokens) * 100))}%`;
      track.append(fill);
      wrap.append(track);
      barCell.append(wrap);

      tr.append(
        stageCell,
        el("td", "num", formatTokens(bucket.calls)),
        el("td", "num", formatTokens(bucket.input_tokens)),
        el("td", "num", formatTokens(bucket.cache_read_tokens)),
        el("td", "num", formatTokens(bucket.output_tokens)),
        barCell,
        el("td", "num nowrap", fmtUsd.format(bucket.estimated_cost_usd || 0)),
        el("td", "num nowrap", `${fmtSec.format(bucket.seconds || 0)} s`)
      );
      return tr;
    });

    const table = buildTable(
      [
        {label: "Etapa"},
        {label: "Chamadas", num: true},
        {label: "Entrada", num: true},
        {label: "Reuso", num: true},
        {label: "Saída", num: true},
        {label: "Volume total", num: true},
        {label: "Custo est.", num: true},
        {label: "Tempo", num: true},
      ],
      rows,
      "Nenhuma chamada registrada ainda."
    );
    container.replaceChildren(table);
  }

  function renderTraces(summary) {
    const container = $("monitor-traces");
    const entries = Object.entries(summary?.by_trace || {}).sort((a, b) =>
      String(b[1].last_timestamp || "").localeCompare(String(a[1].last_timestamp || ""))
    );

    const rows = entries.map(([tid, bucket]) => {
      const tr = document.createElement("tr");
      tr.className = "monitor-row-interactive";
      if (state.drawer.open && state.drawer.traceId === tid) tr.classList.add("is-selected");
      tr.title = "Clique para abrir as etapas da resposta";
      tr.addEventListener("click", event => {
        if (event.target.closest("a, button")) return;
        openTraceDrawer(tid);
      });

      const qCell = document.createElement("td");
      const qWrap = el("div", "monitor-trace-cell");
      const qTitle = bucket.question || humanizeRouteName(bucket.name, bucket.route);
      const qSpan = el("span", "admin-row-question", qTitle);
      if (bucket.question) qSpan.title = bucket.question;
      qWrap.append(qSpan);
      if (tid !== "(sem-trace)") {
        qWrap.append(el("small", "monitor-q-preview", `Código ${tid}`));
      }
      qCell.append(qWrap);

      const obsCell = document.createElement("td");
      const obsChips = el("div", "monitor-chips");
      if (bucket.span_count) obsChips.append(el("span", "monitor-chip obs-chip-span", `${bucket.span_count} tarefa(s)`));
      obsChips.append(el("span", "monitor-chip obs-chip-gen", `${bucket.generation_count || bucket.calls} etapa(s)`));
      if (bucket.event_count) obsChips.append(el("span", "monitor-chip obs-chip-event", `${bucket.event_count} evento(s)`));
      obsCell.append(obsChips);

      const statusCell = document.createElement("td");
      const ok = bucket.ok !== false && Number(bucket.error_calls || 0) === 0;
      statusCell.append(
        el("span", ok ? "monitor-status-ok" : "monitor-status-err", ok ? "Concluída" : `${bucket.error_calls} erro(s)`)
      );

      const actionCell = document.createElement("td");
      const actionWrap = el("div", "monitor-row-actions");
      const auditBtn = el("button", "monitor-btn monitor-btn-sm", "Ver etapas");
      auditBtn.type = "button";
      auditBtn.addEventListener("click", () => openTraceDrawer(tid));
      actionWrap.append(auditBtn);
      const traceHref = langfuseTraceUrl(summary, tid);
      if (summary?.langfuse_configured && traceHref) {
        const a = el("a", "monitor-ext-link", "↗");
        a.href = traceHref;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.title = "Abrir no painel externo";
        actionWrap.append(a);
      }
      actionCell.append(actionWrap);

      tr.append(
        el("td", "nowrap", formatTimestamp(bucket.last_timestamp || bucket.first_timestamp)),
        qCell,
        el("td", "nowrap", humanizeRouteName(bucket.name, bucket.route)),
        obsCell,
        el("td", "num nowrap", fmtUsd.format(bucket.estimated_cost_usd || 0)),
        el("td", "num nowrap", `${fmtSec.format(bucket.seconds || 0)} s`),
        statusCell,
        actionCell
      );
      return tr;
    });

    const table = buildTable(
      [
        {label: "Horário"},
        {label: "Pergunta"},
        {label: "Área"},
        {label: "Etapas da resposta"},
        {label: "Custo est.", num: true},
        {label: "Tempo", num: true},
        {label: "Resultado"},
        {label: "Detalhes"},
      ],
      rows,
      "Nenhuma pergunta registrada até o momento."
    );
    container.replaceChildren(table);
  }

  function renderSessions(summary) {
    const container = $("monitor-sessions");
    const sessions = Object.values(summary?.by_session || {}).sort((a, b) =>
      String(b.last_timestamp || "").localeCompare(String(a.last_timestamp || ""))
    );

    if (!sessions.length) {
      container.replaceChildren(el("p", "monitor-empty", "Nenhuma conversa agrupada encontrada."));
      return;
    }

    const cards = sessions.map(sess => {
      const card = el("article", "session-card");
      const head = el("div", "session-card-head");
      const left = el("div");
      const titleText = sess.first_question || "Conversa sem texto inicial registrado";
      left.append(
        el("code", "monitor-code", sess.session_id === "(sem-sessão)" ? "Sem conversa vinculada" : sess.session_id),
        el("h3", "session-question", titleText)
      );
      const stats = el("div", "session-stats");
      const promptBase = (sess.input_tokens || 0) + (sess.cache_read_tokens || 0);
      const cachePct = promptBase > 0 ? ((sess.cache_read_tokens || 0) / promptBase) * 100 : 0;
      for (const pillTxt of [
        `${formatTokens(sess.trace_count)} pergunta(s)`,
        `${formatTokens(sess.calls)} etapa(s)`,
        `Reuso ${fmtPct.format(cachePct)}%`,
        fmtUsd.format(sess.estimated_cost_usd || 0),
        `${fmtSec.format(sess.seconds || 0)} s`,
      ]) {
        stats.append(el("span", "monitor-chip", pillTxt));
      }
      head.append(left, stats);
      card.append(head);

      const list = el("div", "session-trace-list");
      const byTrace = summary?.by_trace || {};
      const orderedIds = [...(sess.trace_ids || [])].reverse();
      for (const tid of orderedIds) {
        const tb = byTrace[tid] || {};
        const item = el("button", "session-trace-item");
        item.type = "button";
        item.append(
          el("span", "nowrap", formatTimestamp(tb.last_timestamp || tb.first_timestamp)),
          el("code", "monitor-code", tid),
          el("span", "session-trace-q", tb.question || humanizeRouteName(tb.name, tb.route)),
          el("span", "num nowrap", `${fmtUsd.format(tb.estimated_cost_usd || 0)} · ${fmtSec.format(tb.seconds || 0)} s`)
        );
        item.addEventListener("click", () => openTraceDrawer(tid));
        list.append(item);
      }
      card.append(list);
      return card;
    });

    container.replaceChildren(...cards);
  }

  function renderEvents(summary, allEvents) {
    const filtered = [...allEvents]
      .reverse()
      .filter(ev => {
        if (state.stage && (ev.stage || "untagged") !== state.stage) return false;
        if (state.traceId && (ev.trace_id || "(sem-trace)") !== state.traceId) return false;
        if (state.status === "ok" && !ev.ok) return false;
        if (state.status === "error" && ev.ok) return false;
        return true;
      });

    $("monitor-events-count").textContent =
      `Mostrando ${fmtInt.format(filtered.length)} de ${fmtInt.format(allEvents.length)} chamada(s). Clique em uma linha para ver o texto enviado e a resposta.`;

    const rows = filtered.map(ev => {
      const tr = document.createElement("tr");
      tr.className = "monitor-row-interactive";
      const tid = ev.trace_id || "(sem-trace)";
      tr.addEventListener("click", event => {
        if (event.target.closest("a, button")) return;
        if (tid !== "(sem-trace)") openTraceDrawer(tid, ev.obs_id || "");
      });

      const traceCell = document.createElement("td");
      const traceBtn = el("button", "monitor-inline-filter monitor-trace-id", tid === "(sem-trace)" ? "Avulsa" : tid);
      traceBtn.type = "button";
      traceBtn.title = tid === "(sem-trace)" ? "Chamada sem pergunta vinculada" : `Filtrar lista pela pergunta ${tid}`;
      traceBtn.addEventListener("click", () => {
        state.traceId = state.traceId === tid ? "" : tid;
        syncFilterControls();
        renderFilteredSections();
      });
      traceCell.append(traceBtn);

      const stageCell = document.createElement("td");
      stageCell.append(el("span", "admin-stage-name", humanizeStage(ev.stage || "untagged")));

      const toolsCell = document.createElement("td");
      const toolList = ev.tool_calls_returned || [];
      if (toolList.length) {
        const chips = el("div", "monitor-chips");
        for (const t of toolList) chips.append(el("span", "monitor-chip", humanizeStage(`tool:${t}`)));
        toolsCell.append(chips);
      } else {
        toolsCell.textContent = "—";
      }

      const statusCell = document.createElement("td");
      if (ev.ok) {
        statusCell.append(el("span", "monitor-status-ok", "Sucesso"));
      } else {
        statusCell.append(el("span", "monitor-status-err", ev.error || "Erro"));
      }

      const actionsCell = document.createElement("td");
      const actions = el("div", "monitor-row-actions");
      if (tid !== "(sem-trace)") {
        const inspectBtn = el("button", "monitor-btn monitor-btn-sm", "Ver etapas");
        inspectBtn.type = "button";
        inspectBtn.addEventListener("click", () => openTraceDrawer(tid, ev.obs_id || ""));
        actions.append(inspectBtn);
      }
      const traceHref = langfuseTraceUrl(summary, tid);
      if (summary?.langfuse_configured && traceHref) {
        const a = el("a", "monitor-ext-link", "↗");
        a.href = traceHref;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.title = "Abrir no painel externo";
        actions.append(a);
      }
      actionsCell.append(actions);

      const modelCell = el("td", "monitor-model", ev.model || "—");
      modelCell.title = ev.model || "";

      tr.append(
        el("td", "nowrap", formatTimestamp(ev.timestamp || ev.start_timestamp)),
        traceCell,
        stageCell,
        modelCell,
        toolsCell,
        el("td", "num nowrap", fmtUsd.format(ev.estimated_cost_usd || 0)),
        el("td", "num nowrap", formatDurationMs(ev.ms, ev.seconds)),
        statusCell,
        actionsCell
      );
      return tr;
    });

    const table = buildTable(
      [
        {label: "Horário"},
        {label: "Pergunta"},
        {label: "Etapa"},
        {label: "Modelo"},
        {label: "Consultas"},
        {label: "Custo est.", num: true},
        {label: "Tempo", num: true},
        {label: "Resultado"},
        {label: "Detalhes"},
      ],
      rows,
      "Nenhuma chamada corresponde aos filtros selecionados."
    );
    $("monitor-events").replaceChildren(table);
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
      pill.textContent = `Pergunta: ${state.traceId}`;
      pill.hidden = false;
    } else {
      pill.hidden = true;
    }
    $("monitor-clear-filters").hidden = !state.stage && !state.traceId && state.status === "all";
  }

  function renderFilteredSections() {
    if (!state.payload) return;
    const {events = [], summary = {}} = state.payload;
    renderHistogram(summary);
    renderStages(summary);
    renderTraces(summary);
    renderSessions(summary);
    renderEvents(summary, events);
  }

  function renderAll() {
    if (state.stats) {
      renderAdminSummaryKpis(state.stats);
      renderDailyChart(state.stats);
      renderPartsBreakdown(state.stats);
      renderTopQuestionsTable(
        "admin-top-expensive",
        state.stats.top_expensive,
        "Ainda não há perguntas registradas."
      );
      renderTopQuestionsTable(
        "admin-top-slowest",
        state.stats.top_slowest,
        "Ainda não há perguntas registradas."
      );
    }
    if (state.payload) {
      const {events = [], summary = {}} = state.payload;
      renderHeader(summary, events);
      syncStageSelect(summary);
      syncFilterControls();
      renderFilteredSections();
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

    $("drawer-title").textContent = `Etapas da resposta · ${humanizeRouteName(detail.name, detail.route)}`;
    const ok = detail.ok !== false && Number(totals.error_calls || 0) === 0;
    const statusPill = $("drawer-status-pill");
    statusPill.textContent = ok ? "Concluída" : `${totals.error_calls || 1} erro(s)`;
    statusPill.className = ok ? "monitor-status-ok" : "monitor-status-err";

    const badges = $("drawer-badges");
    badges.replaceChildren();
    const promptBase = (totals.input_tokens || 0) + (totals.cache_read_tokens || 0);
    const cachePct = promptBase > 0 ? ((totals.cache_read_tokens || 0) / promptBase) * 100 : 0;
    for (const txt of [
      `Código ${detail.trace_id}`,
      detail.session_id ? `Conversa ${detail.session_id}` : "Pergunta avulsa",
      `${obsList.length} etapa(s)`,
      `${formatDurationMs(detail.ms, detail.seconds)}`,
      `Reuso ${fmtPct.format(cachePct)}%`,
      fmtUsd.format(totals.estimated_cost_usd || 0),
    ]) {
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
    const outMeta = typeof out === "object" && out
      ? [
          out.cached_response ? "vinda do cache (sem gastar IA)" : "",
          out.replayed ? "resposta gravada (sem gastar IA)" : "",
          out.views?.length ? `visões: ${out.views.join(", ")}` : "",
          out.sources_count ? `${out.sources_count} fonte(s)` : "",
        ].filter(Boolean).join(" · ")
      : "";

    container.append(
      makeBox("Pergunta enviada", inpText || "Não registrada", inpMeta),
      makeBox("Resposta gerada", outText || detail.error || "Não registrada", outMeta)
    );
  }

  function renderDrawerWaterfall(detail) {
    const container = $("drawer-waterfall");
    const obsList = detail.observations || [];
    const totals = detail.totals || {};
    $("drawer-wf-summary").textContent =
      `${totals.generations || 0} chamada(s) de IA · ${totals.spans || 0} tarefa(s) · ${totals.events || 0} evento(s) · total ${formatDurationMs(detail.ms, detail.seconds)}`;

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
        metrics.append(el("small", "nowrap", fmtUsd.format(obs.estimated_cost_usd || 0)));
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
    const typeLabel = otype === "generation" ? "CHAMADA IA" : (otype === "event" ? "EVENTO" : "ETAPA");
    titleBox.append(
      el("span", `obs-type-badge is-${otype}`, typeLabel),
      el("h3", "", humanizeStage(obs.name || obs.stage || "Etapa"))
    );
    const pills = el("div", "drawer-badges");
    if (obs.model) pills.append(el("span", "monitor-chip", obs.model));
    if (Number(obs.cache_read_tokens || 0) > 0) pills.append(el("span", "monitor-chip obs-chip-cached", "Com reuso de cache"));
    if (obs.tok_per_sec) pills.append(el("span", "monitor-chip", `${fmtPct.format(obs.tok_per_sec)} tok/s`));
    pills.append(el("span", "monitor-chip", formatDurationMs(obs.duration_ms, obs.seconds)));
    if (otype === "generation") pills.append(el("span", "monitor-chip", fmtUsd.format(obs.estimated_cost_usd || 0)));
    head.append(titleBox, pills);
    container.append(head);

    if (otype !== "generation") {
      renderSpanOrEventDetail(container, obs);
      return;
    }

    const tabs = el("div", "monitor-tabs drawer-subtabs");
    for (const [key, label] of [
      ["prompt", `Texto enviado (${obs.prompt_messages?.length || obs.messages_count || 0} mensagens)`],
      ["completion", `Resposta gerada (${formatTokens(obs.output_tokens)} tokens)`],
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
      el("small", "monitor-hint", `${formatTokens(obs.input_tokens + obs.cache_read_tokens + obs.cache_creation_tokens)} tokens enviados`)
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
        seg.title = `#${m.index} · ${ROLE_LABELS[m.role] || m.role} · ~${formatTokens(m.est_tokens)} tok${m.cached_hint ? " (reaproveitado)" : ""}\n${m.preview}`;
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
      ["Custo est.", fmtUsd.format(obs.estimated_cost_usd || 0)],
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
          "O conteúdo detalhado das mensagens não foi salvo para esta chamada."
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
        top.append(el("small", "prompt-msg-tok", `~${formatTokens(m.est_tokens)} tok`));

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
          metaLine.append(el("span", "monitor-chip", `${formatTokens(selectedMsg.chars)} caracteres · ~${formatTokens(selectedMsg.est_tokens)} tok`));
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
        body.append(el("p", "monitor-empty", "Sem texto de resposta detalhado para esta chamada."));
      }
      return;
    }

    const head = el("div", "drawer-io-head");
    head.append(
      el("strong", "", `Resposta gerada (${formatTokens(obs.output_tokens)} tokens)`),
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
      ["Total de tokens", formatTokens(obs.total_tokens)],
      ["Velocidade", obs.tok_per_sec ? `${fmtPct.format(obs.tok_per_sec)} tok/s` : "—"],
      ["Custo estimado", fmtUsd.format(obs.estimated_cost_usd || 0)],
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
      const [statsRes, trackerRes] = await Promise.all([
        fetch("/api/admin/stats", {cache: "no-store"}),
        fetch(`/api/llm/tracker?limit=${encodeURIComponent(limit)}`, {cache: "no-store"}),
      ]);
      if (statsRes.status === 401 || trackerRes.status === 401 || statsRes.status === 404 || trackerRes.status === 404) {
        window.location.href = "/admin/login";
        return;
      }
      if (!statsRes.ok) throw new Error(`HTTP ${statsRes.status}`);
      if (!trackerRes.ok) throw new Error(`HTTP ${trackerRes.status}`);
      state.stats = await statsRes.json();
      state.payload = await trackerRes.json();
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
    document.querySelectorAll("[data-daily-days]").forEach(btn => {
      btn.addEventListener("click", () => {
        state.dailyDays = Number(btn.dataset.dailyDays || 30);
        document.querySelectorAll("[data-daily-days]").forEach(b => {
          b.classList.toggle("is-active", b === btn);
        });
        if (state.stats) renderDailyChart(state.stats);
      });
    });

    $("admin-logout").addEventListener("click", handleLogout);
    $("monitor-refresh").addEventListener("click", refresh);
    $("monitor-limit").addEventListener("change", refresh);
    $("monitor-filter-stage").addEventListener("change", event => {
      state.stage = event.target.value;
      syncFilterControls();
      renderFilteredSections();
    });
    $("monitor-filter-status").addEventListener("change", event => {
      state.status = event.target.value;
      syncFilterControls();
      renderFilteredSections();
    });
    $("monitor-clear-filters").addEventListener("click", () => {
      state.stage = "";
      state.traceId = "";
      state.status = "all";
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
