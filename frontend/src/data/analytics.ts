import type {
  ChatMetricsSummary,
  SeriesPoint,
  TerritoryData,
} from "../types";

const fmtHa = new Intl.NumberFormat("pt-BR", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const fmtInt = new Intl.NumberFormat("pt-BR", {
  maximumFractionDigits: 0,
});

const fmtPct = new Intl.NumberFormat("pt-BR", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

// `unit`: a série pode ser em toneladas, cabeças etc.; antes tudo saía como "ha".
export function formatHa(value: number | null | undefined, withUnit = true, unit = "ha"): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "Sem observação";
  }
  const formatted = fmtHa.format(value);
  return withUnit && unit ? `${formatted} ${unit}` : formatted;
}

export function formatSignedHa(value: number | null | undefined, withUnit = true, unit = "ha"): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "—";
  }
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  const formatted = fmtHa.format(Math.abs(value));
  return withUnit && unit ? `${sign}${formatted} ${unit}` : `${sign}${formatted}`;
}

export function formatCompactHa(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${fmtHa.format(value / 1_000_000)}M`;
  if (abs >= 1_000) return `${fmtInt.format(Math.round(value / 1_000))} mil`;
  return fmtInt.format(value);
}

export function getMeasurementColor(value: number | null, unit: string): string {
  if (value === null || value === undefined) return "#94a3b8";
  if (unit !== "ha") return "#d97706";
  if (value >= 500_000) return "#92400e";
  if (value >= 350_000) return "#b45309";
  if (value >= 180_000) return "#d97706";
  if (value >= 50_000) return "#f59e0b";
  return "#fcd34d";
}

export function formatPct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${fmtPct.format(Math.abs(value))}%`;
}

export interface SeriesRow {
  year: number;
  value: number | null;
  annualDelta: number | null;
  cumulativeDelta: number | null;
  byBiome?: Record<string, number> | null;
}

export interface ComputedSeriesStats {
  requestedStartYear: number;
  firstObserved: { year: number; value: number } | null;
  lastObserved: { year: number; value: number } | null;
  missingRequestedStart: boolean;
  gapYears: number[];
  deltaHa: number | null;
  deltaPct: number | null;
  minValue: number;
  maxValue: number;
  rows: SeriesRow[];
}

export function computeSeriesStats(
  series: SeriesPoint[],
  requestedStartYear = 2000,
): ComputedSeriesStats {
  const sorted = [...series].sort((a, b) => a.year - b.year);
  const filtered = sorted.filter((pt) => pt.year >= requestedStartYear);

  const observed = filtered.filter(
    (pt): pt is SeriesPoint & { value: number } =>
      pt.value !== null && pt.value !== undefined && Number.isFinite(pt.value),
  );

  const firstObserved =
    observed.length > 0 ? { year: observed[0].year, value: observed[0].value } : null;
  const lastObserved =
    observed.length > 0
      ? { year: observed[observed.length - 1].year, value: observed[observed.length - 1].value }
      : null;

  const requestedPoint = filtered.find((pt) => pt.year === requestedStartYear);
  const missingRequestedStart =
    !requestedPoint || requestedPoint.value === null || requestedPoint.value === undefined;

  const gapYears = filtered
    .filter((pt) => pt.value === null || pt.value === undefined)
    .map((pt) => pt.year);

  const deltaHa =
    firstObserved && lastObserved ? lastObserved.value - firstObserved.value : null;
  const deltaPct =
    firstObserved && lastObserved && firstObserved.value > 0
      ? ((lastObserved.value - firstObserved.value) / firstObserved.value) * 100
      : null;

  const values = observed.map((pt) => pt.value);
  const minValue = values.length > 0 ? Math.min(...values) : 0;
  const maxValue = values.length > 0 ? Math.max(...values) : 0;

  let prevObservedValue: number | null = null;
  const rows: SeriesRow[] = filtered.map((pt) => {
    const val = pt.value ?? null;
    const annualDelta = val !== null && prevObservedValue !== null ? val - prevObservedValue : null;
    const cumulativeDelta =
      val !== null && firstObserved !== null ? val - firstObserved.value : null;
    if (val !== null) {
      prevObservedValue = val;
    }
    return {
      year: pt.year,
      value: val,
      annualDelta,
      cumulativeDelta,
      byBiome: pt.byBiome,
    };
  });

  return {
    requestedStartYear,
    firstObserved,
    lastObserved,
    missingRequestedStart,
    gapYears,
    deltaHa,
    deltaPct,
    minValue,
    maxValue,
    rows,
  };
}

export function buildInvestigationResponse(
  territory: TerritoryData,
  series: SeriesPoint[],
  source: string,
  isDemo: boolean,
  requestedStartYear = 2000,
): { text: string; summary: ChatMetricsSummary } {
  const stats = computeSeriesStats(series, requestedStartYear);
  const firstYear = stats.firstObserved?.year ?? requestedStartYear;
  const firstVal = stats.firstObserved?.value ?? 0;
  const lastYear = stats.lastObserved?.year ?? requestedStartYear;
  const lastVal = stats.lastObserved?.value ?? 0;
  const deltaHa = stats.deltaHa ?? 0;
  const deltaPct = stats.deltaPct;
  const territoryLabel = `${territory.name} (${territory.uf})`;
  const periodLabel = `${firstYear}–${lastYear}`;

  const lines: string[] = [];

  if (stats.missingRequestedStart) {
    lines.push(
      `O ano de ${requestedStartYear} não possui observação disponível nesta série; por isso, a comparação utiliza ${firstYear} como primeiro ano observado.`,
    );
  }

  lines.push(
    `Em ${territoryLabel}, a área de soja mapeada passou de ${formatHa(firstVal)} em ${firstYear} para ${formatHa(lastVal)} em ${lastYear} — variação de ${formatSignedHa(deltaHa)} (${formatPct(deltaPct)}).`,
  );

  if (stats.gapYears.length > 0 && !stats.missingRequestedStart) {
    lines.push(
      `Lacunas na série: ${stats.gapYears.join(", ")} (mantidas sem interpolação no gráfico e na tabela).`,
    );
  } else if (stats.gapYears.length > 1) {
    const otherGaps = stats.gapYears.filter((y) => y !== requestedStartYear);
    if (otherGaps.length > 0) {
      lines.push(`Também há lacunas sem observação em ${otherGaps.join(", ")}.`);
    }
  }

  const summary: ChatMetricsSummary = {
    territoryCode: territory.code,
    territoryLabel,
    source,
    isDemo,
    requestedStartYear,
    firstObservedYear: firstYear,
    firstObservedValue: firstVal,
    lastObservedYear: lastYear,
    lastObservedValue: lastVal,
    deltaHa,
    deltaPct,
    missingRequestedStart: stats.missingRequestedStart,
    gapYears: stats.gapYears,
    periodLabel,
  };

  return { text: lines.join(" "), summary };
}

export function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}
