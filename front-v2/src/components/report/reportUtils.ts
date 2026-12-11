import { getTerritoryByCode, TERRITORIES } from "../../data/demoDatasets";
import type {
  SelectedTerritoryItem,
  TerritorySummaryItem,
  TerritorySummaryResponse,
  TerritorySummarySeriesPoint,
} from "../../types";

export interface ReportChartSpec {
  title: string;
  chart_type: "bar" | "line";
  unit: string;
  labels: string[];
  values: number[];
}

export const REPORT_METRIC_OPTIONS = [
  { id: "mapbiomas_desmatamento_ha", label: "Desmatamento anual (MapBiomas)", short: "Desmatamento", unit: "ha" },
  { id: "mapbiomas_floresta_ha", label: "Floresta (MapBiomas)", short: "Floresta", unit: "ha" },
  { id: "mapbiomas_pastagem_ha", label: "Pastagem (MapBiomas)", short: "Pastagem", unit: "ha" },
  { id: "mapbiomas_soja_ha", label: "Área de soja (MapBiomas)", short: "Soja (ha)", unit: "ha" },
  { id: "ibge_soja_producao_t", label: "Produção de soja (IBGE PAM)", short: "Soja (t)", unit: "t" },
  { id: "ibge_bovinos_rebanho_cab", label: "Rebanho bovino (IBGE PPM)", short: "Rebanho", unit: "cabeças" },
  { id: "seeg_emissao_mut_tco2e", label: "Emissões Mudança de Uso da Terra (SEEG)", short: "Emissões MUT", unit: "tCO2e" },
  { id: "seeg_emissao_agro_tco2e", label: "Emissões Agropecuária (SEEG)", short: "Emissões Agro", unit: "tCO2e" },
  { id: "inpe_deter_area_km2", label: "Alertas por satélite (INPE DETER)", short: "Alertas INPE", unit: "km²" },
  { id: "trase_soja_volume_t", label: "Soja rastreada (Trase)", short: "Trase Soja", unit: "t" },
  { id: "trase_bovinos_volume_t", label: "Bovinos rastreados (Trase)", short: "Trase Bovinos", unit: "t" },
] as const;

const ptNumber = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });

export function formatReportValue(val: number | null | undefined, unit = ""): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const formatted = Math.abs(val) >= 100
    ? new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 }).format(val)
    : ptNumber.format(val);
  return unit ? `${formatted} ${unit}` : formatted;
}

export function getMetricMeta(metricId: string) {
  return REPORT_METRIC_OPTIONS.find((m) => m.id === metricId) ?? REPORT_METRIC_OPTIONS[0];
}

export function buildOfflineSummary(
  selected: SelectedTerritoryItem[],
  startYear: number,
  endYear: number,
): TerritorySummaryResponse {
  const items: TerritorySummaryItem[] = selected.map((sel) => {
    const local = sel.kind === "municipality" ? getTerritoryByCode(sel.code) : undefined;
    const stateCities = sel.kind === "state"
      ? TERRITORIES.filter((t) => t.uf === sel.code)
      : local
        ? [local]
        : [];
    const latestSoy = stateCities.reduce((acc, t) => {
      const last = [...t.soySeries].reverse().find((p) => p.value !== null);
      return acc + (last?.value ?? 0);
    }, 0);
    const metric_years: Record<string, number> = latestSoy > 0 ? { ibge_soja_producao_t: 2024 } : {};
    return {
      kind: sel.kind,
      code: sel.code,
      name: sel.name,
      uf: sel.uf,
      bioma: local?.biomes.join(" / ") ?? stateCities[0]?.biomes[0] ?? "—",
      metrics: {
        mapbiomas_desmatamento_ha: null,
        ibge_soja_producao_t: latestSoy > 0 ? Math.round(latestSoy * 3.2) : null,
        ibge_bovinos_rebanho_cab: null,
        inpe_deter_area_km2: null,
        seeg_emissao_agro_tco2e: null,
        seeg_emissao_mut_tco2e: null,
        trase_soja_volume_t: null,
        trase_bovinos_volume_t: null,
      },
      metric_years,
    };
  });

  const seriesMap = new Map<number, number>();
  for (const sel of selected) {
    const matches = sel.kind === "state"
      ? TERRITORIES.filter((t) => t.uf === sel.code)
      : [getTerritoryByCode(sel.code)].filter(Boolean);
    for (const city of matches) {
      if (!city) continue;
      for (const pt of city.soySeries) {
        if (pt.year >= startYear && pt.year <= endYear && pt.value !== null) {
          seriesMap.set(pt.year, (seriesMap.get(pt.year) ?? 0) + pt.value * 3.2);
        }
      }
    }
  }
  const series: TerritorySummarySeriesPoint[] = [...seriesMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([ano, val]) => ({ ano, ibge_soja_producao_t: Math.round(val) }));

  return {
    scope_label: selected.map((s) => (s.kind === "state" ? `${s.name} (${s.code})` : `${s.name}/${s.uf}`)).join(", "),
    start_year: startYear,
    end_year: endYear,
    items,
    series,
    deter_recent: [],
    sources: {},
  };
}

