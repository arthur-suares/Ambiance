import rawTerritories from "./territories.json";
import { buildInvestigationResponse, normalizeText } from "./analytics";
import type {
  SavedInvestigation,
  SeriesPoint,
  TerritoryData,
} from "../types";

export const TERRITORIES: TerritoryData[] = rawTerritories as unknown as TerritoryData[];

export const DEFAULT_GLOBE_CAMERA = {
  center: [-56, -15] as [number, number],
  zoom: 2.2,
  bearing: 0,
  pitch: 0,
};

export function getTerritoryByCode(code: string): TerritoryData | undefined {
  return TERRITORIES.find((t) => t.code === code);
}

/**
 * Série de demonstração com lacuna proposital em 2000 e 2012–2013 para validar
 * o comportamento de séries incompletas no texto, gráfico e tabela.
 */
export function buildAltamiraGapSeries(baseSeries: SeriesPoint[]): SeriesPoint[] {
  const missingYears = new Set([2000, 2001, 2002, 2012, 2013]);
  return baseSeries.map((pt) =>
    missingYears.has(pt.year)
      ? { year: pt.year, value: null, byBiome: null }
      : pt,
  );
}

export interface AnalyticalSuggestion {
  id: string;
  question: string;
  territoryCode: string;
  requestedStartYear: number;
  useGapDemo?: boolean;
  subtitle: string;
  isDemo: boolean;
}

export const ANALYTICAL_SUGGESTIONS: AnalyticalSuggestion[] = [
  {
    id: "q-sorriso-2000",
    question: "Quanto a soja avançou em Sorriso desde 2000?",
    territoryCode: "5107925",
    requestedStartYear: 2000,
    subtitle: "MapBiomas Col. 11 · Soja em hectares (2000–2025)",
    isDemo: false,
  },
  {
    id: "q-lucas-2000",
    question: "Quanto a soja avançou em Lucas do Rio Verde desde 2000?",
    territoryCode: "5105259",
    requestedStartYear: 2000,
    subtitle: "MapBiomas Col. 11 · Soja em hectares (2000–2025)",
    isDemo: false,
  },
  {
    id: "q-sapezal-2000",
    question: "Como evoluiu a soja em Sapezal desde 2000?",
    territoryCode: "5107875",
    requestedStartYear: 2000,
    subtitle: "MapBiomas Col. 11 · Soja em hectares (2000–2025)",
    isDemo: false,
  },
  {
    id: "q-altamira-lacuna",
    question: "Quanto a soja avançou em Altamira desde 2000?",
    territoryCode: "1500602",
    requestedStartYear: 2000,
    useGapDemo: true,
    subtitle: "Série com lacuna em 2000 · Dados de demonstração",
    isDemo: true,
  },
  {
    id: "q-lem-2000",
    question: "Quanto a soja avançou em Luís Eduardo Magalhães desde 2000?",
    territoryCode: "2919553",
    requestedStartYear: 2000,
    subtitle: "MapBiomas Col. 11 · Matopiba (2000–2025)",
    isDemo: false,
  },
];

export interface ParsedQuestion {
  territory: TerritoryData;
  requestedStartYear: number;
  series: SeriesPoint[];
  source: string;
  isDemo: boolean;
}

export function resolveAnalyticalQuestion(question: string): ParsedQuestion {
  const norm = normalizeText(question);
  const yearMatch = norm.match(/\b(20\d{2})\b/);
  const parsedYear = yearMatch ? Number(yearMatch[1]) : 2000;
  const requestedStartYear = Math.min(2025, Math.max(2000, parsedYear));

  // Match explicit territory name in question
  let matched = TERRITORIES.find((t) => norm.includes(normalizeText(t.name)));
  if (!matched) {
    matched = getTerritoryByCode("5107925") ?? TERRITORIES[0];
  }

  const forceGapDemo =
    matched.code === "1500602" &&
    (norm.includes("lacuna") || norm.includes("demo") || norm.includes("altamira"));

  if (forceGapDemo) {
    return {
      territory: matched,
      requestedStartYear,
      series: buildAltamiraGapSeries(matched.soySeries),
      source: "MapBiomas Col. 11 · recorte com lacunas (Dados de demonstração)",
      isDemo: true,
    };
  }

  return {
    territory: matched,
    requestedStartYear,
    series: matched.soySeries,
    source: matched.source,
    isDemo: false,
  };
}

