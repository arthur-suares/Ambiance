import React, { useEffect, useMemo, useState } from "react";
import { BarChart3, Database, Layers, StickyNote, Table2 } from "lucide-react";
import {
  computeSeriesStats,
  formatCompactHa,
  formatHa,
  formatPct,
  formatSignedHa,
} from "../../data/analytics";
import { useWorkspace } from "../../state/useWorkspaceStore";
import type { DashboardWidget, PipelineTable, WorkspaceWindow } from "../../types";

function widgetKindOf(w: DashboardWidget): string {
  return w.kind ?? w.type ?? "";
}

function formatStudioNumber(val: number, unit?: string): string {
  if (!Number.isFinite(val)) return "—";
  const abs = Math.abs(val);
  const formatted =
    abs >= 100
      ? new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 }).format(val)
      : Number.isInteger(val)
        ? new Intl.NumberFormat("pt-BR").format(val)
        : new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(val);
  if (!unit || unit === "Unidade conforme coluna") return formatted;
  return `${formatted} ${unit}`;
}

function formatStudioSource(source?: string): string {
  if (!source) return "";
  const cleaned = source.replace(/^(?:PostgreSQL|DuckDB)\s*[·|-]\s*/i, "").trim();
  if (!cleaned) return "";
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

const StudioChartWidget: React.FC<{
  widget: DashboardWidget;
  tables: PipelineTable[];
}> = ({ widget, tables }) => {
  const table =
    tables.find((t) => t.label === widget.dataset_id) ?? tables[0];
  if (!table || !table.rows.length) return null;

  const kind = widgetKindOf(widget);
  const xCol = widget.x;
  const yCol = widget.y?.[0];
  if (!xCol || !yCol) return null;

  const validRows = table.rows
    .map((row) => {
      const yNum = Number(row[yCol]);
      const xRaw = row[xCol];
      return {
        row,
        xLabel: xRaw == null ? "" : String(xRaw),
        yVal: Number.isFinite(yNum) ? yNum : null,
      };
    })
    .filter((item) => item.xLabel !== "" && item.yVal !== null) as Array<{
    row: Record<string, unknown>;
    xLabel: string;
    yVal: number;
  }>;

  if (!validRows.length) return null;

  if (kind === "bar") {
    const sortCol = widget.sort_by || yCol;
    const asc = Boolean(widget.ascending);
    const sorted = [...validRows].sort((a, b) => {
      const av = Number(a.row[sortCol]);
      const bv = Number(b.row[sortCol]);
      if (Number.isFinite(av) && Number.isFinite(bv)) {
        return asc ? av - bv : bv - av;
      }
      return asc
        ? a.xLabel.localeCompare(b.xLabel)
        : b.xLabel.localeCompare(a.xLabel);
    });
    const shown = sorted.slice(0, widget.top_n ?? 12);
    const maxVal = Math.max(1e-9, ...shown.map((item) => Math.abs(item.yVal)));

    return (
      <div className="studio-chart-card">
        <div className="studio-chart-head">
          <strong>{widget.title}</strong>
          {widget.unit && widget.unit !== "Unidade conforme coluna" && (
            <span className="studio-chart-unit">{widget.unit}</span>
          )}
        </div>
        <div className="studio-bar-list">
          {shown.map((item, idx) => {
            const uf = typeof item.row.uf === "string" && !item.xLabel.includes(`(${item.row.uf})`)
              ? ` (${item.row.uf})`
              : "";
            const label = `${item.xLabel}${uf}`;
            const pct = Math.max(2, (Math.abs(item.yVal) / maxVal) * 100);
            return (
              <div key={`${item.xLabel}-${idx}`} className="studio-bar-row">
                <div className="studio-bar-meta">
                  <span className="studio-bar-label" title={label}>
                    {label}
                  </span>
                  <span className="studio-bar-val">
                    {formatStudioNumber(item.yVal, widget.unit)}
                  </span>
                </div>
                <div className="studio-bar-track" aria-hidden="true">
                  <div className="studio-bar-fill" style={{ width: `${pct.toFixed(1)}%` }} />
                </div>
              </div>
            );
          })}
        </div>
        {widget.source && <small className="studio-chart-source">{formatStudioSource(widget.source)}</small>}
      </div>
    );
  }

  // line / area SVG chart
  const ordered = widget.sort_by
    ? [...validRows].sort((a, b) => {
        const av = Number(a.row[widget.sort_by!]);
        const bv = Number(b.row[widget.sort_by!]);
        if (Number.isFinite(av) && Number.isFinite(bv)) {
          return widget.ascending === false ? bv - av : av - bv;
        }
        return String(a.row[widget.sort_by!] ?? "").localeCompare(
          String(b.row[widget.sort_by!] ?? ""),
        );
      })
    : validRows;

  const w = 420;
  const h = 164;
  const padL = 54;
  const padR = 24;
  const padT = 14;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const minVal = Math.min(0, ...ordered.map((d) => d.yVal));
  const maxVal = Math.max(1e-6, ...ordered.map((d) => d.yVal));
  const spanY = Math.max(1e-6, maxVal - minVal);
  const xAt = (i: number) =>
    ordered.length <= 1 ? padL + plotW / 2 : padL + (i / (ordered.length - 1)) * plotW;
  const yAt = (v: number) => padT + plotH - ((v - minVal) / spanY) * plotH;
  const lineD = ordered
    .map((pt, i) => `${i === 0 ? "M" : "L"} ${xAt(i).toFixed(1)} ${yAt(pt.yVal).toFixed(1)}`)
    .join(" ");
  const areaD =
    ordered.length > 1
      ? `${lineD} L ${xAt(ordered.length - 1).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${xAt(0).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : "";
  const labelIndices = new Set(
    ordered.length <= 3
      ? ordered.map((_, i) => i)
      : [0, Math.floor((ordered.length - 1) / 2), ordered.length - 1],
  );

  return (
    <div className="studio-chart-card">
      <div className="studio-chart-head">
        <strong>{widget.title}</strong>
        {widget.unit && widget.unit !== "Unidade conforme coluna" && (
          <span className="studio-chart-unit">{widget.unit}</span>
        )}
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="dash-svg studio-line-svg" role="img" aria-label={widget.title}>
        {[0, 0.5, 1].map((t) => {
          const val = minVal + spanY * t;
          const y = yAt(val);
          return (
            <g key={t}>
              <line x1={padL} x2={w - padR} y1={y} y2={y} className="chart-grid-line" />
              <text x={padL - 6} y={y + 3} textAnchor="end" className="chart-tick-label">
                {formatCompactHa(val)}
              </text>
            </g>
          );
        })}
        {areaD && <path d={areaD} className="chart-area-fill" />}
        {ordered.length > 1 && <path d={lineD} className="chart-line-stroke" />}
        {ordered.map((pt, i) => (
          <g key={`${pt.xLabel}-${i}`}>
            <circle cx={xAt(i)} cy={yAt(pt.yVal)} r={3.5} className="chart-dot">
              <title>{`${pt.xLabel}: ${formatStudioNumber(pt.yVal, widget.unit)}`}</title>
            </circle>
            {labelIndices.has(i) && (
              <text x={xAt(i)} y={h - 6} textAnchor="middle" className="chart-tick-label">
                {pt.xLabel}
              </text>
            )}
          </g>
        ))}
      </svg>
      {widget.source && <small className="studio-chart-source">{formatStudioSource(widget.source)}</small>}
    </div>
  );
};

interface DashboardModuleProps {
  win: WorkspaceWindow;
}

export const DashboardModule: React.FC<DashboardModuleProps> = ({ win }) => {
  const {
    activeMeasurement,
    selectMeasurementYear,
    setDashboardTab,
    addFindingToNotes,
    toggleMapbiomasRaster,
    setLayerSetting,
    layers,
    pipelineHealth,
    agroMeta,
    latestPipelineEvidence,
    loadLiveTemporalMetric,
    territorySelection,
    selectedTerritories,
    openSelectionStudio,
  } = useWorkspace();

  const activeTab = win.dashboard?.activeTab ?? "chart";
  const [selectedMetric, setSelectedMetric] = useState<string>("ibge_soja_producao_t");
  const defaultUf = useMemo(() => {
    if (selectedTerritories.length === 1) return selectedTerritories[0].uf || "";
    return territorySelection?.uf || "";
  }, [selectedTerritories, territorySelection]);
  const [selectedUf, setSelectedUf] = useState<string>(defaultUf);
  const [startYear, setStartYear] = useState<number>(2015);
  const [endYear, setEndYear] = useState<number>(2025);
  const [loadingSeries, setLoadingSeries] = useState<boolean>(false);

  useEffect(() => {
    setSelectedUf(defaultUf);
  }, [defaultUf]);

  const targetCode = useMemo(() => {
    if (selectedTerritories.length === 1 && selectedTerritories[0].kind === "municipality") {
      return selectedTerritories[0].code;
    }
    if (selectedTerritories.length === 0 && territorySelection?.code && /^\d{7}$/.test(territorySelection.code)) {
      return territorySelection.code;
    }
    return undefined;
  }, [selectedTerritories, territorySelection]);

  const handleLoadSeries = async () => {
    setLoadingSeries(true);
    try {
      await loadLiveTemporalMetric(
        selectedMetric,
        selectedUf && selectedUf !== defaultUf ? undefined : targetCode,
        selectedUf || undefined,
        startYear,
        endYear,
      );
    } finally {
      setLoadingSeries(false);
    }
  };

  const stats = useMemo(() => {
    if (!activeMeasurement) return null;
    return computeSeriesStats(
      activeMeasurement.series,
      activeMeasurement.requestedStartYear,
    );
  }, [activeMeasurement]);

  const hasLiveEvidence = Boolean(
    latestPipelineEvidence &&
      ((latestPipelineEvidence.tables?.length ?? 0) > 0 ||
        (latestPipelineEvidence.dashboard?.widgets?.length ?? 0) > 0),
  );

  if ((!activeMeasurement || !stats) && !hasLiveEvidence) {
    return (
      <div className="module-empty">
        <BarChart3 size={28} aria-hidden="true" />
        <h3>Criar dashboard</h3>
        <p>
          Configure o indicador, recorte e período abaixo ou faça uma pergunta no chat da IA.
        </p>
        {selectedTerritories.length > 0 && (
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => openSelectionStudio("dashboard")}
          >
            <Layers size={14} aria-hidden="true" />
            <span>Abrir Dashboard completo da seleção ({selectedTerritories.length})</span>
          </button>
        )}
        {pipelineHealth.online && (
          <div className="empty-live-loader dash-builder-grid">
            <select
              aria-label="Selecionar indicador"
              value={selectedMetric}
              onChange={(e) => setSelectedMetric(e.target.value)}
            >
              {Object.entries(agroMeta?.metrics ?? {
                ibge_soja_producao_t: { label: "Produção de soja (IBGE PAM)", unit: "t" },
                mapbiomas_desmatamento_ha: { label: "Desmatamento anual (MapBiomas)", unit: "ha" },
                ibge_bovinos_rebanho_cab: { label: "Rebanho bovino (IBGE PPM)", unit: "cabeças" },
                seeg_emissao_mut_tco2e: { label: "Emissões MUT (SEEG)", unit: "tCO2e" },
              }).map(([id, m]) => (
                <option key={id} value={id}>
                  {m.label} ({m.unit})
                </option>
              ))}
            </select>
            <div className="dash-builder-row">
              <select
                aria-label="Selecionar estado"
                value={selectedUf}
                onChange={(e) => setSelectedUf(e.target.value)}
              >
                <option value="">Todo o Brasil</option>
                {(agroMeta?.ufs ?? ["AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA", "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO"]).map((uf) => (
                  <option key={uf} value={uf}>
                    {uf}
                  </option>
                ))}
              </select>
              <input
                type="number"
                aria-label="Ano inicial"
                min={1985}
                max={endYear}
                value={startYear}
                onChange={(e) => setStartYear(Math.max(1985, Math.min(endYear, Number(e.target.value) || 2015)))}
              />
              <input
                type="number"
                aria-label="Ano final"
                min={startYear}
                max={2026}
                value={endYear}
                onChange={(e) => setEndYear(Math.max(startYear, Math.min(2026, Number(e.target.value) || 2025)))}
              />
            </div>
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={loadingSeries}
              onClick={() => void handleLoadSeries()}
            >
              <Database size={14} aria-hidden="true" />
              <span>{loadingSeries ? "Gerando dashboard…" : "Gerar dashboard"}</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  const selectedRow = stats?.rows.find((r) => r.year === activeMeasurement?.selectedYear);
  const selectedVal = selectedRow?.value ?? null;
  const firstYear = stats?.firstObserved?.year ?? activeMeasurement?.requestedStartYear ?? 2000;
  const lastYear = stats?.lastObserved?.year ?? 2025;

  const width = 460;
  const height = 220;
  const padL = 70; // espaço para o título do eixo não cobrir os números
  const padR = 16;
  const padT = 18;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const yMax = Math.max(10_000, Math.ceil(((stats?.maxValue ?? 10_000) * 1.08) / 50_000) * 50_000);
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(yMax * t));

  const rowLen = stats?.rows.length ?? 0;
  const xForIndex = (idx: number) =>
    rowLen <= 1 ? padL + plotW / 2 : padL + (idx / (rowLen - 1)) * plotW;

  const yForValue = (val: number) => padT + plotH - (val / yMax) * plotH;

  const segments: Array<Array<{ x: number; y: number; year: number; value: number }>> = [];
  let currentSeg: Array<{ x: number; y: number; year: number; value: number }> = [];
  stats?.rows.forEach((row, idx) => {
    if (row.value !== null) {
      currentSeg.push({
        x: xForIndex(idx),
        y: yForValue(row.value),
        year: row.year,
        value: row.value,
      });
    } else if (currentSeg.length > 0) {
      segments.push(currentSeg);
      currentSeg = [];
    }
  });
  if (currentSeg.length > 0) segments.push(currentSeg);

  const xLabelYears = (stats?.rows ?? [])
    .filter((_, idx) => idx === 0 || idx === rowLen - 1 || idx % 5 === 0)
    .map((r) => r.year);

  const stepSelectedYear = (dir: -1 | 1) => {
    if (!stats || !activeMeasurement) return;
    const idx = stats.rows.findIndex((r) => r.year === activeMeasurement.selectedYear);
    if (idx === -1) return;
    const nextIdx = Math.min(stats.rows.length - 1, Math.max(0, idx + dir));
    selectMeasurementYear(stats.rows[nextIdx].year);
  };

  const pipelineTables =
    latestPipelineEvidence?.dashboard?.tables ?? latestPipelineEvidence?.tables ?? [];
  const studioWidgets = latestPipelineEvidence?.dashboard?.widgets ?? [];

  return (
    <div className="module-dashboard">
      {activeMeasurement && stats && (
        <>
          <div className="dash-header-meta">
            <div>
              <div className="dash-title-row">
                <strong>
                  {activeMeasurement.territoryName}
                  {activeMeasurement.uf ? ` (${activeMeasurement.uf})` : ""}
                </strong>
                {activeMeasurement.isDemo && (
                  <span className="demo-pill">Dados de demonstração</span>
                )}
              </div>
              <small className="dash-sub">
                {activeMeasurement.metricLabel} · Unidade: {activeMeasurement.unit} · Fonte:{" "}
                {activeMeasurement.source}
              </small>
            </div>

            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() =>
                addFindingToNotes({
                  territory: `${activeMeasurement.territoryName}${activeMeasurement.uf ? ` (${activeMeasurement.uf})` : ""}`,
                  year: activeMeasurement.selectedYear,
                  valueHa: selectedVal,
                  periodLabel: `${firstYear}–${lastYear}`,
                  source: activeMeasurement.source,
                  isDemo: activeMeasurement.isDemo,
                })
              }
            >
              <StickyNote size={14} aria-hidden="true" />
              <span>Adicionar às notas</span>
            </button>
          </div>

          {stats.missingRequestedStart && (
            <div className="dash-notice" role="status">
              Ano {stats.requestedStartYear} sem observação; comparação iniciada em{" "}
              <strong>{firstYear}</strong>.
            </div>
          )}

          <div className="dash-kpis">
            <div className="dash-kpi">
              <span>Ano selecionado ({activeMeasurement.selectedYear})</span>
              <strong data-testid="dash-selected-value">{formatHa(selectedVal, true, activeMeasurement.unit)}</strong>
            </div>
            <div className="dash-kpi">
              <span>
                Variação ({firstYear}–{lastYear})
              </span>
              <strong>
                {formatSignedHa(stats.deltaHa, true, activeMeasurement.unit)} ({formatPct(stats.deltaPct)})
              </strong>
            </div>
          </div>
        </>
      )}

      <div className="dash-toolbar">
        <div className="dash-tabs" role="tablist" aria-label="Visualização da série">
          {activeMeasurement && (
            <>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "chart"}
                className={`dash-tab ${activeTab === "chart" ? "is-active" : ""}`}
                onClick={() => setDashboardTab(win.id, "chart")}
              >
                <BarChart3 size={14} aria-hidden="true" />
                <span>Gráfico</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "table"}
                className={`dash-tab ${activeTab === "table" ? "is-active" : ""}`}
                onClick={() => setDashboardTab(win.id, "table")}
              >
                <Table2 size={14} aria-hidden="true" />
                <span>Tabela</span>
              </button>
            </>
          )}
          {(hasLiveEvidence || pipelineHealth.online) && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "pipeline"}
              className={`dash-tab ${activeTab === "pipeline" ? "is-active" : ""}`}
              onClick={() => setDashboardTab(win.id, "pipeline")}
            >
              <Database size={14} aria-hidden="true" />
              <span>Evidências</span>
            </button>
          )}
        </div>

        {activeMeasurement && (
          <button
            type="button"
            className={`btn-ghost btn-sm ${layers.mapbiomasRaster ? "is-toggled" : ""}`}
            onClick={() => toggleMapbiomasRaster("soy")}
            aria-pressed={layers.mapbiomasRaster}
            title="Alternar camada espacial MapBiomas 30 m no mapa"
          >
            <Layers size={14} aria-hidden="true" />
            <span>{layers.mapbiomasRaster ? "Uso da terra ligado" : "Uso da terra"}</span>
          </button>
        )}
      </div>

      {activeTab === "chart" && activeMeasurement && stats && (
        <div
          className="dash-chart-wrap"
          tabIndex={0}
          aria-label={`Gráfico anual de soja em ${activeMeasurement.territoryName}, em hectares. Use as setas esquerda e direita para mudar o ano selecionado.`}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              stepSelectedYear(-1);
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              stepSelectedYear(1);
            }
          }}
        >
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="dash-svg"
            role="img"
            aria-label="Série anual da área de soja em hectares"
          >
            <text
              x={14}
              y={padT + plotH / 2}
              transform={`rotate(-90 14 ${padT + plotH / 2})`}
              textAnchor="middle"
              className="chart-axis-title"
            >
              {(() => {
                const rawLabel = `${(activeMeasurement.metricLabel || "Valor").replace(/\s*\(.*\)\s*$/, "")} (${activeMeasurement.unit})`;
                return rawLabel.length > 28 ? `${rawLabel.slice(0, 27)}…` : rawLabel;
              })()}
            </text>

            {yTicks.map((tick) => {
              const y = yForValue(tick);
              return (
                <g key={tick}>
                  <line
                    x1={padL}
                    x2={width - padR}
                    y1={y}
                    y2={y}
                    className="chart-grid-line"
                  />
                  <text
                    x={padL - 6}
                    y={y + 3}
                    textAnchor="end"
                    className="chart-tick-label"
                  >
                    {formatCompactHa(tick)}
                  </text>
                </g>
              );
            })}

            {stats.rows.map((row, idx) => {
              if (row.value !== null) return null;
              const x = xForIndex(idx);
              return (
                <line
                  key={`gap-${row.year}`}
                  x1={x}
                  x2={x}
                  y1={padT}
                  y2={padT + plotH}
                  className="chart-gap-line"
                />
              );
            })}

            {segments.map((seg, idx) => {
              const lineD = seg
                .map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
                .join(" ");
              const areaD =
                seg.length > 1
                  ? `${lineD} L ${seg[seg.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${seg[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
                  : "";
              return (
                <g key={`seg-${idx}`}>
                  {areaD && <path d={areaD} className="chart-area-fill" />}
                  {seg.length > 1 && <path d={lineD} className="chart-line-stroke" />}
                </g>
              );
            })}

            {stats.rows.map((row, idx) => {
              if (!xLabelYears.includes(row.year)) return null;
              return (
                <text
                  key={`xl-${row.year}`}
                  x={xForIndex(idx)}
                  y={height - 14}
                  textAnchor="middle"
                  className="chart-tick-label"
                >
                  {row.year}
                </text>
              );
            })}
            <text
              x={padL + plotW / 2}
              y={height - 2}
              textAnchor="middle"
              className="chart-axis-title"
            >
              Ano
            </text>

            {stats.rows.map((row, idx) => {
              const x = xForIndex(idx);
              const isSelected = row.year === activeMeasurement.selectedYear;
              const y = row.value !== null ? yForValue(row.value) : padT + plotH - 8;
              return (
                <g
                  key={`pt-${row.year}`}
                  className="chart-point-group"
                  onClick={() => selectMeasurementYear(row.year)}
                >
                  {isSelected && (
                    <line
                      x1={x}
                      x2={x}
                      y1={padT}
                      y2={padT + plotH}
                      className="chart-selected-guide"
                    />
                  )}
                  <rect
                    x={x - Math.max(7, plotW / rowLen / 2)}
                    y={padT}
                    width={Math.max(14, plotW / rowLen)}
                    height={plotH}
                    fill="transparent"
                  />
                  {row.value !== null ? (
                    <circle
                      cx={x}
                      cy={y}
                      r={isSelected ? 5.5 : 3}
                      className={`chart-dot ${isSelected ? "is-selected" : ""}`}
                    >
                      <title>{`${row.year}: ${formatHa(row.value, true, activeMeasurement.unit)}`}</title>
                    </circle>
                  ) : (
                    <circle
                      cx={x}
                      cy={y}
                      r={isSelected ? 4.5 : 2.5}
                      className={`chart-dot-gap ${isSelected ? "is-selected" : ""}`}
                    >
                      <title>{`${row.year}: Sem observação`}</title>
                    </circle>
                  )}
                </g>
              );
            })}
          </svg>
          <p className="chart-helper">
            Clique em um ponto ou use ←/→ para atualizar o mapa e a legenda.
            {stats.gapYears.length > 0 && " Linhas tracejadas indicam anos sem observação."}
          </p>
        </div>
      )}

      {activeTab === "table" && activeMeasurement && stats && (
        <div className="dash-table-wrap">
          <table className="dash-table">
            <thead>
              <tr>
                <th>Ano</th>
                <th>Valor ({activeMeasurement.unit})</th>
                <th>Var. anual</th>
                <th>Acumulado</th>
              </tr>
            </thead>
            <tbody>
              {stats.rows.map((row) => {
                const isSelected = row.year === activeMeasurement.selectedYear;
                return (
                  <tr
                    key={row.year}
                    className={isSelected ? "is-selected" : ""}
                    onClick={() => selectMeasurementYear(row.year)}
                  >
                    <td>{row.year}</td>
                    <td className={row.value === null ? "cell-gap" : ""}>
                      {row.value === null ? "Sem observação" : formatHa(row.value, false)}
                    </td>
                    <td>{formatSignedHa(row.annualDelta, false)}</td>
                    <td>{formatSignedHa(row.cumulativeDelta, false)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === "pipeline" && (
        <div className="dash-pipeline-tab">
          {pipelineHealth.online && agroMeta && (
            <div className="pipeline-metric-loader">
              <select
                aria-label="Consultar outro indicador"
                value={selectedMetric}
                onChange={(e) => setSelectedMetric(e.target.value)}
              >
                {Object.entries(agroMeta.metrics).map(([id, m]) => (
                  <option key={id} value={id}>
                    {m.label} ({m.unit})
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={loadingSeries}
                onClick={() => void handleLoadSeries()}
              >
                {loadingSeries ? "Consultando…" : "Consultar série"}
              </button>
            </div>
          )}

          {studioWidgets.length > 0 && (
            <>
              <div className="studio-widgets-grid">
                {studioWidgets
                  .filter((w) => widgetKindOf(w) === "kpi")
                  .map((w) => (
                    <div key={w.id} className="dash-kpi">
                      <span>{w.title}</span>
                      <strong>
                        {w.formatted ??
                          (typeof w.value === "number"
                            ? formatStudioNumber(w.value, w.unit)
                            : w.value ?? "—")}
                      </strong>
                    </div>
                  ))}
              </div>
              {studioWidgets
                .filter((w) => ["bar", "line", "area"].includes(widgetKindOf(w)))
                .map((w) => (
                  <StudioChartWidget key={w.id} widget={w} tables={pipelineTables} />
                ))}
            </>
          )}

          {pipelineTables.length > 0 ? (
            pipelineTables.map((tbl, tIdx) => (
              <div key={tIdx} className="pipeline-table-block">
                <div className="pipeline-table-head">
                  <strong>{tbl.purpose || tbl.label || `Tabela ${tIdx + 1}`}</strong>
                  {tbl.source && <small>{formatStudioSource(tbl.source)}</small>}
                </div>
                <div className="dash-table-wrap">
                  <table className="dash-table">
                    <thead>
                      <tr>
                        {tbl.columns.map((col) => {
                          const isNumericCol = tbl.rows.some((r) => typeof r[col] === "number");
                          return (
                            <th key={col} className={isNumericCol ? "is-num" : undefined}>
                              {col}
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {tbl.rows.slice(0, 25).map((row, rIdx) => (
                        <tr key={rIdx}>
                          {tbl.columns.map((col) => {
                            const val = row[col];
                            let txt = "—";
                            const isNum = typeof val === "number";
                            if (typeof val === "number") {
                              if (
                                /^(#|pos|ano|year|mes|month|codigo|cod|ibge)$/i.test(col) ||
                                /(^|_)(codigo|cod|code|id)(_|$)/i.test(col) ||
                                /_ibge$/i.test(col)
                              ) {
                                txt = String(Math.trunc(val));
                              } else if (Number.isInteger(val)) {
                                txt = new Intl.NumberFormat("pt-BR").format(val);
                              } else {
                                txt = formatHa(val, false);
                              }
                            } else if (val != null && String(val) !== "") {
                              txt = String(val);
                            }
                            return (
                              <td key={col} className={isNum ? "is-num" : undefined}>
                                {txt}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          ) : (
            <p className="panel-hint">
              Nenhuma tabela extra para esta consulta. Use o seletor acima para ver outro indicador.
            </p>
          )}
        </div>
      )}

      {activeMeasurement && activeMeasurement.landUseLatest.length > 0 && (
        <div className="dash-landuse-box">
          <div className="landuse-head">
            <span>Composição do uso da terra em 2025 ({activeMeasurement.territoryName})</span>
            {layers.mapbiomasRaster && (
              <label className="mini-opacity">
                <span>Opacidade raster</span>
                <input
                  type="range"
                  min={0.25}
                  max={0.95}
                  step={0.05}
                  value={layers.mapbiomasOpacity}
                  onChange={(e) => setLayerSetting("mapbiomasOpacity", Number(e.target.value))}
                />
              </label>
            )}
          </div>
          <div className="landuse-bars">
            {activeMeasurement.landUseLatest.slice(0, 5).map((item) => (
              <div key={item.classId} className="landuse-chip">
                <span
                  className="landuse-dot"
                  style={{ backgroundColor: item.color }}
                  aria-hidden="true"
                />
                <span>{item.label}</span>
                <strong>{formatCompactHa(item.areaHa)} ha</strong>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