export function generateMarkdownReport(
  summary: TerritorySummaryResponse,
  selectedMetric: string,
): string {
  const meta = getMetricMeta(selectedMetric);
  const today = new Date().toLocaleDateString("pt-BR");
  const lines: string[] = [];

  lines.push(`# Relatório Territorial · ${summary.scope_label}`);
  lines.push("");
  lines.push(`> Gerado em ${today} · Recorte temporal: **${summary.start_year}–${summary.end_year}** · Indicador em foco: **${meta.label}**`);
  lines.push("");

  const totalMetric = summary.items.reduce((acc, it) => acc + (Number(it.metrics[selectedMetric] ?? 0) || 0), 0);
  const observedItems = summary.items.filter((it) => it.metrics[selectedMetric] !== null && it.metrics[selectedMetric] !== undefined);
  const topItem = [...observedItems].sort(
    (a, b) => Number(b.metrics[selectedMetric] ?? 0) - Number(a.metrics[selectedMetric] ?? 0),
  )[0];

  lines.push("## Resumo Executivo");
  lines.push("");
  lines.push(`- **Territórios analisados (${summary.items.length}):** ${summary.scope_label}`);
  lines.push(`- **Total acumulado (${meta.short}):** ${observedItems.length ? formatReportValue(totalMetric, meta.unit) : "Sem observações no recorte"}`);
  if (topItem) {
    const yr = topItem.metric_years[selectedMetric];
    lines.push(
      `- **Maior destaque:** ${topItem.name} (${topItem.uf}) com ${formatReportValue(topItem.metrics[selectedMetric], meta.unit)}${yr ? ` em ${yr}` : ""}`,
    );
  }
  if (summary.deter_recent.length > 0) {
    const latestDeter = summary.deter_recent[0];
    lines.push(
      `- **Alertas por satélite mais recentes (${latestDeter.ano}):** ${formatReportValue(latestDeter.alertas)} registros (${formatReportValue(latestDeter.area_km2, "km²")})`,
    );
  }
  lines.push("");

  lines.push("## Comparativo por Território");
  lines.push("");
  lines.push("| Território | Tipo | Bioma | Desmatamento (ha) | Soja IBGE (t) | Rebanho (cab.) | Emissões MUT (tCO2e) |");
  lines.push("| --- | --- | --- | ---: | ---: | ---: | ---: |");
  for (const item of summary.items) {
    const kindLabel = item.kind === "state" ? "Estado" : "Município";
    lines.push(
      `| ${item.name} (${item.uf}) | ${kindLabel} | ${item.bioma || "—"} | ${formatReportValue(item.metrics.mapbiomas_desmatamento_ha)} | ${formatReportValue(item.metrics.ibge_soja_producao_t)} | ${formatReportValue(item.metrics.ibge_bovinos_rebanho_cab)} | ${formatReportValue(item.metrics.seeg_emissao_mut_tco2e)} |`,
    );
  }
  lines.push("");

  const hasComparisonChart = observedItems.length >= 2;
  const seriesPoints = summary.series.filter((pt) => pt[selectedMetric] !== null && pt[selectedMetric] !== undefined);
  if (hasComparisonChart || seriesPoints.length >= 2) {
    lines.push("## Gráficos do Recorte");
    lines.push("");
  }

  if (hasComparisonChart) {
    const sorted = [...observedItems]
      .sort((a, b) => Number(b.metrics[selectedMetric] ?? 0) - Number(a.metrics[selectedMetric] ?? 0))
      .slice(0, 12);
    const barSpec: ReportChartSpec = {
      title: `${meta.short} por território (observação mais recente)`,
      chart_type: "bar",
      unit: meta.unit,
      labels: sorted.map((it) => `${it.name} (${it.uf})`),
      values: sorted.map((it) => Number(it.metrics[selectedMetric] ?? 0)),
    };
    lines.push("```chart");
    lines.push(JSON.stringify(barSpec, null, 2));
    lines.push("```");
    lines.push("");
  }

  if (seriesPoints.length >= 2) {
    const lineSpec: ReportChartSpec = {
      title: `Evolução anual · ${meta.short} (${seriesPoints[0].ano}–${seriesPoints[seriesPoints.length - 1].ano})`,
      chart_type: "line",
      unit: meta.unit,
      labels: seriesPoints.map((pt) => String(pt.ano)),
      values: seriesPoints.map((pt) => Number(pt[selectedMetric] ?? 0)),
    };
    lines.push("```chart");
    lines.push(JSON.stringify(lineSpec, null, 2));
    lines.push("```");
    lines.push("");
  }

  if (summary.series.length > 0) {
    lines.push("## Série Histórica Anual (Consolidado do Recorte)");
    lines.push("");
    lines.push("| Ano | Desmatamento (ha) | Soja (t) | Rebanho (cab.) | Alertas INPE (km²) | Emissões MUT (tCO2e) |");
    lines.push("| --- | ---: | ---: | ---: | ---: | ---: |");
    for (const row of summary.series) {
      lines.push(
        `| ${row.ano} | ${formatReportValue(row.mapbiomas_desmatamento_ha)} | ${formatReportValue(row.ibge_soja_producao_t)} | ${formatReportValue(row.ibge_bovinos_rebanho_cab)} | ${formatReportValue(row.inpe_deter_area_km2)} | ${formatReportValue(row.seeg_emissao_mut_tco2e)} |`,
      );
    }
    lines.push("");
  }

  lines.push("## Notas Metodológicas e Fontes");
  lines.push("");
  lines.push("- **MapBiomas Coleção 11:** supressão anual de vegetação nativa e cobertura do solo (não distingue legalidade sem cruzar CAR/ASV).");
  lines.push("- **IBGE PAM / PPM:** estatísticas municipais anuais de produção de soja e efetivo do rebanho bovino.");
  lines.push("- **INPE TerraBrasilis DETER:** alertas de desmatamento por satélite (monitoramento rápido; taxa oficial anual vem do PRODES).");
  lines.push("- **SEEG Coleção 14:** estimativas de emissões de gases de efeito estufa em tCO2e (GWP-AR5).");
  lines.push("- **Trase:** volumes rastreados e exposição ao desmatamento em janela móvel de 5 anos (não somar exposição entre anos).");
  lines.push("");

  return lines.join("\n");
}

