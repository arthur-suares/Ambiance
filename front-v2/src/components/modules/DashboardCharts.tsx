import { useMemo, useState } from "react";
import { TrendingDown, TrendingUp } from "lucide-react";
import type { PipelineTable, StudioDashboard } from "../../types";
import { formatReportValue } from "../report/reportUtils";

const CHART_PALETTE = [
  "#146454",
  "#2563eb",
  "#c2591a",
  "#7c3aed",
  "#4d7c0f",
  "#be185d",
  "#0f766e",
  "#92400e",
];

const compactPt = new Intl.NumberFormat("pt-BR", {
  notation: "compact",
  maximumFractionDigits: 2,
});

const pctPt = new Intl.NumberFormat("pt-BR", {
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});

const collator = new Intl.Collator("pt-BR", { numeric: true });

const UF_NAMES: Record<string, string> = {
  AC: "Acre",
  AL: "Alagoas",
  AM: "Amazonas",
  AP: "Amapá",
  BA: "Bahia",
  CE: "Ceará",
  DF: "Distrito Federal",
  ES: "Espírito Santo",
  GO: "Goiás",
  MA: "Maranhão",
  MG: "Minas Gerais",
  MS: "Mato Grosso do Sul",
  MT: "Mato Grosso",
  PA: "Pará",
  PB: "Paraíba",
  PE: "Pernambuco",
  PI: "Piauí",
  PR: "Paraná",
  RJ: "Rio de Janeiro",
  RN: "Rio Grande do Norte",
  RO: "Rondônia",
  RR: "Roraima",
  RS: "Rio Grande do Sul",
  SC: "Santa Catarina",
  SE: "Sergipe",
  SP: "São Paulo",
  TO: "Tocantins",
};

const EXACT_COLUMN_LABELS: Record<string, string> = {
  emissao_total_tco2e: "Emissão total",
  seeg_emissao_total_tco2e: "Emissão total",
  emissao_agro_tco2e: "Agropecuária",
  seeg_emissao_agro_tco2e: "Agropecuária",
  emissao_mudanca_uso_terra_tco2e: "Mudança de uso da terra",
  emissao_mut_tco2e: "Mudança de uso da terra",
  seeg_emissao_mut_tco2e: "Mudança de uso da terra",
  mapbiomas_desmatamento_ha: "Desmatamento",
  desmatamento_ha: "Desmatamento",
  area_desmatada_ha: "Área desmatada",
  mapbiomas_floresta_ha: "Floresta nativa",
  mapbiomas_pastagem_ha: "Pastagem",
  mapbiomas_soja_ha: "Área de soja",
  ibge_soja_producao_t: "Produção de soja",
  producao_soja_t: "Produção de soja",
  producao_t: "Produção",
  ibge_bovinos_rebanho_cab: "Rebanho bovino",
  rebanho_bovino_cab: "Rebanho bovino",
  rebanho_cab: "Rebanho",
  inpe_deter_area_km2: "Alertas DETER",
  trase_soja_volume_t: "Volume exportado (Soja)",
  trase_bovinos_volume_t: "Volume exportado (Carne)",
};

const WORD_ACCENTS: Record<string, string> = {
  emissao: "emissão",
  emissoes: "emissões",
  producao: "produção",
  area: "área",
  mudanca: "mudança",
  agropecuaria: "agropecuária",
  agropecuarias: "agropecuárias",
  agro: "agropecuária",
  mut: "mudança de uso da terra",
  municipio: "município",
  municipios: "municípios",
  participacao: "participação",
  variacao: "variação",
  exportacao: "exportação",
  liquida: "líquida",
  bruta: "bruta",
  media: "média",
  numero: "número",
};

export interface DashboardChart {
  id: string;
  kind: "line" | "bar";
  title: string;
  subtitle?: string;
  unit?: string;
  source?: string;
  datasetId?: string;
  labels: string[];
  series: { name: string; column: string; values: (number | null)[] }[];
}

export interface DashboardKpiItem {
  id: string;
  label: string;
  value: string;
  subtitle?: string;
  trend?: "up" | "down" | "neutral";
  trendLabel?: string;
}