export function createSeededInvestigations(): SavedInvestigation[] {
  const sorriso = getTerritoryByCode("5107925")!;
  const sorrisoRes = buildInvestigationResponse(
    sorriso,
    sorriso.soySeries,
    sorriso.source,
    false,
    2000,
  );

  const altamira = getTerritoryByCode("1500602")!;
  const altamiraSeries = buildAltamiraGapSeries(altamira.soySeries);
  const altamiraSource = "MapBiomas Col. 11 · recorte com lacunas (Dados de demonstração)";
  const altamiraRes = buildInvestigationResponse(
    altamira,
    altamiraSeries,
    altamiraSource,
    true,
    2000,
  );

  return [
    {
      id: "inv-sorriso-2000",
      title: "Avanço da soja em Sorriso desde 2000",
      territoryLabel: "Sorriso, MT",
      periodLabel: "2000–2025",
      updatedAt: "2026-12-01T14:30:00-03:00",
      isDemo: true,
      snapshot: {
        camera: {
          center: sorriso.centroid,
          zoom: 8.6,
          bearing: 0,
          pitch: 0,
        },
        territorySelection: {
          code: sorriso.code,
          name: sorriso.name,
          uf: sorriso.uf,
        },
        activeMeasurement: {
          territoryCode: sorriso.code,
          territoryName: sorriso.name,
          uf: sorriso.uf,
          metricId: "mapbiomas_soja_ha",
          metricLabel: "Área de soja (MapBiomas)",
          unit: "ha",
          source: sorriso.source,
          isDemo: false,
          requestedStartYear: 2000,
          series: sorriso.soySeries,
          selectedYear: 2025,
          landUseLatest: sorriso.landUseLatest,
        },
        layers: {
          satellite: true,
          labels: true,
          ufBorders: true,
          municipalitySelection: true,
          measurementChoropleth: true,
          mapbiomasRaster: false,
          mapbiomasRasterMode: "soy",
          mapbiomasOpacity: 0.72,
        },
        layoutMode: "free",
        gridSplitWidth: 460,
        dashboardExpanded: false,
        windows: [
          {
            id: "win-seed-chat-1",
            type: "chat",
            title: "Chat 1 · Sorriso",
            freeRect: { x: 16, y: 76, width: 392, height: 460 },
            gridOrder: 0,
            zIndex: 10,
            pinned: false,
            minimized: false,
            chat: {
              territoryCode: sorriso.code,
              draft: "",
              messages: [
                {
                  id: "m-seed-u1",
                  role: "user",
                  text: "Quanto a soja avançou em Sorriso desde 2000?",
                  createdAt: "2026-12-01T14:25:00-03:00",
                },
                {
                  id: "m-seed-a1",
                  role: "assistant",
                  text: sorrisoRes.text,
                  createdAt: "2026-12-01T14:25:02-03:00",
                  isDemo: true,
                  summary: sorrisoRes.summary,
                },
              ],
            },
          },
          {
            id: "win-seed-dash-1",
            type: "dashboard",
            title: "Dashboard · Soja em Sorriso",
            freeRect: { x: 420, y: 76, width: 448, height: 460 },
            gridOrder: 1,
            zIndex: 11,
            pinned: false,
            minimized: false,
            dashboard: { activeTab: "chart" },
          },
          {
            id: "win-seed-note-1",
            type: "note",
            title: "Nota · Sorriso",
            freeRect: { x: 880, y: 76, width: 344, height: 340 },
            gridOrder: 2,
            zIndex: 12,
            pinned: true,
            minimized: false,
            note: {
              content:
                "Município atravessa os biomas Cerrado e Amazônia; o avanço ocorreu principalmente entre 2000 e 2008, com estabilização acima de 540 mil ha após 2016.",
              findings: [
                {
                  id: "f-seed-1",
                  territory: "Sorriso (MT)",
                  year: 2025,
                  valueHa: 552634.5,
                  periodLabel: "2000–2025",
                  source: sorriso.source,
                  isDemo: false,
                  createdAt: "2026-12-01T14:29:00-03:00",
                },
              ],
            },
          },
        ],
      },
    },
    {
      id: "inv-altamira-demo",
      title: "Expansão com lacuna em Altamira (2000–2025)",
      territoryLabel: "Altamira, PA",
      periodLabel: "2003–2025 (lacuna em 2000)",
      updatedAt: "2026-11-28T11:10:00-03:00",
      isDemo: true,
      snapshot: {
        camera: {
          center: altamira.centroid,
          zoom: 7.1,
          bearing: 0,
          pitch: 0,
        },
        territorySelection: {
          code: altamira.code,
          name: altamira.name,
          uf: altamira.uf,
        },
        activeMeasurement: {
          territoryCode: altamira.code,
          territoryName: altamira.name,
          uf: altamira.uf,
          metricId: "mapbiomas_soja_ha",
          metricLabel: "Área de soja (série com lacuna)",
          unit: "ha",
          source: altamiraSource,
          isDemo: true,
          requestedStartYear: 2000,
          series: altamiraSeries,
          selectedYear: 2025,
          landUseLatest: altamira.landUseLatest,
        },
        layers: {
          satellite: true,
          labels: true,
          ufBorders: true,
          municipalitySelection: true,
          measurementChoropleth: true,
          mapbiomasRaster: false,
          mapbiomasRasterMode: "soy",
          mapbiomasOpacity: 0.72,
        },
        layoutMode: "free",
        gridSplitWidth: 460,
        dashboardExpanded: false,
        windows: [
          {
            id: "win-alt-chat",
            type: "chat",
            title: "Chat 1 · Altamira",
            freeRect: { x: 96, y: 88, width: 420, height: 450 },
            gridOrder: 0,
            zIndex: 10,
            pinned: false,
            minimized: false,
            chat: {
              territoryCode: altamira.code,
              draft: "",
              messages: [
                {
                  id: "m-alt-u1",
                  role: "user",
                  text: "Quanto a soja avançou em Altamira desde 2000?",
                  createdAt: "2026-11-28T11:08:00-03:00",
                },
                {
                  id: "m-alt-a1",
                  role: "assistant",
                  text: altamiraRes.text,
                  createdAt: "2026-11-28T11:08:02-03:00",
                  isDemo: true,
                  summary: altamiraRes.summary,
                },
              ],
            },
          },
        ],
      },
    },
  ];
}