export function parseChartBlock(rawJson: string): ReportChartSpec | null {
  try {
    const parsed = JSON.parse(rawJson) as Partial<ReportChartSpec>;
    if (!parsed || !Array.isArray(parsed.labels) || !Array.isArray(parsed.values)) return null;
    const labels = parsed.labels.map(String).slice(0, 30);
    const values = parsed.values.slice(0, labels.length).map((v) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    });
    if (labels.length === 0 || values.length === 0) return null;
    return {
      title: String(parsed.title || "Gráfico"),
      chart_type: parsed.chart_type === "line" ? "line" : "bar",
      unit: String(parsed.unit || ""),
      labels,
      values,
    };
  } catch {
    return null;
  }
}

export type MarkdownBlock =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "blockquote"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "table"; headers: string[]; rows: string[][] }
  | { kind: "chart"; spec: ReportChartSpec }
  | { kind: "code"; text: string };

export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim().toLowerCase();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const raw = buf.join("\n");
      if (lang === "chart") {
        const spec = parseChartBlock(raw);
        if (spec) {
          blocks.push({ kind: "chart", spec });
          continue;
        }
      }
      blocks.push({ kind: "code", text: raw });
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({ kind: "heading", level: headingMatch[1].length, text: headingMatch[2] });
      i++;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({ kind: "blockquote", text: quoteLines.join(" ") });
      continue;
    }

    if (
      trimmed.startsWith("|") &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:|-]+\|/.test(lines[i + 1])
    ) {
      const splitCells = (row: string) =>
        row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
      const headers = splitCells(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(splitCells(lines[i]));
        i++;
      }
      blocks.push({ kind: "table", headers, rows });
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed) || /^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (
        i < lines.length &&
        (/^[-*•]\s+/.test(lines[i].trim()) || /^\d+[.)]\s+/.test(lines[i].trim()))
      ) {
        items.push(lines[i].trim().replace(/^([-*•]|\d+[.)])\s+/, ""));
        i++;
      }
      blocks.push({ kind: "list", items });
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("#") &&
      !lines[i].trim().startsWith(">") &&
      !lines[i].trim().startsWith("```") &&
      !lines[i].trim().startsWith("|") &&
      !/^[-*•]\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    if (paraLines.length) {
      blocks.push({ kind: "paragraph", text: paraLines.join(" ") });
    }
  }

  return blocks;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function inlineHtml(text: string): string {
  const escaped = escapeHtml(text);
  return escaped
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>");
}