function toNumeric(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function inferUnitFromColumn(column: string): string | undefined {
  const lower = column.toLowerCase();
  if (lower.includes("tco2e") || lower.includes("co2")) return "tCO₂e";
  if (lower.endsWith("_ha") || lower.includes("_area_ha")) return "ha";
  if (lower.endsWith("_km2") || lower.includes("km2")) return "km²";
  if (lower.endsWith("_cab") || lower.includes("cabecas") || lower.includes("rebanho")) return "cabeças";
  if (lower.endsWith("_t") || lower.includes("tonelada") || lower.includes("_ton")) return "t";
  if (lower.endsWith("_pct") || lower.includes("percent")) return "%";
  return undefined;
}

export function humanizeColumnName(column: string): string {
  const lower = column.trim().toLowerCase();
  if (EXACT_COLUMN_LABELS[lower]) return EXACT_COLUMN_LABELS[lower];

  const stripped = lower
    .replace(/^(seeg|ibge|mapbiomas|inpe|trase)_/, "")
    .replace(/_(tco2e|ha|km2|cab|ton|t|pct)$/i, "");

  const words = stripped
    .split("_")
    .filter(Boolean)
    .map((w) => WORD_ACCENTS[w] ?? w);

  const joined = words.join(" ") || column;
  return joined.charAt(0).toLocaleUpperCase("pt-BR") + joined.slice(1);
}

export function formatCompactMetric(value: number | null | undefined, unit?: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const formatted = Math.abs(value) >= 10_000
    ? compactPt.format(value)
    : new Intl.NumberFormat("pt-BR", { maximumFractionDigits: Math.abs(value) >= 100 ? 0 : 2 }).format(value);
  return unit ? `${formatted} ${unit}` : formatted;
}

function formatCategoryLabel(raw: string): { short: string; full: string } {
  const trimmed = raw.trim();
  const upper = trimmed.toUpperCase();
  if (/^[A-Z]{2}$/.test(upper) && UF_NAMES[upper]) {
    return { short: `${upper} · ${UF_NAMES[upper]}`, full: `${UF_NAMES[upper]} (${upper})` };
  }
  return { short: trimmed, full: trimmed };
}

export function cleanAnalyticalTitle(
  rawTitle?: string | null,
  charts: DashboardChart[] = [],
  tables: PipelineTable[] = [],
): string {
  const trimmed = (rawTitle ?? "").trim();
  const looksInformalPrompt =
    !trimmed ||
    trimmed.endsWith("?") ||
    /^(cara|mano|oi|olá|ola|ei|bom dia|boa tarde|boa noite|como |qual |quais |quanto |quantos |mostre|mostra|me |quero |fale |analise )/i.test(
      trimmed,
    );

  if (looksInformalPrompt) {
    const candidate =
      charts[0]?.title ||
      tables.find((t) => t.purpose && !t.purpose.endsWith("?"))?.purpose ||
      "";
    if (candidate) {
      return candidate.replace(/^Série anual de\s+/i, "Evolução de ");
    }
    if (trimmed) {
      const cleaned = trimmed
        .replace(/^(cara|mano|oi|olá|ola|ei)[,\s]+/i, "")
        .replace(/[?!.]+$/g, "")
        .trim();
      if (cleaned) {
        return cleaned.charAt(0).toLocaleUpperCase("pt-BR") + cleaned.slice(1);
      }
    }
    return "Painel analítico";
  }
  return trimmed;
}

const TEMPORAL_COL_RE = /^(ano|year|periodo|mes|ano_mes|safra|data)$/i;
const ID_OR_SKIP_COL_RE = /^(id|codigo|cod|cod_ibge|codigo_ibge|codigo_municipio_ibge|ibge|rank|posicao|lat|lon|lng|latitude|longitude)$/i;
const CATEGORY_PREF_RE = /^(uf|estado|municipio|nome_municipio|territorio|bioma|empresa|exportador|importador|destino|pais|classe|uso|setor|categoria|nome)$/i;

function inferChartFromTable(table: PipelineTable, index: number): DashboardChart | null {
  const { columns, rows } = table;
  if (!columns?.length || !rows?.length || rows.length < 2) return null;

  const temporalCol = columns.find((c) => TEMPORAL_COL_RE.test(c));
  const categoryCol =
    temporalCol ??
    columns.find((c) => CATEGORY_PREF_RE.test(c)) ??
    columns.find((c) => {
      if (ID_OR_SKIP_COL_RE.test(c)) return false;
      return rows.some((r) => typeof r[c] === "string" && String(r[c]).trim().length > 0);
    });

  if (!categoryCol) return null;

  const candidateMetrics = columns.filter((c) => {
    if (c === categoryCol || ID_OR_SKIP_COL_RE.test(c) || TEMPORAL_COL_RE.test(c)) return false;
    return rows.some((r) => toNumeric(r[c]) !== null);
  });

  if (candidateMetrics.length === 0) return null;

  // Group compatible units so we don't plot hectares and tCO2e on the same Y axis
  const primaryUnit = table.unit || inferUnitFromColumn(candidateMetrics[0]);
  const compatibleMetrics = candidateMetrics
    .filter((c) => {
      const u = inferUnitFromColumn(c);
      return !primaryUnit || !u || u === primaryUnit;
    })
    .slice(0, temporalCol ? 4 : 2);

  const validRows = rows.filter(
    (r) =>
      r[categoryCol] != null &&
      String(r[categoryCol]).trim() !== "" &&
      compatibleMetrics.some((m) => toNumeric(r[m]) !== null),
  );

  if (validRows.length < 2) return null;

  const isTemporal = Boolean(temporalCol);
  const workingRows = [...validRows];

  if (isTemporal) {
    workingRows.sort((a, b) => collator.compare(String(a[categoryCol]), String(b[categoryCol])));
  } else {
    const primaryCol = compatibleMetrics[0];
    workingRows.sort((a, b) => (toNumeric(b[primaryCol]) ?? -Infinity) - (toNumeric(a[primaryCol]) ?? -Infinity));
  }

  const sliced = isTemporal ? workingRows : workingRows.slice(0, 15);
  const labels = sliced.map((r) => String(r[categoryCol]));
  const series = compatibleMetrics
    .map((col) => ({
      name: humanizeColumnName(col),
      column: col,
      values: sliced.map((r) => toNumeric(r[col])),
    }))
    .filter((s) => s.values.some((v) => v !== null));

  if (!labels.length || !series.length) return null;

  return {
    id: `auto-chart-${table.label || index}`,
    kind: isTemporal ? "line" : "bar",
    title: table.purpose || table.label || `Análise ${index + 1}`,
    unit: primaryUnit,
    source: table.source || (table.label ? `Consulta Ambiance [${table.label}]` : undefined),
    datasetId: table.label,
    labels,
    series,
  };
}

export function getDashboardCharts(
  dashboard?: StudioDashboard | null,
  tables: PipelineTable[] = [],
): DashboardChart[] {
  const charts: DashboardChart[] = [];
  const coveredDatasets = new Set<string>();
  const allTables = dashboard?.tables?.length ? dashboard.tables : tables;

  for (const widget of dashboard?.widgets ?? []) {
    const rawKind = widget.kind ?? widget.type;
    const kind = rawKind === "area" ? "line" : rawKind;
    const { x, y, color, dataset_id: datasetId, sort_by: sortBy } = widget;
    if ((kind !== "line" && kind !== "bar") || !x || !y?.length || !datasetId) continue;

    const table =
      dashboard?.tables?.find((item) => item.label === datasetId) ??
      tables.find((item) => item.label === datasetId);

    // Filter out rows where X is missing OR where every Y column is null (e.g., empty future year 2026)
    let rows = (table?.rows ?? dashboard?.datasets?.[datasetId] ?? []).filter(
      (row) => row[x] != null && y.some((col) => toNumeric(row[col]) !== null),
    );

    if (sortBy || kind === "line") {
      const sortColumn = sortBy ?? x;
      rows = [...rows].sort((a, b) => {
        const left = a[sortColumn];
        const right = b[sortColumn];
        if (left == null) return right == null ? 0 : 1;
        if (right == null) return -1;
        const leftNum = toNumeric(left);
        const rightNum = toNumeric(right);
        const order =
          leftNum !== null && rightNum !== null
            ? leftNum - rightNum
            : collator.compare(String(left), String(right));
        return widget.ascending === false ? -order : order;
      });
    }
    if (widget.top_n && widget.top_n > 0) rows = rows.slice(0, widget.top_n);

    const labels = rows.map((row) => String(row[x]));
    let series = y.map((column) => ({
      name: humanizeColumnName(column),
      column,
      values: rows.map((row) => toNumeric(row[column])),
    }));

    if (color && y.length === 1) {
      const groups = new Map<string, Map<string, number | null>>();
      for (const row of rows) {
        if (row[color] == null) continue;
        const name = String(row[color]);
        const points = groups.get(name) ?? new Map<string, number | null>();
        points.set(String(row[x]), toNumeric(row[y[0]]));
        groups.set(name, points);
      }
      const uniqueLabels = [...new Set(labels)];
      labels.splice(0, labels.length, ...uniqueLabels);
      series = Array.from(groups, ([name, points]) => ({
        name,
        column: y[0],
        values: labels.map((label) => points.get(label) ?? null),
      }));
    }

    series = series.filter(({ values }) => values.some((value) => value !== null));
    if (labels.length && series.length) {
      coveredDatasets.add(datasetId);
      charts.push({
        id: widget.id,
        kind,
        title: widget.title,
        subtitle: widget.subtitle || undefined,
        unit: widget.unit ?? table?.unit ?? inferUnitFromColumn(y[0]),
        source: widget.source ?? table?.source,
        datasetId,
        labels,
        series,
      });
    }
  }

  // Auto-synthesize charts from any uncovered SQL/pipeline tables so we never show an empty dashboard
  allTables.forEach((tbl, idx) => {
    if (tbl.label && coveredDatasets.has(tbl.label)) return;
    const inferred = inferChartFromTable(tbl, idx);
    if (inferred) {
      if (tbl.label) coveredDatasets.add(tbl.label);
      charts.push(inferred);
    }
  });

  return charts;
}

export function getDashboardKpis(
  dashboard?: StudioDashboard | null,
  charts: DashboardChart[] = [],
): DashboardKpiItem[] {
  const explicitKpis = (dashboard?.widgets ?? []).filter((w) => (w.kind ?? w.type) === "kpi");
  if (explicitKpis.length > 0) {
    return explicitKpis.slice(0, 4).map((w) => ({
      id: w.id,
      label: w.title,
      value: String(w.formatted ?? (typeof w.value === "number" ? formatCompactMetric(w.value, w.unit) : w.value ?? "—")),
      subtitle: w.subtitle || undefined,
    }));
  }

  const kpis: DashboardKpiItem[] = [];
  const lineChart = charts.find((c) => c.kind === "line");
  const barChart = charts.find((c) => c.kind === "bar");

  if (lineChart && lineChart.series.length > 0) {
    const primary = lineChart.series[0];
    const validPoints = primary.values
      .map((val, idx) => (val !== null ? { val, label: lineChart.labels[idx] } : null))
      .filter((item): item is { val: number; label: string } => item !== null);

    if (validPoints.length > 0) {
      const first = validPoints[0];
      const last = validPoints[validPoints.length - 1];
      kpis.push({
        id: "auto-kpi-latest",
        label: `${primary.name} (${last.label})`,
        value: formatCompactMetric(last.val, lineChart.unit),
        subtitle: formatReportValue(last.val, lineChart.unit),
      });

      if (validPoints.length >= 2 && first.val !== 0) {
        const delta = last.val - first.val;
        const pct = (delta / Math.abs(first.val)) * 100;
        kpis.push({
          id: "auto-kpi-delta",
          label: `Variação (${first.label}–${last.label})`,
          value: `${pctPt.format(pct)}%`,
          subtitle: `${delta >= 0 ? "+" : ""}${formatCompactMetric(delta, lineChart.unit)}`,
          trend: Math.abs(pct) < 0.5 ? "neutral" : delta > 0 ? "up" : "down",
          trendLabel: delta > 0 ? "Alta no período" : "Queda no período",
        });
      }

      const peak = validPoints.reduce((best, cur) => (cur.val > best.val ? cur : best), validPoints[0]);
      if (validPoints.length >= 3) {
        kpis.push({
          id: "auto-kpi-peak",
          label: `Pico da série (${peak.label})`,
          value: formatCompactMetric(peak.val, lineChart.unit),
          subtitle: primary.name,
        });
      }
    }
  }

  if (barChart && barChart.series.length > 0) {
    const primary = barChart.series[0];
    const validBars = primary.values
      .map((val, idx) => (val !== null ? { val, label: barChart.labels[idx] } : null))
      .filter((item): item is { val: number; label: string } => item !== null);

    if (validBars.length > 0) {
      const total = validBars.reduce((acc, item) => acc + Math.max(0, item.val), 0);
      const leader = validBars[0];
      const leaderShare = total > 0 ? (leader.val / total) * 100 : null;
      const formattedCat = formatCategoryLabel(leader.label);

      kpis.push({
        id: "auto-kpi-leader",
        label: "1º no ranking",
        value: formattedCat.short,
        subtitle: `${formatCompactMetric(leader.val, barChart.unit)}${
          leaderShare !== null ? ` (${leaderShare.toFixed(1).replace(".", ",")}%)` : ""
        }`,
      });

      if (!lineChart && validBars.length >= 2) {
        const runnerUp = validBars[1];
        const runnerCat = formatCategoryLabel(runnerUp.label);
        kpis.push({
          id: "auto-kpi-runnerup",
          label: "2º no ranking",
          value: runnerCat.short,
          subtitle: formatCompactMetric(runnerUp.val, barChart.unit),
        });
        kpis.push({
          id: "auto-kpi-sum",
          label: `Soma (${validBars.length} itens)`,
          value: formatCompactMetric(total, barChart.unit),
          subtitle: primary.name,
        });
      }
    }
  }

  return kpis.slice(0, 4);
}

function InteractiveLineChart({ chart }: { chart: DashboardChart }) {
  const { labels, series, title, subtitle, unit, source } = chart;
  const [hiddenCols, setHiddenCols] = useState<string[]>([]);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const visibleSeries = useMemo(() => {
    const filtered = series.filter((s) => !hiddenCols.includes(s.column));
    return filtered.length > 0 ? filtered : series;
  }, [series, hiddenCols]);

  const toggleSeries = (col: string) => {
    setHiddenCols((prev) => {
      if (prev.includes(col)) return prev.filter((c) => c !== col);
      if (prev.length >= series.length - 1) return [];
      return [...prev, col];
    });
  };

  const values = visibleSeries
    .flatMap((entry) => entry.values)
    .filter((v): v is number => v !== null);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...(values.length ? values : [1]));
  const paddedMax = max > 0 ? max * 1.08 : 1;
  const span = paddedMax - min || 1;

  const W = 580;
  const H = 244;
  const padL = 62;
  const padR = 18;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xAt = (idx: number) =>
    labels.length < 2 ? padL + plotW / 2 : padL + (plotW * idx) / (labels.length - 1);
  const yAt = (val: number) => padT + plotH - ((val - min) / span) * plotH;

  const ticks = Array.from({ length: 5 }, (_, i) => min + (span * i) / 4);
  const tickStep = Math.max(1, Math.ceil((labels.length - 1) / 7));
  const activeIdx = hoverIdx !== null && hoverIdx < labels.length ? hoverIdx : labels.length - 1;
  const colorFor = (col: string) => {
    const idx = series.findIndex((s) => s.column === col);
    return CHART_PALETTE[(idx >= 0 ? idx : 0) % CHART_PALETTE.length];
  };

  const gradId = `dash-grad-${chart.id.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  return (
    <figure className="report-chart-card dashboard-chart-card" aria-label={title}>
      <div className="dashboard-chart-head">
        <div>
          <figcaption className="report-chart-title">{title}</figcaption>
          {(subtitle || unit) && (
            <span className="dashboard-chart-unit">
              {subtitle ? `${subtitle}${unit ? ` · ${unit}` : ""}` : `Unidade: ${unit}`}
            </span>
          )}
        </div>
      </div>

      {series.length > 1 && (
        <div className="dashboard-chart-legend" role="group" aria-label="Séries do gráfico">
          {series.map((s) => {
            const isHidden = hiddenCols.includes(s.column) && visibleSeries.length < series.length;
            const color = colorFor(s.column);
            return (
              <button
                key={s.column}
                type="button"
                onClick={() => toggleSeries(s.column)}
                className={`dashboard-legend-pill ${isHidden ? "is-muted" : ""}`}
                aria-pressed={!isHidden}
                title="Clique para filtrar esta série"
              >
                <span className="dashboard-legend-dot" style={{ background: color }} aria-hidden="true" />
                <span>{s.name}</span>
              </button>
            );
          })}
        </div>
      )}

      {activeIdx >= 0 && labels[activeIdx] && (
        <div className="dashboard-hover-readout" aria-live="polite">
          <strong className="dashboard-hover-period">{labels[activeIdx]}</strong>
          <div className="dashboard-hover-items">
            {visibleSeries.map((s) => {
              const val = s.values[activeIdx];
              return (
                <span key={s.column} className="dashboard-hover-item">
                  <i style={{ background: colorFor(s.column) }} aria-hidden="true" />
                  <span>{s.name}:</span>
                  <strong>{formatCompactMetric(val, unit)}</strong>
                </span>
              );
            })}
          </div>
        </div>
      )}

      <svg
        className="report-svg dashboard-line-svg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={title}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          {visibleSeries.map((s) => {
            const c = colorFor(s.column);
            return (
              <linearGradient key={s.column} id={`${gradId}-${s.column}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={c} stopOpacity={visibleSeries.length === 1 ? 0.24 : 0.12} />
                <stop offset="100%" stopColor={c} stopOpacity={0.0} />
              </linearGradient>
            );
          })}
        </defs>

        {ticks.map((val, i) => (
          <g key={i}>
            <line x1={padL} x2={W - padR} y1={yAt(val)} y2={yAt(val)} className="chart-grid-line" />
            <text x={padL - 8} y={yAt(val) + 3.5} textAnchor="end" className="chart-tick-label">
              {compactPt.format(val)}
            </text>
          </g>
        ))}

        {hoverIdx !== null && hoverIdx < labels.length && (
          <line
            x1={xAt(hoverIdx)}
            x2={xAt(hoverIdx)}
            y1={padT}
            y2={padT + plotH}
            className="chart-selected-guide"
          />
        )}

        {visibleSeries.map((s, sIdx) => {
          const stroke = colorFor(s.column);
          const pts: Array<{ idx: number; x: number; y: number; val: number }> = [];
          s.values.forEach((v, i) => {
            if (v !== null) pts.push({ idx: i, x: xAt(i), y: yAt(v), val: v });
          });
          const pathD = s.values
            .map((v, i) =>
              v === null
                ? ""
                : `${i === 0 || s.values[i - 1] === null ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`,
            )
            .filter(Boolean)
            .join(" ");

          const showArea = (visibleSeries.length === 1 || sIdx === 0) && pts.length > 1 && s.values.every((v) => v !== null);
          const areaD = showArea
            ? `${pathD} L${pts[pts.length - 1].x.toFixed(1)},${yAt(min).toFixed(1)} L${pts[0].x.toFixed(1)},${yAt(min).toFixed(1)} Z`
            : "";

          return (
            <g key={s.column}>
              {areaD && <path d={areaD} fill={`url(#${gradId}-${s.column})`} />}
              <path
                d={pathD}
                fill="none"
                stroke={stroke}
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {pts.map((p) => {
                const active = p.idx === activeIdx;
                return (
                  <circle
                    key={p.idx}
                    cx={p.x}
                    cy={p.y}
                    r={active ? 5 : 3.2}
                    fill={active ? "#ffffff" : stroke}
                    stroke={stroke}
                    strokeWidth={active ? 2.5 : 1}
                  >
                    <title>{`${labels[p.idx]} · ${s.name}: ${formatReportValue(p.val, unit)}`}</title>
                  </circle>
                );
              })}
            </g>
          );
        })}

        {labels.map((label, idx) =>
          idx % tickStep === 0 || idx === labels.length - 1 ? (
            <text
              key={idx}
              x={xAt(idx)}
              y={H - 10}
              textAnchor="middle"
              className="chart-tick-label"
            >
              {label}
            </text>
          ) : null,
        )}

        {/* Invisible hover columns for crisp pointer scrubbing */}
        {labels.map((_, idx) => {
          const sliceW = labels.length > 1 ? plotW / (labels.length - 1) : plotW;
          const x = Math.max(padL, xAt(idx) - sliceW / 2);
          return (
            <rect
              key={`hit-${idx}`}
              x={x}
              y={padT}
              width={sliceW}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(idx)}
              style={{ cursor: "crosshair" }}
            />
          );
        })}
      </svg>

      {source && <small className="dash-sub">{source}</small>}
    </figure>
  );
}

