import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  Download,
  ExternalLink,
  FileDown,
  FileText,
  GripHorizontal,
  Layers,
  MapPin,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Sparkles,
  Table2,
  X,
} from "lucide-react";
import {
  askPipeline,
  fetchTerritorySummary,
  generateFullDashboard,
  type DashboardProgress,
} from "../api/ambianceClient";
import { DashboardProgressBar } from "./ui/DashboardProgressBar";
import { useDraggable } from "../hooks/useDraggable";
import { useWorkspace } from "../state/useWorkspaceStore";
import type { TerritorySummaryResponse } from "../types";
import {
  buildOfflineSummary,
  downloadMarkdownFile,
  exportReportToPdf,
  formatReportValue,
  generateMarkdownReport,
  getMetricMeta,
  parseMarkdownBlocks,
  REPORT_METRIC_OPTIONS,
  type ReportChartSpec,
} from "./report/reportUtils";

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return <code key={idx}>{part.slice(1, -1)}</code>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return <em key={idx}>{part.slice(1, -1)}</em>;
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

const ReportSvgChart: React.FC<{ spec: ReportChartSpec }> = ({ spec }) => {
  const maxVal = Math.max(1, ...spec.values);

  if (spec.chart_type === "bar") {
    return (
      <div className="report-chart-card">
        <div className="report-chart-title">{spec.title}</div>
        <div className="report-bars-list">
          {spec.labels.map((label, idx) => {
            const val = spec.values[idx] ?? 0;
            const pct = Math.max(3, Math.min(100, (val / maxVal) * 100));
            return (
              <div key={`${label}-${idx}`} className="report-bar-row">
                <div className="report-bar-head">
                  <span>{label}</span>
                  <strong>{formatReportValue(val, spec.unit)}</strong>
                </div>
                <div className="report-bar-track">
                  <div className="report-bar-fill" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  const width = 520;
  const height = 190;
  const padL = 62;
  const padR = 18;
  const padT = 16;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const minVal = Math.min(0, ...spec.values);
  const span = maxVal - minVal || 1;
  const xFor = (i: number) =>
    spec.values.length <= 1 ? padL + plotW / 2 : padL + (i / (spec.values.length - 1)) * plotW;
  const yFor = (v: number) => padT + plotH - ((v - minVal) / span) * plotH;
  const pathD = spec.values
    .map((v, i) => `${i === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yFor(v).toFixed(1)}`)
    .join(" ");
  const areaD =
    spec.values.length > 1
      ? `${pathD} L ${xFor(spec.values.length - 1).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${xFor(0).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : "";
  const step = Math.max(1, Math.floor(spec.labels.length / 5));

  return (
    <div className="report-chart-card">
      <div className="report-chart-title">
        {spec.title}
        {spec.unit ? ` (${spec.unit})` : ""}
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="report-svg" role="img" aria-label={spec.title}>
        <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} className="chart-grid-line" />
        <line x1={padL} y1={padT + plotH} x2={width - padR} y2={padT + plotH} className="chart-grid-line" />
        <text x={padL - 6} y={padT + 8} textAnchor="end" className="chart-tick-label">
          {formatReportValue(maxVal)}
        </text>
        <text x={padL - 6} y={padT + plotH} textAnchor="end" className="chart-tick-label">
          {formatReportValue(minVal)}
        </text>
        {areaD && <path d={areaD} className="chart-area-fill" />}
        {spec.values.length > 1 && <path d={pathD} className="chart-line-stroke" />}
        {spec.values.map((v, i) => (
          <circle key={i} cx={xFor(i)} cy={yFor(v)} r={3.5} className="chart-dot">
            <title>{`${spec.labels[i]}: ${formatReportValue(v, spec.unit)}`}</title>
          </circle>
        ))}
        {spec.labels.map((lbl, i) => {
          if (i !== 0 && i !== spec.labels.length - 1 && i % step !== 0) return null;
          return (
            <text key={`${lbl}-${i}`} x={xFor(i)} y={height - 6} textAnchor="middle" className="chart-tick-label">
              {lbl}
            </text>
          );
        })}
      </svg>
    </div>
  );
};

const MarkdownReportPreview: React.FC<{ markdown: string }> = ({ markdown }) => {
  const blocks = useMemo(() => parseMarkdownBlocks(markdown), [markdown]);
  return (
    <div className="report-preview">
      {blocks.map((block, idx) => {
        switch (block.kind) {
          case "heading": {
            const Tag = (`h${Math.min(4, Math.max(1, block.level))}`) as "h1" | "h2" | "h3" | "h4";
            return <Tag key={idx}>{renderInlineMarkdown(block.text)}</Tag>;
          }
          case "paragraph":
            return <p key={idx}>{renderInlineMarkdown(block.text)}</p>;
          case "blockquote":
            return <blockquote key={idx}>{renderInlineMarkdown(block.text)}</blockquote>;
          case "list":
            return (
              <ul key={idx}>
                {block.items.map((item, i) => (
                  <li key={i}>{renderInlineMarkdown(item)}</li>
                ))}
              </ul>
            );
          case "table":
            return (
              <div key={idx} className="dash-table-wrap">
                <table className="dash-table">
                  <thead>
                    <tr>
                      {block.headers.map((h, i) => (
                        <th key={i}>{renderInlineMarkdown(h)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rIdx) => (
                      <tr key={rIdx}>
                        {row.map((cell, cIdx) => (
                          <td key={cIdx}>{renderInlineMarkdown(cell)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case "chart":
            return <ReportSvgChart key={idx} spec={block.spec} />;
          case "code":
            return (
              <pre key={idx} className="report-code-block">
                <code>{block.text}</code>
              </pre>
            );
        }
      })}
    </div>
  );
};

export const SelectionStudioModal: React.FC = () => {
  const {
    selectionStudioOpen,
    selectionStudioInitialTab,
    closeSelectionStudio,
    selectedTerritories,
    activeReport,
    agroMeta,
    pipelineHealth,
    attachSelectionToChat,
    setMapbiomasConfig,
    showToast,
  } = useWorkspace();

  const [activeTab, setActiveTab] = useState<"dashboard" | "report">(selectionStudioInitialTab);
  const [startYear, setStartYear] = useState<number>(2015);
  const [endYear, setEndYear] = useState<number>(2025);
  const [selectedMetric, setSelectedMetric] = useState<string>("mapbiomas_desmatamento_ha");
  const [quickUf, setQuickUf] = useState<string>("PA");
  const [summary, setSummary] = useState<TerritorySummaryResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [reportView, setReportView] = useState<"split" | "edit" | "preview">("split");
  const [markdown, setMarkdown] = useState<string>("");
  const [markdownDirty, setMarkdownDirty] = useState<boolean>(false);
  const [enrichingAi, setEnrichingAi] = useState<boolean>(false);
  const [generatingHtmlDash, setGeneratingHtmlDash] = useState<boolean>(false);
  const [htmlDashProgress, setHtmlDashProgress] = useState<DashboardProgress | null>(null);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const modalDrag = useDraggable<HTMLElement>(selectionStudioOpen ? "open" : "closed");

  useEffect(() => {
    if (selectionStudioOpen) {
      setActiveTab(selectionStudioInitialTab);
    }
  }, [selectionStudioOpen, selectionStudioInitialTab]);

  useEffect(() => {
    if (!selectionStudioOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeSelectionStudio();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectionStudioOpen, closeSelectionStudio]);

  const selectionKey = selectedTerritories.map((t) => `${t.kind}:${t.code}`).join("|");

  useEffect(() => {
    if (!selectionStudioOpen) return;
    if (activeReport) {
      setSummary(activeReport.summary);
      setMarkdown(activeReport.markdown);
      setSelectedMetric(activeReport.focus_metric || "mapbiomas_desmatamento_ha");
      setStartYear(activeReport.start_year || 2015);
      setEndYear(activeReport.end_year || 2025);
      setMarkdownDirty(true);
      setError("");
      setLoading(false);
      return;
    }

    if (selectedTerritories.length === 0) {
      setSummary(null);
      setError("");
      if (!markdownDirty) {
        setMarkdown(
          `# Relatório Territorial\n\n> Selecione municípios ou estados no mapa — ou escolha um estado no seletor acima — para preencher automaticamente as tabelas e gráficos.\n\n## Resumo Executivo\n\n- Escreva suas observações ou use **Carregar estado**.\n`,
        );
      }
      return;
    }

    if (startYear > endYear) return;

    if (!pipelineHealth.agroPostgres) {
      const offline = buildOfflineSummary(selectedTerritories, startYear, endYear);
      setSummary(offline);
      setError("");
      if (!markdownDirty) {
        setMarkdown(generateMarkdownReport(offline, selectedMetric));
      }
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError("");
    const codes = selectedTerritories.filter((t) => t.kind === "municipality").map((t) => t.code);
    const ufs = selectedTerritories.filter((t) => t.kind === "state").map((t) => t.code);

    fetchTerritorySummary({ codes, ufs, start_year: startYear, end_year: endYear }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setSummary(res);
        setMarkdownDirty((dirty) => {
          if (!dirty) {
            setMarkdown(generateMarkdownReport(res, selectedMetric));
          }
          return dirty;
        });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : "Erro ao carregar resumo territorial.";
        setError(`${msg} Exibindo estrutura de demonstração.`);
        const fallback = buildOfflineSummary(selectedTerritories, startYear, endYear);
        setSummary(fallback);
        if (!markdownDirty) {
          setMarkdown(generateMarkdownReport(fallback, selectedMetric));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionStudioOpen, activeReport, selectionKey, startYear, endYear, pipelineHealth.agroPostgres]);

  useEffect(() => {
    if (!summary || markdownDirty) return;
    setMarkdown(generateMarkdownReport(summary, selectedMetric));
  }, [selectedMetric, summary, markdownDirty]);

  if (!selectionStudioOpen) return null;

  const loadQuickStateSummary = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetchTerritorySummary({
        ufs: [quickUf],
        start_year: startYear,
        end_year: endYear,
      });
      setSummary(res);
      setMarkdown(generateMarkdownReport(res, selectedMetric));
      setMarkdownDirty(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível carregar o estado.");
    } finally {
      setLoading(false);
    }
  };

  const metricMeta = getMetricMeta(selectedMetric);
  const seriesPoints = (summary?.series ?? []).filter(
    (pt) => pt[selectedMetric] !== null && pt[selectedMetric] !== undefined,
  );
  const lineSpec: ReportChartSpec | null =
    seriesPoints.length >= 2
      ? {
          title: `Série histórica · ${metricMeta.label}`,
          chart_type: "line",
          unit: metricMeta.unit,
          labels: seriesPoints.map((pt) => String(pt.ano)),
          values: seriesPoints.map((pt) => Number(pt[selectedMetric] ?? 0)),
        }
      : null;

  const observedItems = (summary?.items ?? []).filter(
    (it) => it.metrics[selectedMetric] !== null && it.metrics[selectedMetric] !== undefined,
  );
  const comparisonSpec: ReportChartSpec | null =
    observedItems.length >= 2
      ? {
          title: `Comparativo · ${metricMeta.short}`,
          chart_type: "bar",
          unit: metricMeta.unit,
          labels: [...observedItems]
            .sort((a, b) => Number(b.metrics[selectedMetric] ?? 0) - Number(a.metrics[selectedMetric] ?? 0))
            .slice(0, 12)
            .map((it) => `${it.name} (${it.uf})`),
          values: [...observedItems]
            .sort((a, b) => Number(b.metrics[selectedMetric] ?? 0) - Number(a.metrics[selectedMetric] ?? 0))
            .slice(0, 12)
            .map((it) => Number(it.metrics[selectedMetric] ?? 0)),
        }
      : null;

  const totalSelectedMetric = observedItems.reduce(
    (acc, it) => acc + Number(it.metrics[selectedMetric] ?? 0),
    0,
  );

  const insertAtCursor = (snippet: string) => {
    const el = editorRef.current;
    setMarkdownDirty(true);
    if (!el) {
      setMarkdown((prev) => `${prev}\n\n${snippet}`);
      return;
    }
    const start = el.selectionStart ?? markdown.length;
    const end = el.selectionEnd ?? markdown.length;
    const next = markdown.slice(0, start) + snippet + markdown.slice(end);
    setMarkdown(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleEnrichWithAi = async () => {
    if (!summary) return;
    setEnrichingAi(true);
    try {
      const res = await askPipeline({
        question: `Faça uma síntese analítica objetiva sobre ${metricMeta.label} entre ${startYear} e ${endYear} para o recorte selecionado (${summary.scope_label}), destacando tendências, disparidades territoriais e cuidados metodológicos.`,
        mode: "agro",
        view_context: {
          start_period: String(startYear),
          end_period: String(endYear),
          metric: selectedMetric,
          selected_territories: selectedTerritories.map((t) => ({
            kind: t.kind,
            code: t.code,
            name: t.name,
            uf: t.uf,
          })),
        },
      });
      setMarkdownDirty(true);
      setMarkdown((prev) => `${prev.trimEnd()}\n\n## Análise da IA (${metricMeta.short})\n\n${res.answer.trim()}\n`);
      showToast("Análise da IA adicionada ao relatório");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Falha ao consultar a IA para enriquecimento.");
    } finally {
      setEnrichingAi(false);
    }
  };

  const handleGenerateHtmlDashboard = async () => {
    if (!summary) return;
    setGeneratingHtmlDash(true);
    setHtmlDashProgress(null);
    try {
      const res = await generateFullDashboard(
        `Gere um painel analítico completo para ${summary.scope_label} (${startYear}–${endYear}) com foco em ${metricMeta.label}`,
        {
          selected_territories: selectedTerritories.map((t) => ({
            kind: t.kind,
            code: t.code,
            name: t.name,
            uf: t.uf,
          })),
          start_year: startYear,
          end_year: endYear,
          metric: selectedMetric,
        },
        setHtmlDashProgress,
      );
      window.open(res.url, "_blank", "noopener");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Erro ao gerar o painel completo.");
    } finally {
      setGeneratingHtmlDash(false);
      setHtmlDashProgress(null);
    }
  };

  return (
    <div
      className="selection-studio-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeSelectionStudio();
      }}
    >
      <section
        ref={modalDrag.containerRef}
        className={`selection-studio-modal ${modalDrag.isDragging ? "is-dragging" : ""}`}
        style={{ transform: `translate3d(${modalDrag.offset.x}px, ${modalDrag.offset.y}px, 0)` }}
        role="dialog"
        aria-modal="true"
        aria-label="Estúdio da seleção territorial"
      >
        <header
          className="studio-modal-header drag-handle-bar"
          title="Arraste para mover a janela ou redimensione pelo canto inferior direito"
          {...modalDrag.dragHandleProps}
        >
          <div className="studio-modal-title-block">
            <div className="studio-modal-title-row">
              <GripHorizontal size={16} className="drag-grip-icon" aria-hidden="true" />
              <Layers size={18} aria-hidden="true" />
              <h2>{activeReport ? activeReport.title : "Estúdio da seleção territorial"}</h2>
              <span className="studio-count-pill">
                {selectedTerritories.length > 0
                  ? `${selectedTerritories.length} selecionado(s)`
                  : summary?.scope_label || "Modo avulso"}
              </span>
            </div>
            <div className="studio-modal-pills">
              {selectedTerritories.slice(0, 6).map((t) => (
                <span key={`${t.kind}-${t.code}`} className="studio-mini-pill">
                  <MapPin size={11} aria-hidden="true" />
                  <span>{t.kind === "state" ? `${t.name} (${t.code})` : `${t.name}/${t.uf}`}</span>
                </span>
              ))}
              {selectedTerritories.length > 6 && (
                <span className="studio-mini-pill">+{selectedTerritories.length - 6} outros</span>
              )}
            </div>
          </div>

          <div className="studio-modal-controls">
            <label className="studio-year-input">
              <span>Início</span>
              <input
                type="number"
                min={1985}
                max={endYear}
                value={startYear}
                onChange={(e) => setStartYear(Math.max(1985, Math.min(endYear, Number(e.target.value) || 2015)))}
              />
            </label>
            <label className="studio-year-input">
              <span>Fim</span>
              <input
                type="number"
                min={startYear}
                max={2030}
                value={endYear}
                onChange={(e) => setEndYear(Math.max(startYear, Math.min(2030, Number(e.target.value) || 2025)))}
              />
            </label>

            <div className="studio-tab-switch" role="tablist" aria-label="Modo do estúdio">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "dashboard"}
                className={`dash-tab ${activeTab === "dashboard" ? "is-active" : ""}`}
                onClick={() => setActiveTab("dashboard")}
              >
                <BarChart3 size={14} aria-hidden="true" />
                <span>Dashboard</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "report"}
                className={`dash-tab ${activeTab === "report" ? "is-active" : ""}`}
                onClick={() => setActiveTab("report")}
              >
                <FileText size={14} aria-hidden="true" />
                <span>Relatório MD / PDF</span>
              </button>
            </div>

            <button
              type="button"
              className="card-action-btn"
              onClick={closeSelectionStudio}
              aria-label="Fechar janela temporária"
              title="Fechar (Esc)"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="studio-modal-body">
          {!summary && selectedTerritories.length === 0 && !activeReport && (
            <div className="studio-quick-scope">
              <span>Escolha um estado para carregar os dados rapidamente (ou selecione municípios no mapa):</span>
              <div className="studio-quick-scope-controls">
                <select
                  aria-label="Selecionar estado para o estúdio"
                  value={quickUf}
                  onChange={(e) => setQuickUf(e.target.value)}
                >
                  {(agroMeta?.ufs ?? ["PA", "MT", "GO", "MS", "BA", "MA", "TO", "PI", "PR", "RS", "MG", "SP", "RO"]).map((uf) => (
                    <option key={uf} value={uf}>{uf}</option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  disabled={loading}
                  onClick={() => void loadQuickStateSummary()}
                >
                  {loading ? "Carregando…" : "Carregar estado"}
                </button>
              </div>
            </div>
          )}
          {loading && <p className="panel-hint">Carregando indicadores do recorte selecionado…</p>}
          {error && <p className="panel-status--warn" role="alert">{error}</p>}

          {activeTab === "dashboard" && summary && (
            <div className="studio-dashboard-pane">
              <div className="studio-metric-pills" role="group" aria-label="Indicador em foco">
                {REPORT_METRIC_OPTIONS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`selection-pill-btn ${selectedMetric === m.id ? "is-active" : ""}`}
                    onClick={() => setSelectedMetric(m.id)}
                  >
                    {m.short}
                  </button>
                ))}
              </div>

              <div className="studio-kpi-row">
                <div className="dash-kpi">
                  <span>{metricMeta.label}</span>
                  <strong>{observedItems.length ? formatReportValue(totalSelectedMetric, metricMeta.unit) : "Sem dados"}</strong>
                </div>
                <div className="dash-kpi">
                  <span>Territórios com dado</span>
                  <strong>{observedItems.length} de {summary.items.length}</strong>
                </div>
                <div className="dash-kpi">
                  <span>Alertas INPE recentes</span>
                  <strong>
                    {summary.deter_recent[0]
                      ? `${formatReportValue(summary.deter_recent[0].alertas)} (${summary.deter_recent[0].ano})`
                      : "Sem registros"}
                  </strong>
                </div>
              </div>

              <div className="studio-charts-grid">
                {lineSpec && <ReportSvgChart spec={lineSpec} />}
                {comparisonSpec && <ReportSvgChart spec={comparisonSpec} />}
              </div>

              <div className="studio-table-section">
                <div className="studio-section-head">
                  <h4>Comparativo por território</h4>
                  <div className="studio-footer-actions">
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => {
                        setMarkdown(generateMarkdownReport(summary, selectedMetric));
                        setMarkdownDirty(false);
                        setActiveTab("report");
                      }}
                    >
                      <FileText size={14} aria-hidden="true" />
                      <span>Abrir no Relatório MD</span>
                    </button>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={() => {
                        attachSelectionToChat();
                        closeSelectionStudio();
                      }}
                    >
                      <MessageSquarePlus size={14} aria-hidden="true" />
                      <span>Perguntar à IA sobre este recorte</span>
                    </button>
                    {pipelineHealth.online && (
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        onClick={() => {
                          setMapbiomasConfig({
                            enabled: true,
                            year: Math.min(2025, Math.max(1985, endYear)),
                            mode: "all",
                            classes: [],
                          });
                          closeSelectionStudio();
                        }}
                      >
                        <Layers size={14} aria-hidden="true" />
                        <span>Ver uso da terra 30 m no mapa</span>
                      </button>
                    )}
                    {pipelineHealth.analytics && (
                      <button
                        type="button"
                        className="btn-primary btn-sm"
                        disabled={generatingHtmlDash}
                        onClick={() => void handleGenerateHtmlDashboard()}
                      >
                        <ExternalLink size={14} aria-hidden="true" />
                        <span>{generatingHtmlDash ? "Gerando painel…" : "Painel completo (IA)"}</span>
                      </button>
                    )}
                  </div>
                  {generatingHtmlDash && <DashboardProgressBar progress={htmlDashProgress} />}
                </div>

                <div className="dash-table-wrap">
                  <table className="dash-table">
                    <thead>
                      <tr>
                        <th>Território</th>
                        <th>Bioma</th>
                        <th>Desmatamento (ha)</th>
                        <th>Soja IBGE (t)</th>
                        <th>Rebanho (cab.)</th>
                        <th>Alertas INPE (km²)</th>
                        <th>Emissões MUT (tCO2e)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.items.map((it) => (
                        <tr key={`${it.kind}-${it.code}`}>
                          <td><strong>{it.name}</strong> ({it.uf})</td>
                          <td>{it.bioma || "—"}</td>
                          <td>{formatReportValue(it.metrics.mapbiomas_desmatamento_ha)}</td>
                          <td>{formatReportValue(it.metrics.ibge_soja_producao_t)}</td>
                          <td>{formatReportValue(it.metrics.ibge_bovinos_rebanho_cab)}</td>
                          <td>{formatReportValue(it.metrics.inpe_deter_area_km2)}</td>
                          <td>{formatReportValue(it.metrics.seeg_emissao_mut_tco2e)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {activeTab === "report" && (
            <div className="studio-report-pane">
              <div className="report-toolbar">
                <div className="report-toolbar-group" role="group" aria-label="Modo de visualização do relatório">
                  <button
                    type="button"
                    className={`selection-pill-btn ${reportView === "split" ? "is-active" : ""}`}
                    onClick={() => setReportView("split")}
                  >
                    Dividido
                  </button>
                  <button
                    type="button"
                    className={`selection-pill-btn ${reportView === "edit" ? "is-active" : ""}`}
                    onClick={() => setReportView("edit")}
                  >
                    Editar MD
                  </button>
                  <button
                    type="button"
                    className={`selection-pill-btn ${reportView === "preview" ? "is-active" : ""}`}
                    onClick={() => setReportView("preview")}
                  >
                    Visualizar
                  </button>
                </div>

                <div className="report-toolbar-group">
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => insertAtCursor("\n\n## Nova Seção\n\nEscreva sua análise aqui.\n")}
                  >
                    <Plus size={13} aria-hidden="true" />
                    <span>Seção</span>
                  </button>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() =>
                      insertAtCursor("\n\n| Coluna A | Coluna B |\n| --- | ---: |\n| Item 1 | 0 |\n")
                    }
                  >
                    <Table2 size={13} aria-hidden="true" />
                    <span>Tabela</span>
                  </button>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() =>
                      insertAtCursor(
                        '\n\n```chart\n{\n  "title": "Gráfico personalizado",\n  "chart_type": "bar",\n  "unit": "ha",\n  "labels": ["A", "B"],\n  "values": [120, 85]\n}\n```\n',
                      )
                    }
                  >
                    <BarChart3 size={13} aria-hidden="true" />
                    <span>Gráfico</span>
                  </button>
                  {summary && (
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={() => {
                        setMarkdown(generateMarkdownReport(summary, selectedMetric));
                        setMarkdownDirty(false);
                      }}
                    >
                      <RefreshCw size={13} aria-hidden="true" />
                      <span>Regenerar</span>
                    </button>
                  )}
                  {pipelineHealth.online && summary && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={enrichingAi}
                      onClick={() => void handleEnrichWithAi()}
                    >
                      <Sparkles size={13} aria-hidden="true" />
                      <span>{enrichingAi ? "Redigindo…" : "Enriquecer com IA"}</span>
                    </button>
                  )}
                </div>

                <div className="report-toolbar-group">
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() =>
                      downloadMarkdownFile(
                        markdown,
                        `relatorio-${selectedTerritories.map((t) => t.code).slice(0, 3).join("-")}.md`,
                      )
                    }
                  >
                    <Download size={14} aria-hidden="true" />
                    <span>Baixar .md</span>
                  </button>
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    onClick={() =>
                      exportReportToPdf(
                        markdown,
                        `Relatório Territorial - ${summary?.scope_label ?? "Ambiance"}`,
                      )
                    }
                  >
                    <FileDown size={14} aria-hidden="true" />
                    <span>Baixar PDF</span>
                  </button>
                </div>
              </div>

              <div className={`report-split is-${reportView}`}>
                {reportView !== "preview" && (
                  <textarea
                    ref={editorRef}
                    className="report-editor"
                    value={markdown}
                    onChange={(e) => {
                      setMarkdownDirty(true);
                      setMarkdown(e.target.value);
                    }}
                    aria-label="Editor Markdown do relatório"
                    spellCheck={false}
                  />
                )}
                {reportView !== "edit" && (
                  <div className="report-preview-scroll" aria-label="Pré-visualização do relatório">
                    <MarkdownReportPreview markdown={markdown} />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