function renderChartSvgHtml(spec: ReportChartSpec): string {
  const maxVal = Math.max(1, ...spec.values);
  if (spec.chart_type === "bar") {
    const rowH = 26;
    const width = 640;
    const height = Math.max(80, spec.labels.length * rowH + 24);
    const labelW = 190;
    const barAreaW = width - labelW - 110;
    const rowsSvg = spec.labels.map((label, idx) => {
      const val = spec.values[idx] ?? 0;
      const w = Math.max(2, (val / maxVal) * barAreaW);
      const y = 12 + idx * rowH;
      return `
        <text x="${labelW - 8}" y="${y + 15}" text-anchor="end" font-size="11" fill="#0e2419">${escapeHtml(label.slice(0, 28))}</text>
        <rect x="${labelW}" y="${y + 4}" width="${w.toFixed(1)}" height="14" rx="4" fill="#165b3a" />
        <text x="${(labelW + w + 6).toFixed(1)}" y="${y + 15}" font-size="11" font-weight="600" fill="#3a5446">${escapeHtml(formatReportValue(val, spec.unit))}</text>
      `;
    }).join("");
    return `
      <div class="print-chart-card">
        <div class="print-chart-title">${escapeHtml(spec.title)}</div>
        <svg viewBox="0 0 ${width} ${height}" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg">${rowsSvg}</svg>
      </div>
    `;
  }

  const width = 640;
  const height = 210;
  const padL = 64;
  const padR = 20;
  const padT = 18;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const minVal = Math.min(0, ...spec.values);
  const span = maxVal - minVal || 1;
  const xFor = (idx: number) =>
    spec.values.length <= 1 ? padL + plotW / 2 : padL + (idx / (spec.values.length - 1)) * plotW;
  const yFor = (v: number) => padT + plotH - ((v - minVal) / span) * plotH;
  const d = spec.values
    .map((v, idx) => `${idx === 0 ? "M" : "L"} ${xFor(idx).toFixed(1)} ${yFor(v).toFixed(1)}`)
    .join(" ");
  const dots = spec.values
    .map((v, idx) => `<circle cx="${xFor(idx).toFixed(1)}" cy="${yFor(v).toFixed(1)}" r="3.2" fill="#165b3a" />`)
    .join("");
  const xLabels = spec.labels
    .map((lbl, idx) => {
      if (idx !== 0 && idx !== spec.labels.length - 1 && idx % Math.max(1, Math.floor(spec.labels.length / 5)) !== 0) {
        return "";
      }
      return `<text x="${xFor(idx).toFixed(1)}" y="${height - 8}" text-anchor="middle" font-size="10" fill="#3a5446">${escapeHtml(lbl)}</text>`;
    })
    .join("");
  return `
    <div class="print-chart-card">
      <div class="print-chart-title">${escapeHtml(spec.title)}${spec.unit ? ` (${escapeHtml(spec.unit)})` : ""}</div>
      <svg viewBox="0 0 ${width} ${height}" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg">
        <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#cbd5e1" />
        <line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="#cbd5e1" />
        <text x="${padL - 6}" y="${padT + 8}" text-anchor="end" font-size="10" fill="#3a5446">${escapeHtml(formatReportValue(maxVal))}</text>
        <text x="${padL - 6}" y="${padT + plotH}" text-anchor="end" font-size="10" fill="#3a5446">${escapeHtml(formatReportValue(minVal))}</text>
        <path d="${d}" fill="none" stroke="#165b3a" stroke-width="2.4" />
        ${dots}
        ${xLabels}
      </svg>
    </div>
  `;
}