function InteractiveBarChart({ chart }: { chart: DashboardChart }) {
  const { labels, series, title, subtitle, unit, source } = chart;
  const [selectedCol, setSelectedCol] = useState<string>(series[0]?.column ?? "");
  const activeSeries = series.find((s) => s.column === selectedCol) ?? series[0];

  const validValues = (activeSeries?.values ?? []).filter((v): v is number => v !== null);
  const maxVal = Math.max(1e-9, ...validValues.map((v) => Math.abs(v)));
  const totalPositive = validValues.reduce((acc, v) => acc + Math.max(0, v), 0);
  const barColor = CHART_PALETTE[Math.max(0, series.findIndex((s) => s.column === activeSeries?.column)) % CHART_PALETTE.length];

  return (
    <figure className="report-chart-card dashboard-chart-card" aria-label={title}>
      <div className="dashboard-chart-head">
        <div>
          <figcaption className="report-chart-title">{title}</figcaption>
          {(subtitle || unit) && (
            <span className="dashboard-chart-unit">
              {subtitle ? `${subtitle}${unit ? ` · ${unit}` : ""}` : `Unidade: ${unit}`}
            </span>
          )}
        </div>
      </div>

      {series.length > 1 && (
        <div className="dashboard-chart-legend" role="tablist" aria-label="Métrica do ranking">
          {series.map((s, idx) => {
            const active = s.column === activeSeries?.column;
            const c = CHART_PALETTE[idx % CHART_PALETTE.length];
            return (
              <button
                key={s.column}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedCol(s.column)}
                className={`dashboard-legend-pill ${active ? "" : "is-muted"}`}
              >
                <span className="dashboard-legend-dot" style={{ background: c }} aria-hidden="true" />
                <span>{s.name}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="dashboard-ranked-bars">
        {labels.map((rawLabel, idx) => {
          const val = activeSeries?.values[idx] ?? null;
          if (val === null) return null;
          const widthPct = Math.max(2, Math.min(100, (Math.abs(val) / maxVal) * 100));
          const sharePct = totalPositive > 0 && val > 0 ? (val / totalPositive) * 100 : null;
          const cat = formatCategoryLabel(rawLabel);

          return (
            <div
              key={`${rawLabel}-${idx}`}
              className="dashboard-ranked-row"
              title={`${cat.full}: ${formatReportValue(val, unit)}`}
            >
              <div className="dashboard-ranked-top">
                <span className="dashboard-rank-label">
                  <span className="dashboard-rank-badge">{idx + 1}º</span>
                  <strong>{cat.short}</strong>
                </span>
                <span className="dashboard-ranked-metric">
                  <strong>{formatCompactMetric(val, unit)}</strong>
                  {sharePct !== null && (
                    <small className="dashboard-rank-share">
                      {sharePct.toFixed(1).replace(".", ",")}%
                    </small>
                  )}
                </span>
              </div>
              <div className="dashboard-ranked-track">
                <div
                  className="dashboard-ranked-fill"
                  style={{
                    width: `${widthPct}%`,
                    background: barColor,
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {source && <small className="dash-sub">{source}</small>}
    </figure>
  );
}

export function DashboardKpiStrip({ kpis }: { kpis: DashboardKpiItem[] }) {
  if (kpis.length === 0) return null;
  return (
    <div className="dashboard-kpi-strip" aria-label="Indicadores principais">
      {kpis.map((kpi) => (
        <div key={kpi.id} className="dashboard-kpi-card">
          <span className="dashboard-kpi-label">{kpi.label}</span>
          <div className="dashboard-kpi-value-row">
            <strong className="dashboard-kpi-value">{kpi.value}</strong>
            {kpi.trend && kpi.trend !== "neutral" && (
              <span
                className={`dashboard-kpi-trend is-${kpi.trend}`}
                title={kpi.trendLabel}
              >
                {kpi.trend === "up" ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
              </span>
            )}
          </div>
          {kpi.subtitle && <small className="dashboard-kpi-sub">{kpi.subtitle}</small>}
        </div>
      ))}
    </div>
  );
}

export function DashboardCharts({
  charts,
  isMaximized = false,
}: {
  charts: DashboardChart[];
  isMaximized?: boolean;
}) {
  return (
    <div
      className={`dashboard-charts ${isMaximized && charts.length > 1 ? "is-multi-col" : ""}`}
    >
      {charts.map((chart) =>
        chart.kind === "line" ? (
          <InteractiveLineChart key={chart.id} chart={chart} />
        ) : (
          <InteractiveBarChart key={chart.id} chart={chart} />
        ),
      )}
    </div>
  );
}