export function renderReportHtmlForPrint(markdown: string, title: string): string {
  const blocks = parseMarkdownBlocks(markdown);
  const bodyHtml = blocks
    .map((block) => {
      switch (block.kind) {
        case "heading": {
          const tag = `h${Math.min(4, Math.max(1, block.level))}`;
          return `<${tag}>${inlineHtml(block.text)}</${tag}>`;
        }
        case "paragraph":
          return `<p>${inlineHtml(block.text)}</p>`;
        case "blockquote":
          return `<blockquote>${inlineHtml(block.text)}</blockquote>`;
        case "list":
          return `<ul>${block.items.map((item) => `<li>${inlineHtml(item)}</li>`).join("")}</ul>`;
        case "table":
          return `
            <table>
              <thead><tr>${block.headers.map((h) => `<th>${inlineHtml(h)}</th>`).join("")}</tr></thead>
              <tbody>${block.rows.map((r) => `<tr>${r.map((c) => `<td>${inlineHtml(c)}</td>`).join("")}</tr>`).join("")}</tbody>
            </table>
          `;
        case "chart":
          return renderChartSvgHtml(block.spec);
        case "code":
          return `<pre><code>${escapeHtml(block.text)}</code></pre>`;
      }
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  @page { size: A4; margin: 16mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif; color: #0e2419; line-height: 1.5; font-size: 12px; margin: 0; padding: 0; }
  h1 { font-size: 20px; color: #165b3a; border-bottom: 2px solid #dcf2e4; padding-bottom: 6px; margin: 0 0 12px; }
  h2 { font-size: 15px; color: #0f442b; margin: 18px 0 8px; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; break-after: avoid; }
  h3, h4 { font-size: 13px; color: #0e2419; margin: 12px 0 6px; break-after: avoid; }
  p, ul { margin: 0 0 10px; }
  ul { padding-left: 18px; }
  li { margin-bottom: 4px; }
  blockquote { margin: 0 0 12px; padding: 8px 12px; background: #f3f6f4; border-left: 3px solid #165b3a; color: #3a5446; border-radius: 4px; }
  table { width: 100%; border-collapse: collapse; margin: 0 0 14px; font-size: 11px; break-inside: avoid; }
  th, td { border: 1px solid #d5dfd9; padding: 5px 7px; text-align: left; }
  th { background: #f3f6f4; font-weight: 700; color: #0f442b; }
  .print-chart-card { border: 1px solid #d5dfd9; border-radius: 8px; padding: 10px 12px; margin: 0 0 14px; background: #ffffff; break-inside: avoid; }
  .print-chart-title { font-size: 12px; font-weight: 700; color: #0e2419; margin-bottom: 6px; }
  pre { background: #f3f6f4; padding: 8px; border-radius: 6px; font-size: 10px; overflow-x: auto; }
  @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
</style>
</head>
<body>${bodyHtml}</body>
</html>`;
}

export function exportReportToPdf(markdown: string, title: string): void {
  const html = renderReportHtmlForPrint(markdown, title);
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.setAttribute("aria-hidden", "true");
  document.body.appendChild(iframe);

  const cleanup = () => {
    window.setTimeout(() => {
      iframe.remove();
    }, 800);
  };

  try {
    const doc = iframe.contentWindow?.document;
    if (!doc) throw new Error("Iframe print unavailable");
    doc.open();
    doc.write(html);
    doc.close();
    window.setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        cleanup();
      }
    }, 150);
  } catch {
    iframe.remove();
    const win = window.open("", "_blank", "noopener");
    if (win) {
      win.document.write(html);
      win.document.close();
      win.focus();
      win.print();
    }
  }
}

export function downloadMarkdownFile(markdown: string, filename: string): void {
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename.endsWith(".md") ? filename : `${filename}.md`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
