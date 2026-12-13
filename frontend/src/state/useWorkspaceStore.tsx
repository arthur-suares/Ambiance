import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  askPipeline,
  fetchBrazilGeoJson,
  fetchChoropleth,
  fetchDeterAlerts,
  fetchFacilities,
  fetchFlows,
  fetchHealth,
  fetchMeta,
  fetchMunicipalityProfile,
  fetchRecentFires,
  fetchTemporal,
} from "../api/ambianceClient";
import { buildInvestigationResponse, computeSeriesStats, normalizeText } from "../data/analytics";
import { cleanAnalyticalTitle, getDashboardCharts } from "../components/modules/DashboardCharts";
import {
  DEFAULT_GLOBE_CAMERA,
  getTerritoryByCode,
  resolveAnalyticalQuestion,
} from "../data/demoDatasets";
import statesGeoJson from "../data/ufs.json";
import {
  addHistoryItem,
  buildHistoryExport,
  clearHistoryStore,
  findRecentHistoryMatch,
  HISTORY_MAX_ITEMS,
  HISTORY_SHORTCUT_DAYS,
  listHistoryItems,
  mergeHistoryItems,
  normalizeQuestion,
  parseHistoryExport,
  sortHistoryItemsDesc,
} from "./historyDb";
import { loadPersistedStorage, readLiveCamera, savePersistedStorage } from "./storage";
import type {
  FlowArc,
  ActiveMeasurement,
  AgroMetaResponse,
  AskPipelineResponse,
  CameraCommand,
  CameraState,
  ChatMessage,
  DashboardPayload,
  DeterPoint,
  DeterResponse,
  EvolutionConfig,
  EvolutionResult,
  GeneratedReportPayload,
  DrawerTab,
  HistoryItem,
  InvestigationSnapshot,
  LayerSettings,
  LayoutMode,
  NoteFinding,
  PersistedStorage,
  PipelineHealth,
  PipelineLayersState,
  PipelineLayerConfig,
  PipelineTable,
  RasterMode,
  SavedChatThread,
  SavedInvestigation,
  SelectedTerritoryItem,
  SelectionToolGranularity,
  StudioDashboard,
  TemporalResponse,
  TerritorySelection,
  ThinkingStep,
  WindowRect,
  WindowType,
  WorkspaceWindow,
} from "../types";

export interface WorkspaceState {
  activeDrawer: DrawerTab;
  layoutMode: LayoutMode;
  mapProjection: "globe" | "mercator";
  gridSplitWidth: number;
  dashboardExpanded: boolean;
  camera: CameraState;
  cameraCommand: CameraCommand | null;
  territorySelection: TerritorySelection | null;
  activeMeasurement: ActiveMeasurement | null;
  layers: LayerSettings;
  pipelineHealth: PipelineHealth;
  agroMeta: AgroMetaResponse | null;
  pipelineLayers: PipelineLayersState;
  highlightCodes: string[];
  selectedAlert: DeterPoint | null;
  evolution: EvolutionResult | null;
  latestPipelineEvidence: {
    question: string;
    answer: string;
    tables: PipelineTable[];
    dashboard: StudioDashboard | null;
    isLive: boolean;
  } | null;
  windows: WorkspaceWindow[];
  savedChats: SavedChatThread[];
  activeMobileModuleId: string | null;
  investigations: SavedInvestigation[];
  activeInvestigationId: string | null;
  isDirty: boolean;
  recents: PersistedStorage["recents"];
  rasterStatus: { loading: boolean; error: string | null };
  municipalityGeoLoading: boolean;
  toastMessage: string | null;
  historyItems: HistoryItem[];
  selectionTool: {
    active: boolean;
    granularity: SelectionToolGranularity;
    multiMode: boolean;
  };
  selectedTerritories: SelectedTerritoryItem[];
  selectionStudioOpen: boolean;
  selectionStudioInitialTab: "dashboard" | "report";
  activeReport: GeneratedReportPayload | null;
  tutorialsOpen: boolean;
  /** Modo foco: com o botão pressionado, clicar no mapa foca num estado e depois num município. */
  focusMode: boolean;
  /** Lugar em foco no modo foco (para o resumo na legenda). */
  focusPlace: FocusPlace | null;
}

export interface FocusPlace {
  kind: "state" | "municipality";
  code: string;
  name: string;
  uf: string;
  ufCode: string;
}

const DEFAULT_LAYERS: LayerSettings = {
  satellite: true,
  labels: true,
  ufBorders: true,
  municipalityBorders: false,
  municipalitySelection: true,
  measurementChoropleth: true,
  mapbiomasRaster: false,
  mapbiomasRasterMode: "soy",
  mapbiomasOpacity: 0.72,
};

const DEFAULT_PIPELINE_LAYERS: PipelineLayersState = {
  choropleth: {
    enabled: false,
    metric: "ibge_soja_producao_t",
    year: 2024,
    uf: "",
    bioma: "",
    data: null,
    loading: false,
    error: null,
  },
  flows: {
    enabled: false,
    product: "soja",
    year: 2022,
    uf: "",
    origin: "",
    data: null,
    loading: false,
    error: null,
  },
  deter: {
    enabled: false,
    year: 2025,
    uf: "",
    bioma: "",
    mode: "points",
    data: null,
    loading: false,
    error: null,
  },
  recentFires: {
    enabled: false,
    hours: 6,
    uf: "",
    data: null,
    loading: false,
    error: null,
  },
  facilities: {
    enabled: false,
    chain: "soja",
    uf: "",
    data: null,
    loading: false,
    error: null,
  },
};

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

const PLUGIN_ALIAS_MAP: Record<string, string> = {
  mapa: "mapa",
  evolucao: "evolucao",
  dashboard: "dashboard",
  relatorio: "relatorio",
  sql: "sql",
  dados: "sql",
  leis: "leis",
  lei: "leis",
};

function parsePluginMentions(
  raw: string,
  explicit: string[] = [],
): { plugins: string[]; cleanText: string } {
  const seen = new Set<string>();
  const addPlugin = (slug: string) => {
    const folded = slug
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    const canonical = PLUGIN_ALIAS_MAP[folded];
    if (canonical) seen.add(canonical);
  };

  for (const item of explicit) addPlugin(item);

  const stripped = raw
    .replace(/(^|\s)@([a-zA-Z0-9_\u00C0-\u00FF-]+)/g, (full, prefix: string, token: string) => {
      const folded = token
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");
      if (PLUGIN_ALIAS_MAP[folded]) {
        seen.add(PLUGIN_ALIAS_MAP[folded]);
        return prefix;
      }
      return full;
    })
    .replace(/\s{2,}/g, " ")
    .trim();

  return {
    plugins: Array.from(seen),
    cleanText: stripped || raw.trim(),
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

// Janelas nas laterais (Chat à direita; Dashboard e Notas à esquerda) e mais estreitas: o mapa
// centraliza o foco no espaço livre entre elas (ver padding em MapCanvas). Antes Chat e Dashboard
// abriam lado a lado à esquerda e cobriam o município da pergunta.
function getToolbarExtraOffset(hasSelectionUi: boolean, measuredBottom: number): number {
  if (!hasSelectionUi && measuredBottom <= 0) return 0;
  const reserve = measuredBottom > 0 ? measuredBottom : hasSelectionUi ? 270 : 0;
  return reserve > 0 ? Math.max(0, reserve + 14 - 76) : 0;
}

function getDefaultWindowRect(type: WindowType, countOfSameOrAll: number, extraTopOffset = 0): WindowRect {
  const stageW = typeof window !== "undefined" ? Math.max(360, window.innerWidth - 84) : 1356;
  const vh = typeof window !== "undefined" ? window.innerHeight : 900;
  const offset = (countOfSameOrAll % 4) * 28;

  if (type === "chat") {
    const w = Math.min(360, Math.max(300, stageW - 90));
    const topY = 76 + extraTopOffset + (countOfSameOrAll % 4) * 24;
    const maxH = extraTopOffset > 0 ? Math.max(220, vh - topY - 24) : Math.max(280, vh - 190);
    const h = Math.min(440, maxH);
    // Reserva 74px na direita para não cobrir .map-nav-controls nem a bolinha recolhida da seleção.
    const slot = countOfSameOrAll % 4;
    const sideBySide = slot === 1 && stageW - 2 * (w + 74) > 360;
    const x = sideBySide ? stageW - 2 * w - 90 : stageW - w - 74 - (countOfSameOrAll % 4) * 24;
    return {
      x: clamp(x, 12, Math.max(12, stageW - w - 74)),
      y: clamp(topY, 72, Math.max(72, vh - h - 24)),
      width: w,
      height: h,
    };
  }
  if (type === "dashboard" || type === "evolution") {
    const dashMaxW = stageW > 960 ? Math.min(540, stageW - 416) : Math.min(460, stageW - 32);
    const w = Math.min(type === "evolution" ? 380 : dashMaxW, Math.max(300, stageW - 32));
    const h = Math.min(type === "evolution" ? 540 : 560, Math.max(320, vh - 144));
    const staggerY = (countOfSameOrAll % 4) * 48;
    return {
      x: clamp(16 + offset, 12, Math.max(12, stageW - w - 16)),
      y: clamp(76 + staggerY, 72, Math.max(72, vh - h - 96)),
      width: w,
      height: h,
    };
  }
  const w = Math.min(340, Math.max(300, stageW - 32));
  const h = Math.min(300, Math.max(240, vh - 240));
  const staggerY = (countOfSameOrAll % 4) * 32;
  return {
    x: clamp(16 + offset, 12, Math.max(12, stageW - w - 16)),
    y: clamp(vh - h - 110 - staggerY, 72, Math.max(72, vh - h - 96)),
    width: w,
    height: h,
  };
}

export function clampRectToViewport(rect: WindowRect): WindowRect {
  const vw =
    typeof window !== "undefined"
      ? window.innerWidth > 768
        ? window.innerWidth - 84
        : window.innerWidth
      : 1356;
  const vh = typeof window !== "undefined" ? window.innerHeight : 900;
  const minW = 300;
  const minH = 220;
  const width = clamp(rect.width, minW, Math.max(minW, vw - 24));
  const height = clamp(rect.height, minH, Math.max(minH, vh - 96));
  const maxX = Math.max(12, vw - Math.min(width, 240));
  const maxY = Math.max(68, vh - 110);
  return {
    x: clamp(rect.x, 12, maxX),
    y: clamp(rect.y, 68, maxY),
    width,
    height,
  };
}

function nextZIndex(windows: WorkspaceWindow[]): number {
  return windows.reduce((max, w) => Math.max(max, w.zIndex), 10) + 1;
}

function clearMaximizedWindows(windows: WorkspaceWindow[], exceptId?: string): WorkspaceWindow[] {
  return windows.map((w) => (w.maximized && w.id !== exceptId ? { ...w, maximized: false } : w));
}

function showOnlyChat(windows: WorkspaceWindow[], activeId: string): WorkspaceWindow[] {
  return windows.map((window) => {
    if (window.type !== "chat") return window;
    if (window.id === activeId) {
      return window.historyOnly ? { ...window, historyOnly: false } : window;
    }
    return window.historyOnly
      ? window
      : { ...window, historyOnly: true, minimized: true, maximized: false };
  });
}

function computeFeatureBbox(geom: GeoJSON.Geometry): [number, number, number, number] | undefined {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const visit = (coords: unknown): void => {
    if (!Array.isArray(coords) || coords.length === 0) return;
    if (typeof coords[0] === "number" && typeof coords[1] === "number") {
      minX = Math.min(minX, coords[0]);
      minY = Math.min(minY, coords[1]);
      maxX = Math.max(maxX, coords[0]);
      maxY = Math.max(maxY, coords[1]);
      return;
    }
    for (const item of coords) visit(item);
  };
  if ("coordinates" in geom) {
    visit(geom.coordinates);
  }
  if (!Number.isFinite(minX)) return undefined;
  return [minX, minY, maxX, maxY];
}

/** Caixa que envolve os alertas (ignora os 2% mais afastados de cada lado). */
function pointsBbox(points: DeterPoint[]): [number, number, number, number] | null {
  if (!points || points.length === 0) return null;
  const lons = points.map((p) => p.lon).filter(Number.isFinite).sort((a, b) => a - b);
  const lats = points.map((p) => p.lat).filter(Number.isFinite).sort((a, b) => a - b);
  if (lons.length === 0 || lats.length === 0) return null;
  const pick = (values: number[], q: number) => values[Math.min(values.length - 1, Math.max(0, Math.round(q * (values.length - 1))))];
  const trim = points.length >= 50 ? 0.02 : 0;
  const box: [number, number, number, number] = [pick(lons, trim), pick(lats, trim), pick(lons, 1 - trim), pick(lats, 1 - trim)];
  // Um alerta só (ou todos no mesmo lugar): abre um pouco a caixa.
  if (box[2] - box[0] < 0.2) { box[0] -= 0.1; box[2] += 0.1; }
  if (box[3] - box[1] < 0.2) { box[1] -= 0.1; box[3] += 0.1; }
  return box;
}

function buildPipelineConfig(pl: PipelineLayersState): InvestigationSnapshot["pipelineConfig"] {
  return {
    choropleth: {
      enabled: pl.choropleth.enabled,
      metric: pl.choropleth.metric,
      year: pl.choropleth.year,
      uf: pl.choropleth.uf,
      bioma: pl.choropleth.bioma,
      code: pl.choropleth.code,
      strictYear: pl.choropleth.strictYear,
    },
    flows: {
      enabled: pl.flows.enabled,
      product: pl.flows.product,
      year: pl.flows.year,
      uf: pl.flows.uf,
      origin: pl.flows.origin,
      strictYear: pl.flows.strictYear,
      bioma: pl.flows.bioma,
    },
    deter: {
      enabled: pl.deter.enabled,
      year: pl.deter.year,
      uf: pl.deter.uf,
      bioma: pl.deter.bioma,
      mode: pl.deter.mode,
      code: pl.deter.code,
      strictYear: pl.deter.strictYear,
    },
    recentFires: {
      enabled: pl.recentFires.enabled,
      hours: pl.recentFires.hours,
      uf: pl.recentFires.uf,
      code: pl.recentFires.code,
    },
    facilities: {
      enabled: pl.facilities.enabled,
      chain: pl.facilities.chain,
      uf: pl.facilities.uf,
      code: pl.facilities.code,
      bioma: pl.facilities.bioma,
    },
  };
}

function buildMeasurementFromTemporal(
  temporal: TemporalResponse | null | undefined,
  fallbackLandUse: ActiveMeasurement["landUseLatest"] = [],
): ActiveMeasurement | null {
  if (!temporal || !Array.isArray(temporal.frames) || temporal.frames.length === 0) return null;
  const tSeries = temporal.frames
    .filter((f) => /^\d{4}$/.test(f.period))
    .map((f) => ({ year: Number(f.period), value: f.value }));
  if (tSeries.length === 0) return null;
  const st = computeSeriesStats(tSeries, Number(temporal.frames[0]?.period) || 2000);
  const localT = temporal.code ? getTerritoryByCode(temporal.code) : undefined;
  return {
    territoryCode: temporal.code || temporal.uf || "BR",
    territoryName: temporal.focus?.name || temporal.scope || localT?.name || "",
    uf: temporal.uf || localT?.uf || "",
    metricId: temporal.metric,
    metricLabel: temporal.label,
    unit: temporal.unit,
    source: temporal.source,
    isDemo: false,
    requestedStartYear: st.requestedStartYear,
    series: tSeries,
    selectedYear: st.lastObserved?.year ?? 2025,
    landUseLatest: localT?.landUseLatest ?? fallbackLandUse,
  };
}

/** Município em foco e rótulo legível de uma resposta (para o histórico). */
function resolveFocusAndLabel(params: {
  temporal?: TemporalResponse | null;
  mapSpec?: AskPipelineResponse["map_spec"];
}): { focusCode: string; territoryLabel: string; territorySelection: TerritorySelection | null } {
  const { temporal, mapSpec } = params;
  const isMun = (c: unknown) => c != null && /^\d{7}$/.test(String(c));
  const answerCodes = (mapSpec?.highlight_codes ?? []).filter(isMun).map(String);
  const focusCode = isMun(temporal?.code)
    ? String(temporal?.code)
    : isMun(mapSpec?.municipality_code)
      ? String(mapSpec?.municipality_code)
      : answerCodes.length === 1
        ? answerCodes[0]
        : "";
  const localT = focusCode ? getTerritoryByCode(focusCode) : undefined;
  let territoryLabel = "";
  if (focusCode) {
    const name = temporal?.focus?.name || temporal?.scope || localT?.name || "";
    const uf = temporal?.uf || localT?.uf || mapSpec?.uf || "";
    territoryLabel = [name, uf].filter(Boolean).join(", ");
  } else if (temporal?.focus?.name) {
    territoryLabel = temporal.uf && temporal.focus.name !== temporal.uf
      ? `${temporal.focus.name}, ${temporal.uf}`
      : temporal.focus.name;
  } else {
    territoryLabel = temporal?.uf || mapSpec?.uf || mapSpec?.bioma || "";
  }
  let territorySelection: TerritorySelection | null = null;
  if (localT) {
    territorySelection = {
      code: localT.code,
      name: localT.name,
      uf: localT.uf,
      bbox: localT.bbox,
      centroid: localT.centroid,
      bioma: localT.biomes.join(" / "),
    };
  } else if (focusCode) {
    territorySelection = {
      code: focusCode,
      name: temporal?.focus?.name || temporal?.scope || focusCode,
      uf: temporal?.uf || mapSpec?.uf || "",
    };
  }
  return { focusCode, territoryLabel, territorySelection };
}

/** Janelas que voltam ao recarregar (a de evolução depende de dados que não ficam salvos). */
function buildPersistedData(st: WorkspaceState): PersistedStorage {
  const camera = readLiveCamera() ?? st.camera;
  const windows = st.windows.filter((w) => w.type !== "evolution");
  return {
    version: 1,
    investigations: st.investigations,
    recents: st.recents,
    session: {
      windows,
      camera,
      territorySelection: st.territorySelection,
      activeMeasurement: st.activeMeasurement,
      highlightCodes: st.highlightCodes,
      pipelineConfig: buildPipelineConfig(st.pipelineLayers),
      activeMobileModuleId: windows.some((w) => w.id === st.activeMobileModuleId) ? st.activeMobileModuleId : null,
      layoutMode: st.layoutMode,
      latestPipelineEvidence: st.latestPipelineEvidence,
      savedAt: new Date().toISOString(),
    },
  };
}

function cloneSnapshot(state: WorkspaceState): InvestigationSnapshot {
  return JSON.parse(
    JSON.stringify({
      camera: state.camera,
      territorySelection: state.territorySelection,
      activeMeasurement: state.activeMeasurement,
      layers: state.layers,
      highlightCodes: state.highlightCodes,
      pipelineConfig: buildPipelineConfig(state.pipelineLayers),
      windows: state.windows,
      layoutMode: state.layoutMode,
      gridSplitWidth: state.gridSplitWidth,
      dashboardExpanded: state.dashboardExpanded,
    }),
  ) as InvestigationSnapshot;
}

interface WorkspaceActions {
  setActiveDrawer: (tab: DrawerTab) => void;
  setLayoutMode: (mode: LayoutMode) => void;
  setGridSplitWidth: (width: number) => void;
  toggleDashboardExpanded: () => void;
  updateCameraFromMap: (camera: CameraState) => void;
  flyToGlobeHome: () => void;
  focusSelection: () => void;
  toggle3D: () => void;
  toggleFocusMode: (force?: boolean) => void;
  setFocusPlace: (place: FocusPlace | null) => void;
  toggleMapProjection: () => void;
  stepZoom: (delta: number) => void;
  resetNorth: () => void;
  selectTerritory: (code: string, hit?: { name: string; uf: string; lon?: number; lat?: number; bioma?: string }) => void;
  runAnalyticalQuestion: (
    question: string,
    targetChatId?: string,
    requestedPlugins?: string[],
    options?: {
      thinking?: boolean;
      attachments?: Array<{ id: string; name: string; size: number; textContext?: string }>;
      skipHistory?: boolean;
      /** Abre um chat novo em vez de continuar o da frente (pergunta vinda da landing). */
      newChat?: boolean;
    },
  ) => void;
  refreshChatMessage: (chatId: string, messageId: string, question: string) => void;
  stopAnalyticalQuestion: (chatWindowId: string) => void;
  selectMeasurementYear: (year: number) => void;
  setLayerSetting: <K extends keyof LayerSettings>(key: K, value: LayerSettings[K]) => void;
  toggleMapbiomasRaster: (mode?: RasterMode) => void;
  setMapbiomasConfig: (patch: { enabled?: boolean; year?: number; mode?: RasterMode; classes?: number[] }) => void;
  setRasterStatus: (status: { loading: boolean; error: string | null }) => void;
  setMunicipalityGeoLoading: (loading: boolean) => void;
  setSelectedAlert: (alert: DeterPoint | null) => void;
  setHighlightCodes: (codes: string[]) => void;
  loadChoroplethLayer: (patch?: Partial<PipelineLayerConfig<"choropleth">>) => Promise<void>;
  loadFlowsLayer: (patch?: Partial<PipelineLayerConfig<"flows">>) => Promise<void>;
  loadDeterLayer: (
    patch?: Partial<PipelineLayerConfig<"deter">>,
  ) => Promise<DeterResponse | null>;
  loadRecentFiresLayer: (patch?: Partial<PipelineLayerConfig<"recentFires">>) => Promise<void>;
  loadFacilitiesLayer: (patch?: Partial<PipelineLayerConfig<"facilities">>) => Promise<void>;
  showMapResult: (spec: AskPipelineResponse["map_spec"]) => void;
  loadLiveTemporalMetric: (
    metric: string,
    code?: string,
    uf?: string,
    startYear?: number,
    endYear?: number,
  ) => Promise<void>;
  openChat: () => string;
  createNewChat: (maximize?: boolean) => string;
  openChatFromHistory: (threadId: string, maximize?: boolean) => void;
  deleteSavedChat: (threadId: string) => void;
  openNote: (initialFinding?: NoteFinding) => string;
  openEvolution: () => void;
  openEvolutionWithResult: (temporal: TemporalResponse, dashboard: StudioDashboard | null) => void;
  openEvolutionForSelection: () => Promise<void>;
  syncEvolutionToDashboard: () => void;
  applyEvolution: (windowId: string, config: EvolutionConfig, temporal: TemporalResponse, dashboard: StudioDashboard | null) => void;
  setEvolutionFrame: (index: number) => void;
  setEvolutionVisible: (visible: boolean) => void;
  openDashboard: (preferredTab?: DashboardPayload["activeTab"], options?: {
    maximize?: boolean;
    evidence?: DashboardPayload["evidence"];
    sourceChatId?: string;
  }) => string;
  focusWindow: (id: string) => void;
  closeWindow: (id: string) => void;
  togglePin: (id: string) => void;
  toggleMinimize: (id: string) => void;
  toggleMaximize: (id: string) => void;
  sendWindowToGrid: (id: string) => void;
  updateFreeRect: (id: string, rect: WindowRect) => void;
  reorderGridWindow: (id: string, direction: "up" | "down") => void;
  setChatDraft: (id: string, draft: string) => void;
  renameWindow: (id: string, title: string) => void;
  setNoteContent: (id: string, content: string) => void;
  removeNoteFinding: (winId: string, findingId: string) => void;
  setDashboardTab: (id: string, tab: "chart" | "table" | "pipeline") => void;
  addFindingToNotes: (finding: Omit<NoteFinding, "id" | "createdAt">) => void;
  setActiveMobileModuleId: (id: string | null) => void;
  saveCurrentInvestigation: (customTitle?: string) => SavedInvestigation;
  openInvestigation: (id: string) => void;
  createNewInvestigation: () => void;
  renameInvestigation: (id: string, newTitle: string) => void;
  duplicateInvestigation: (id: string) => void;
  deleteInvestigation: (id: string) => void;
  openHistoryItem: (item: HistoryItem) => void;
  clearAllHistory: () => Promise<void>;
  exportHistoryJson: () => void;
  importHistoryJson: (
    rawText: string,
  ) => Promise<{ ok: boolean; error?: string; added?: number; skipped?: number }>;
  openTutorials: () => void;
  closeTutorials: () => void;
  showToast: (msg: string) => void;
  toggleSelectionTool: (force?: boolean) => void;
  setSelectionGranularity: (granularity: SelectionToolGranularity) => void;
  toggleSelectionMultiMode: () => void;
  toggleTerritoryInSelection: (item: SelectedTerritoryItem, additive: boolean) => void;
  removeSelectedTerritory: (kind: SelectionToolGranularity, code: string) => void;
  clearSelectedTerritories: () => void;
  openSelectionStudio: (initialTab?: "dashboard" | "report") => void;
  openReportStudio: (report?: GeneratedReportPayload | null) => void;
  closeSelectionStudio: () => void;
  attachSelectionToChat: () => void;
  setSelectionToolbarReserve: (bottomPx: number) => void;
  removeChatAttachedTerritory: (winId: string, kind: SelectionToolGranularity, code: string) => void;
  clearChatAttachedTerritories: (winId: string) => void;
}

const WorkspaceContext = createContext<(WorkspaceState & WorkspaceActions) | null>(null);

// Centro e zoom do globo que mostram a origem e os destinos das rotas, ponderados pelo volume.
function framingForRoutes(arcs: FlowArc[]): { center: [number, number]; zoom: number } | null {
  if (!arcs.length) return null;
  const rad = Math.PI / 180;
  const mean = (points: Array<[number, number, number]>): [number, number] => {
    let x = 0, y = 0, z = 0;
    for (const [lon, lat, w] of points) {
      x += w * Math.cos(lat * rad) * Math.cos(lon * rad);
      y += w * Math.cos(lat * rad) * Math.sin(lon * rad);
      z += w * Math.sin(lat * rad);
    }
    return [Math.atan2(y, x) / rad, Math.atan2(z, Math.hypot(x, y)) / rad];
  };
  const origin = mean(arcs.map((a) => [a.source[0], a.source[1], Math.max(1, a.volume_t)]));
  const dest = mean(arcs.map((a) => [a.target[0], a.target[1], Math.max(1, a.volume_t)]));
  // Centro puxado para a origem: o Brasil não fica na beirada do globo.
  const center = mean([[origin[0], origin[1], 1.6], [dest[0], dest[1], 1]]);
  const cosD = Math.sin(origin[1] * rad) * Math.sin(dest[1] * rad)
    + Math.cos(origin[1] * rad) * Math.cos(dest[1] * rad) * Math.cos((origin[0] - dest[0]) * rad);
  const distance = Math.acos(Math.max(-1, Math.min(1, cosD))) / rad;
  const zoom = distance > 110 ? 1.15 : distance > 70 ? 1.45 : distance > 35 ? 2 : 2.8;
  return { center: [Number(center[0].toFixed(3)), Number(center[1].toFixed(3))], zoom };
}

const CHAT_HISTORY_STORAGE_KEY = "ambiance_chat_history_v1";

function loadSavedChats(): SavedChatThread[] {
  try {
    const raw = window.localStorage.getItem(CHAT_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, 30);
  } catch {
    return [];
  }
}

function saveSavedChats(list: SavedChatThread[]) {
  try {
    window.localStorage.setItem(CHAT_HISTORY_STORAGE_KEY, JSON.stringify(list.slice(0, 30)));
  } catch {
    // ignore storage quota errors
  }
}

function deriveThreadTitle(win: WorkspaceWindow): string {
  const firstUser = win.chat?.messages.find((m) => m.role === "user")?.text.trim();
  if (firstUser && /^Chat \d+/i.test(win.title)) {
    return firstUser.length > 44 ? `${firstUser.slice(0, 44).trim()}…` : firstUser;
  }
  return win.title;
}

/** Câmera da visão 3D (botão 3D, foco em 3D e carregamento do mapa usam a mesma). */
export const VIEW_3D_PITCH = 55;
export const VIEW_3D_BEARING = -18;

export const WorkspaceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const persistedRef = useRef<PersistedStorage | null>(null);
  if (!persistedRef.current) {
    persistedRef.current = loadPersistedStorage();
  }
  // Sessão salva no navegador (conversas abertas, posição do mapa, camadas) para voltar ao recarregar.
  const initialSession = persistedRef.current.session;
  const restoredPipelineConfigRef = useRef<InvestigationSnapshot["pipelineConfig"] | null>(
    initialSession?.pipelineConfig ?? null,
  );
  const restoredWindowsRef = useRef<WorkspaceWindow[] | null>(null);
  if (!restoredWindowsRef.current) {
    restoredWindowsRef.current = (initialSession?.windows ?? []).map((w, i) => {
      // Janela salva espremida (ex.: quando o navegador estava estreito) volta ao tamanho normal.
      const normal = getDefaultWindowRect(w.type, i);
      const tooSmall = w.freeRect.width < normal.width * 0.75 || w.freeRect.height < normal.height * 0.6;
      return { ...w, freeRect: clampRectToViewport(tooSmall ? normal : w.freeRect) };
    });
  }
  const restoredWindows: WorkspaceWindow[] = restoredWindowsRef.current ?? [];

  const [state, setState] = useState<WorkspaceState>(() => ({
    activeDrawer: null,
    layoutMode: initialSession?.layoutMode ?? "free",
    mapProjection: "globe",
    gridSplitWidth: 460,
    dashboardExpanded: false,
    camera: initialSession?.camera ?? DEFAULT_GLOBE_CAMERA,
    cameraCommand: null,
    territorySelection: initialSession?.territorySelection ?? null,
    activeMeasurement: initialSession?.activeMeasurement ?? null,
    layers: DEFAULT_LAYERS,
    pipelineHealth: {
      online: false,
      agroPostgres: false,
      analytics: false,
      voice: false,
      tts: false,
    },
    agroMeta: null,
    pipelineLayers: DEFAULT_PIPELINE_LAYERS,
    highlightCodes: initialSession?.highlightCodes ?? [],
    selectedAlert: null,
    evolution: null,
    latestPipelineEvidence: initialSession?.latestPipelineEvidence ?? null,
    windows: restoredWindows,
    savedChats: loadSavedChats(),
    activeMobileModuleId:
      initialSession?.activeMobileModuleId &&
      restoredWindows.some((w) => w.id === initialSession.activeMobileModuleId)
        ? initialSession.activeMobileModuleId
        : null,
    investigations: persistedRef.current!.investigations,
    activeInvestigationId: null,
    isDirty: false,
    recents: persistedRef.current!.recents,
    rasterStatus: { loading: false, error: null },
    municipalityGeoLoading: false,
    toastMessage: null,
    historyItems: [],
    selectionTool: { active: false, granularity: "municipality", multiMode: false },
    selectedTerritories: [],
    selectionStudioOpen: false,
    selectionStudioInitialTab: "dashboard",
    activeReport: null,
    tutorialsOpen: false,
    focusMode: false,
    focusPlace: null,
  }));

  const stateRef = useRef(state);
  const layerRequests = useRef({ choropleth: 0, flows: 0, deter: 0, recentFires: 0, facilities: 0 });
  stateRef.current = state;

  const seqRef = useRef(1);
  const questionSequence = useRef(0);
  const activeAbortControllersRef = useRef<Map<string, { controller: AbortController; msgId: string }>>(new Map());
  const toastTimerRef = useRef<number | null>(null);
  const persistTimerRef = useRef<number | null>(null);
  const selectionToolbarReserveRef = useRef<number>(0);
  const preToolbarWindowsRef = useRef<Record<string, { y: number; height: number }>>({});
  const historyItemsRef = useRef<HistoryItem[]>([]);
  historyItemsRef.current = state.historyItems;
  const historyReadyRef = useRef<Promise<void>>(Promise.resolve());
  const historyLoadedRef = useRef(false);

  // Guarda a pergunta e a resposta no histórico do navegador (IndexedDB).
  const persistHistoryEntry = useCallback((item: HistoryItem) => {
    void addHistoryItem(item).then((saved) => {
      if (!saved) return;
      const next = sortHistoryItemsDesc([
        item,
        ...historyItemsRef.current.filter((h) => h.id !== item.id),
      ]).slice(0, HISTORY_MAX_ITEMS);
      historyItemsRef.current = next;
      setState((prev) => ({ ...prev, historyItems: next }));
    });
  }, []);

  const nextCommand = useCallback(
    (cmd: Omit<CameraCommand, "seq">): CameraCommand => ({
      ...cmd,
      seq: ++seqRef.current,
    }),
    [],
  );

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setState((prev) => ({ ...prev, toastMessage: msg }));
    toastTimerRef.current = window.setTimeout(() => {
      setState((prev) => ({ ...prev, toastMessage: null }));
    }, 3200);
  }, []);

  // Probe live Ambiance backend health + metadata on startup
  useEffect(() => {
    let active = true;
    fetchHealth().then(async (health) => {
      if (!active) return;
      setState((prev) => ({ ...prev, pipelineHealth: health }));
      if (health.online && health.agroPostgres) {
        try {
          const meta = await fetchMeta();
          if (active) {
            setState((prev) => ({ ...prev, agroMeta: meta }));
          }
        } catch {
          // Non-fatal
        }
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Carrega o histórico de perguntas do navegador (IndexedDB); se o navegador bloquear, segue sem ele.
  useEffect(() => {
    let active = true;
    historyReadyRef.current = listHistoryItems()
      .then((items) => {
        if (!active) return;
        historyItemsRef.current = items;
        setState((prev) => ({ ...prev, historyItems: items }));
      })
      .catch(() => {
        // IndexedDB indisponível
      })
      .finally(() => {
        historyLoadedRef.current = true;
      });
    return () => {
      active = false;
    };
  }, []);

  // Salva investigações, recentes e a sessão aberta. Mudanças de estrutura salvam na hora;
  // câmera/arrastar/rascunho salvam com um pequeno atraso e também ao sair da página.
  const criticalSessionSignature = useMemo(
    () =>
      JSON.stringify({
        w: state.windows.map((w) => [
          w.id,
          w.minimized,
          w.pinned,
          w.gridOrder,
          w.chat?.messages.length ?? 0,
          w.chat?.messages.map((m) => (m.pending ? 1 : m.interrupted ? 2 : 0)) ?? [],
          w.note?.findings.length ?? 0,
          w.dashboard?.activeTab ?? "",
        ]),
        ts: state.territorySelection?.code ?? "",
        am: state.activeMeasurement
          ? `${state.activeMeasurement.territoryCode}:${state.activeMeasurement.metricId}:${state.activeMeasurement.selectedYear}`
          : "",
        hc: state.highlightCodes,
        lm: state.layoutMode,
        mm: state.activeMobileModuleId,
        le: state.latestPipelineEvidence?.question ?? "",
        pl: buildPipelineConfig(state.pipelineLayers),
      }),
    [
      state.windows,
      state.territorySelection,
      state.activeMeasurement,
      state.highlightCodes,
      state.layoutMode,
      state.activeMobileModuleId,
      state.latestPipelineEvidence,
      state.pipelineLayers,
    ],
  );

  useEffect(() => {
    if (persistTimerRef.current) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    savePersistedStorage(buildPersistedData(stateRef.current));
  }, [state.investigations, state.recents, criticalSessionSignature]);

  useEffect(() => {
    if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      savePersistedStorage(buildPersistedData(stateRef.current));
    }, 150);
    return () => {
      if (persistTimerRef.current) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
    };
  }, [state.camera, state.windows]);

  useEffect(() => {
    const flushNow = () => {
      if (persistTimerRef.current) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      savePersistedStorage(buildPersistedData(stateRef.current));
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushNow();
    };
    window.addEventListener("beforeunload", flushNow);
    window.addEventListener("pagehide", flushNow);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("beforeunload", flushNow);
      window.removeEventListener("pagehide", flushNow);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Auto-sync completed chat windows into localStorage chat history
  useEffect(() => {
    const chatWindowsWithMsgs = state.windows.filter(
      (w) =>
        w.type === "chat" &&
        w.chat &&
        w.chat.messages.some((m) => !m.pending && m.text.trim().length > 0),
    );
    if (chatWindowsWithMsgs.length === 0) return;

    setState((prev) => {
      const byId = new Map(prev.savedChats.map((t) => [t.id, t]));
      let changed = false;

      for (const w of prev.windows) {
        if (w.type !== "chat" || !w.chat) continue;
        const cleanMsgs = w.chat.messages.filter((m) => !m.pending);
        if (cleanMsgs.length === 0) continue;

        const nextTitle = deriveThreadTitle(w);
        const latestAt = cleanMsgs[cleanMsgs.length - 1]?.createdAt || new Date().toISOString();
        const existing = byId.get(w.id);

        if (
          !existing ||
          existing.messages.length !== cleanMsgs.length ||
          existing.title !== nextTitle ||
          existing.updatedAt !== latestAt
        ) {
          byId.set(w.id, {
            id: w.id,
            title: nextTitle,
            updatedAt: latestAt,
            messages: cleanMsgs.map((m) => ({
              id: m.id,
              role: m.role,
              text: m.text,
              createdAt: m.createdAt,
              isDemo: m.isDemo,
              isLive: m.isLive,
              seconds: m.seconds,
              domain: m.domain,
              attachedTerritoryLabels: m.attachedTerritoryLabels,
              activePlugins: m.activePlugins,
              attachments: m.attachments,
              thinkingUsed: m.thinkingUsed,
              thinkingSteps: m.thinkingSteps,
              sources: m.sources,
              toolCalls: m.toolCalls,
              dashboard: m.dashboard,
              tables: m.dashboard?.tables?.length ? undefined : m.tables,
            })),
            territoryCode: w.chat.territoryCode,
          });
          changed = true;
        }
      }

      if (!changed) return prev;
      const merged = Array.from(byId.values())
        .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""))
        .slice(0, 30);
      saveSavedChats(merged);
      return { ...prev, savedChats: merged };
    });
  }, [state.windows]);

  // Clamp floating windows when browser resizes
  useEffect(() => {
    const onResize = () => {
      setState((prev) => ({
        ...prev,
        gridSplitWidth: clamp(
          prev.gridSplitWidth,
          320,
          Math.max(360, Math.round(window.innerWidth * 0.62)),
        ),
        windows: prev.windows.map((w) => ({
          ...w,
          freeRect: clampRectToViewport(w.freeRect),
        })),
      }));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const setActiveDrawer = useCallback((tab: DrawerTab) => {
    setState((prev) => ({
      ...prev,
      activeDrawer: prev.activeDrawer === tab ? null : tab,
    }));
  }, []);

  const setLayoutMode = useCallback((mode: LayoutMode) => {
    setState((prev) => ({
      ...prev,
      layoutMode: mode,
      isDirty: true,
    }));
  }, []);

  const setGridSplitWidth = useCallback((width: number) => {
    const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
    const stageMin = vw > 1100 ? 520 : 420;
    const maxW = Math.max(320, Math.min(Math.round(vw * 0.58), vw - 84 - stageMin));
    const clamped = clamp(width, 320, maxW);
    setState((prev) => ({
      ...prev,
      gridSplitWidth: clamped,
    }));
  }, []);

  const toggleDashboardExpanded = useCallback(() => {
    setState((prev) => ({
      ...prev,
      dashboardExpanded: !prev.dashboardExpanded,
    }));
  }, []);

  const updateCameraFromMap = useCallback((camera: CameraState) => {
    setState((prev) => ({
      ...prev,
      camera,
    }));
  }, []);

  const flyToGlobeHome = useCallback(() => {
    setState((prev) => ({
      ...prev,
      cameraCommand: nextCommand({
        kind: "flyTo",
        ...DEFAULT_GLOBE_CAMERA,
      }),
    }));
  }, [nextCommand]);

  // Alterna entre projeção globo 3D e mapa plano (Mercator).
  const toggleMapProjection = useCallback(() => {
    setState((prev) => ({
      ...prev,
      mapProjection: prev.mapProjection === "globe" ? "mercator" : "globe",
    }));
  }, []);

  // Botão 3D: inclina o mapa (o município selecionado vira um bloco elevado); de novo volta ao 2D.
  const toggle3D = useCallback(() => {
    setState((prev) => {
      const in3D = prev.camera.pitch > 5;
      return {
        ...prev,
        cameraCommand: nextCommand({
          kind: "flyTo",
          center: prev.camera.center,
          zoom: prev.camera.zoom,
          pitch: in3D ? 0 : VIEW_3D_PITCH,
          bearing: in3D ? 0 : VIEW_3D_BEARING,
        }),
      };
    });
  }, [nextCommand]);

  const toggleFocusMode = useCallback((force?: boolean) => {
    setState((prev) => {
      const next = typeof force === "boolean" ? force : !prev.focusMode;
      return next === prev.focusMode ? prev : { ...prev, focusMode: next };
    });
  }, []);

  const setFocusPlace = useCallback((place: FocusPlace | null) => {
    setState((prev) =>
      prev.focusPlace?.code === place?.code && prev.focusPlace?.kind === place?.kind ? prev : { ...prev, focusPlace: place },
    );
  }, []);

  // "Voltar ao foco": volta ao município da pergunta (ou ao planeta, se não houver seleção).
  const focusSelection = useCallback(() => {
    setState((prev) => {
      const sel = prev.territorySelection;
      const local = sel ? getTerritoryByCode(sel.code) : undefined;
      const bbox = sel?.bbox ?? local?.bbox;
      const centroid = sel?.centroid ?? local?.centroid;
      const cameraCommand = bbox
        ? nextCommand({ kind: "fitBounds", bbox })
        : centroid
          ? nextCommand({ kind: "flyTo", center: centroid, zoom: 8.6 })
          : nextCommand({ kind: "flyTo", ...DEFAULT_GLOBE_CAMERA });
      return { ...prev, cameraCommand };
    });
  }, [nextCommand]);

  const stepZoom = useCallback(
    (delta: number) => {
      setState((prev) => ({
        ...prev,
        cameraCommand: nextCommand({
          kind: "flyTo",
          center: prev.camera.center,
          zoom: clamp(prev.camera.zoom + delta, 1.2, 14),
          bearing: prev.camera.bearing,
          pitch: prev.camera.pitch,
        }),
      }));
    },
    [nextCommand],
  );

  const resetNorth = useCallback(() => {
    setState((prev) => ({
      ...prev,
      cameraCommand: nextCommand({
        kind: "flyTo",
        center: prev.camera.center,
        zoom: prev.camera.zoom,
        bearing: 0,
        pitch: 0,
      }),
    }));
  }, [nextCommand]);

  const setSelectedAlert = useCallback((alert: DeterPoint | null) => {
    setState((prev) => ({ ...prev, selectedAlert: alert }));
  }, []);

  const setHighlightCodes = useCallback((codes: string[]) => {
    setState((prev) => ({ ...prev, highlightCodes: codes }));
  }, []);

  // Live pipeline layer loaders
  const loadChoroplethLayer = useCallback(
    async (
      patch?: Partial<PipelineLayerConfig<"choropleth">> & { skipCamera?: boolean },
    ) => {
      const cur = stateRef.current.pipelineLayers.choropleth;
      const skipCamera = Boolean(patch?.skipCamera);
      const nextCfg = {
        enabled: patch?.enabled ?? cur.enabled,
        metric: patch?.metric ?? cur.metric,
        year: patch?.year ?? cur.year,
        uf: patch?.uf ?? cur.uf,
        bioma: patch?.bioma ?? cur.bioma,
        code: patch?.code ?? cur.code,
        strictYear: patch?.strictYear ?? cur.strictYear,
      };
      const request = ++layerRequests.current.choropleth;
      if (!nextCfg.enabled) {
        setState((prev) => ({
          ...prev,
          pipelineLayers: {
            ...prev.pipelineLayers,
            choropleth: { ...prev.pipelineLayers.choropleth, ...nextCfg, data: null, loading: false, error: null },
          },
          isDirty: true,
        }));
        return;
      }

      setState((prev) => ({
        ...prev,
        pipelineLayers: {
          ...prev.pipelineLayers,
          choropleth: { ...prev.pipelineLayers.choropleth, ...nextCfg, data: null, loading: true, error: null },
        },
        isDirty: true,
      }));
      try {
        const data = await fetchChoropleth({
          metric: nextCfg.metric,
          year: nextCfg.year,
          uf: nextCfg.uf || undefined,
          code: nextCfg.code || undefined,
          strictYear: nextCfg.strictYear,
          bioma: nextCfg.bioma || undefined,
          grain: "municipality",
        });
        if (request !== layerRequests.current.choropleth) return;
        setState((prev) => ({
          ...prev,
          pipelineLayers: {
            ...prev.pipelineLayers,
            choropleth: {
              ...prev.pipelineLayers.choropleth,
              ...nextCfg,
              year: data.year || nextCfg.year,
              data,
              loading: false,
              error: null,
            },
          },
          cameraCommand:
            !skipCamera && data.bbox && (nextCfg.uf || nextCfg.bioma || nextCfg.code)
              ? nextCommand({ kind: "fitBounds", bbox: data.bbox })
              : prev.cameraCommand,
        }));
      } catch (err) {
        if (request !== layerRequests.current.choropleth) return;
        setState((prev) => ({
          ...prev,
          pipelineLayers: {
            ...prev.pipelineLayers,
            choropleth: {
              ...prev.pipelineLayers.choropleth,
              ...nextCfg,
              loading: false,
              error: err instanceof Error ? err.message : "Erro ao carregar indicador.",
            },
          },
        }));
      }
    },
    [nextCommand],
  );

  const loadFlowsLayer = useCallback(
    async (
      patch?: Partial<PipelineLayerConfig<"flows">> & { skipCamera?: boolean },
    ) => {
      const skipCamera = Boolean(patch?.skipCamera);
      const cur = stateRef.current.pipelineLayers.flows;
      const nextCfg = {
        enabled: patch?.enabled ?? cur.enabled,
        product: patch?.product ?? cur.product,
        year: patch?.year ?? cur.year,
        uf: patch?.uf ?? cur.uf,
        origin: patch?.origin ?? cur.origin,
        strictYear: patch?.strictYear ?? cur.strictYear,
        bioma: patch?.bioma ?? cur.bioma,
      };
      const request = ++layerRequests.current.flows;
      if (!nextCfg.enabled) {
        setState((prev) => ({
          ...prev,
          pipelineLayers: {
            ...prev.pipelineLayers,
            flows: { ...prev.pipelineLayers.flows, ...nextCfg, loading: false, error: null },
          },
          isDirty: true,
        }));
        return;
      }

      setState((prev) => ({
        ...prev,
        pipelineLayers: {
          ...prev.pipelineLayers,
          flows: { ...prev.pipelineLayers.flows, ...nextCfg, data: null, loading: true, error: null },
        },
        isDirty: true,
      }));
      try {
        const data = await fetchFlows({
          product: nextCfg.product,
          year: nextCfg.year,
          uf: nextCfg.uf || undefined,
          strictYear: nextCfg.strictYear,
          bioma: nextCfg.bioma || undefined,
          origin: nextCfg.origin || undefined,
          // Mantém apenas as principais rotas para evitar poluição visual no globo.
          limit: nextCfg.origin ? 12 : 20,
        });
        if (request !== layerRequests.current.flows) return;
        const routesView = skipCamera ? null : framingForRoutes(data.arcs ?? []);
        setState((prev) => ({
          ...prev,
          // Rotas ligadas: o globo se afasta para mostrar a origem e os países de destino
          // (antes ficava no município e as linhas saíam da tela).
          ...(routesView ? { cameraCommand: nextCommand({ kind: "flyTo", ...routesView }) } : {}),
          pipelineLayers: {
            ...prev.pipelineLayers,
            flows: {
              ...prev.pipelineLayers.flows,
              ...nextCfg,
              year: data.year || nextCfg.year,
              data,
              loading: false,
              error: null,
            },
          },
        }));
      } catch (err) {
        if (request !== layerRequests.current.flows) return;
        setState((prev) => ({
          ...prev,
          pipelineLayers: {
            ...prev.pipelineLayers,
            flows: {
              ...prev.pipelineLayers.flows,
              ...nextCfg,
              loading: false,
              error: err instanceof Error ? err.message : "Erro ao carregar fluxos.",
            },
          },
        }));
      }
    },
    [nextCommand],
  );

  // Trocou o município manualmente com as rotas ligadas: recarrega as rotas desse território
  // (nunca sobrescreve origin com vazio quando territorySelection ainda não foi resolvido).
  const selectedFlowOrigin =
    state.territorySelection?.code && /^\d{7}$/.test(state.territorySelection.code) ? state.territorySelection.code : "";
  useEffect(() => {
    const flows = stateRef.current.pipelineLayers.flows;
    if (!flows.enabled || !selectedFlowOrigin || selectedFlowOrigin === (flows.origin || "")) return;
    void loadFlowsLayer({ origin: selectedFlowOrigin, uf: stateRef.current.territorySelection?.uf ?? flows.uf });
  }, [selectedFlowOrigin, loadFlowsLayer]);

  const loadDeterLayer = useCallback(
    async (
      patch?: Partial<PipelineLayerConfig<"deter">>,
    ): Promise<DeterResponse | null> => {
      const cur = stateRef.current.pipelineLayers.deter;
      const nextCfg = {
        enabled: patch?.enabled ?? cur.enabled,
        year: patch?.year ?? cur.year,
        uf: patch?.uf ?? cur.uf,
        bioma: patch?.bioma ?? cur.bioma,
        mode: patch?.mode ?? cur.mode ?? "points",
        code: patch?.code ?? cur.code,
        strictYear: patch?.strictYear ?? cur.strictYear,
      };
      // Só trocou pontos <-> hexágonos: os mesmos alertas, sem buscar de novo.
      const sameQuery =
        cur.data && cur.enabled && nextCfg.enabled &&
        nextCfg.year === cur.year && nextCfg.uf === cur.uf && nextCfg.bioma === cur.bioma &&
        nextCfg.code === cur.code && nextCfg.strictYear === cur.strictYear;
      if (sameQuery) {
        setState((prev) => ({
          ...prev,
          pipelineLayers: { ...prev.pipelineLayers, deter: { ...prev.pipelineLayers.deter, mode: nextCfg.mode } },
          isDirty: true,
        }));
        return cur.data;
      }
      const request = ++layerRequests.current.deter;
      if (!nextCfg.enabled) {
        setState((prev) => ({
          ...prev,
          pipelineLayers: {
            ...prev.pipelineLayers,
            deter: { ...prev.pipelineLayers.deter, ...nextCfg, data: null, loading: false, error: null },
          },
          isDirty: true,
        }));
        return null;
      }
      setState((prev) => ({
        ...prev,
        pipelineLayers: {
          ...prev.pipelineLayers,
          deter: { ...prev.pipelineLayers.deter, ...nextCfg, data: null, loading: true, error: null },
        },
        isDirty: true,
      }));
      try {
        const data = await fetchDeterAlerts({
          year: nextCfg.year,
          uf: nextCfg.uf || undefined,
          code: nextCfg.code || undefined,
          strictYear: nextCfg.strictYear,
          bioma: nextCfg.bioma || undefined,
        });
        if (request !== layerRequests.current.deter) return null;
        setState((prev) => ({
          ...prev,
          pipelineLayers: {
            ...prev.pipelineLayers,
            deter: {
              ...prev.pipelineLayers.deter,
              ...nextCfg,
              year: data.year || nextCfg.year,
              data,
              loading: false,
              error: null,
            },
          },
        }));
        return data;
      } catch (err) {
        if (request !== layerRequests.current.deter) return null;
        setState((prev) => ({
          ...prev,
          pipelineLayers: {
            ...prev.pipelineLayers,
            deter: {
              ...prev.pipelineLayers.deter,
              ...nextCfg,
              loading: false,
              error: err instanceof Error ? err.message : "Erro ao carregar alertas DETER.",
            },
          },
        }));
        return null;
      }
    },
    [],
  );

  const loadRecentFiresLayer = useCallback(
    async (patch?: Partial<PipelineLayerConfig<"recentFires">>) => {
      const cur = stateRef.current.pipelineLayers.recentFires;
      const nextCfg = {
        enabled: patch?.enabled ?? cur.enabled,
        hours: patch?.hours ?? cur.hours,
        uf: patch?.uf ?? cur.uf,
        code: patch?.code ?? cur.code,
      };
      const request = ++layerRequests.current.recentFires;
      if (!nextCfg.enabled) {
        setState((prev) => ({
          ...prev,
          pipelineLayers: {
            ...prev.pipelineLayers,
            recentFires: { ...prev.pipelineLayers.recentFires, ...nextCfg, loading: false, error: null },
          },
          isDirty: true,
        }));
        return;
      }
      setState((prev) => ({
        ...prev,
        pipelineLayers: {
          ...prev.pipelineLayers,
          recentFires: { ...prev.pipelineLayers.recentFires, ...nextCfg, data: null, loading: true, error: null },
        },
        isDirty: true,
      }));
      try {
        const data = await fetchRecentFires({
          hours: nextCfg.hours,
          uf: nextCfg.uf || undefined,
          code: nextCfg.code || undefined,
        });
        if (request !== layerRequests.current.recentFires) return;
        setState((prev) => ({
          ...prev,
          pipelineLayers: {
            ...prev.pipelineLayers,
            recentFires: {
              ...prev.pipelineLayers.recentFires,
              ...nextCfg,
              data,
              loading: false,
              error: null,
            },
          },
        }));
      } catch (err) {
        if (request !== layerRequests.current.recentFires) return;
        setState((prev) => ({
          ...prev,
          pipelineLayers: {
            ...prev.pipelineLayers,
            recentFires: {
              ...prev.pipelineLayers.recentFires,
              ...nextCfg,
              loading: false,
              error: err instanceof Error ? err.message : "Erro ao consultar focos INPE.",
            },
          },
        }));
      }
    },
    [],
  );

  const loadFacilitiesLayer = useCallback(
    async (patch?: Partial<PipelineLayerConfig<"facilities">>) => {
      const cur = stateRef.current.pipelineLayers.facilities;
      const nextCfg = {
        enabled: patch?.enabled ?? cur.enabled,
        chain: patch?.chain ?? cur.chain,
        uf: patch?.uf ?? cur.uf,
        code: patch?.code ?? cur.code,
        bioma: patch?.bioma ?? cur.bioma,
      };
      const request = ++layerRequests.current.facilities;
      if (!nextCfg.enabled) {
        setState((prev) => ({
          ...prev,
          pipelineLayers: {
            ...prev.pipelineLayers,
            facilities: { ...prev.pipelineLayers.facilities, ...nextCfg, loading: false, error: null },
          },
          isDirty: true,
        }));
        return;
      }
      setState((prev) => ({
        ...prev,
        pipelineLayers: {
          ...prev.pipelineLayers,
          facilities: { ...prev.pipelineLayers.facilities, ...nextCfg, data: null, loading: true, error: null },
        },
        isDirty: true,
      }));
      try {
        const data = await fetchFacilities({
          chain: nextCfg.chain,
          uf: nextCfg.uf || undefined,
          code: nextCfg.code || undefined,
          bioma: nextCfg.bioma || undefined,
        });
        if (request !== layerRequests.current.facilities) return;
        setState((prev) => ({
          ...prev,
          pipelineLayers: {
            ...prev.pipelineLayers,
            facilities: {
              ...prev.pipelineLayers.facilities,
              ...nextCfg,
              data,
              loading: false,
              error: null,
            },
          },
        }));
      } catch (err) {
        if (request !== layerRequests.current.facilities) return;
        setState((prev) => ({
          ...prev,
          pipelineLayers: {
            ...prev.pipelineLayers,
            facilities: {
              ...prev.pipelineLayers.facilities,
              ...nextCfg,
              loading: false,
              error: err instanceof Error ? err.message : "Erro ao carregar instalações.",
            },
          },
        }));
      }
    },
    [],
  );

  // Ao recarregar, religa as camadas que estavam no mapa (sem mexer na posição salva).
  useEffect(() => {
    if (!state.pipelineHealth.online || !restoredPipelineConfigRef.current) return;
    const pc = restoredPipelineConfigRef.current;
    restoredPipelineConfigRef.current = null;
    if (pc.choropleth?.enabled) void loadChoroplethLayer({ ...pc.choropleth, skipCamera: true });
    if (pc.flows?.enabled) void loadFlowsLayer({ ...pc.flows, skipCamera: true });
    if (pc.deter?.enabled) void loadDeterLayer(pc.deter);
    if (pc.recentFires?.enabled) void loadRecentFiresLayer(pc.recentFires);
    if (pc.facilities?.enabled) void loadFacilitiesLayer(pc.facilities);
  }, [
    state.pipelineHealth.online,
    loadChoroplethLayer,
    loadFlowsLayer,
    loadDeterLayer,
    loadRecentFiresLayer,
    loadFacilitiesLayer,
  ]);

  const selectTerritory = useCallback(
    (code: string, hit?: { name: string; uf: string; lon?: number; lat?: number; bioma?: string }) => {
      const local = getTerritoryByCode(code);
      const now = new Date().toISOString();
      if (local) {
        setState((prev) => ({
          ...prev,
          focusMode: false,
          focusPlace: null,
          territorySelection: {
            code: local.code,
            name: local.name,
            uf: local.uf,
            bbox: local.bbox,
            centroid: local.centroid,
            bioma: local.biomes.join(" / "),
          },
          cameraCommand: nextCommand({
            kind: "fitBounds",
            bbox: local.bbox,
          }),
          layers: {
            ...prev.layers,
            municipalitySelection: true,
          },
          recents: {
            ...prev.recents,
            territories: [
              { code: local.code, name: local.name, uf: local.uf, viewedAt: now },
              ...prev.recents.territories.filter((item) => item.code !== local.code),
            ].slice(0, 8),
          },
          isDirty: true,
        }));
        return;
      }

      // Live lookup for any of the 5,570 municipalities via backend GeoJSON + profile
      const initName = hit?.name || code;
      const initUf = hit?.uf || "";
      setState((prev) => ({
        ...prev,
        focusMode: false,
        focusPlace: null,
        territorySelection: {
          code,
          name: initName,
          uf: initUf,
          centroid: hit?.lon != null && hit?.lat != null ? [hit.lon, hit.lat] : undefined,
          bioma: hit?.bioma,
        },
        cameraCommand:
          hit?.lon != null && hit?.lat != null
            ? nextCommand({ kind: "flyTo", center: [hit.lon, hit.lat], zoom: 8.6 })
            : prev.cameraCommand,
        layers: {
          ...prev.layers,
          municipalitySelection: true,
        },
        recents: {
          ...prev.recents,
          territories: [
            { code, name: initName, uf: initUf, viewedAt: now },
            ...prev.recents.territories.filter((item) => item.code !== code),
          ].slice(0, 8),
        },
        isDirty: true,
      }));

      Promise.allSettled([fetchBrazilGeoJson(), fetchMunicipalityProfile(code)]).then(
        ([geoRes, profRes]) => {
          let bbox: [number, number, number, number] | undefined;
          if (geoRes.status === "fulfilled") {
            const feat = geoRes.value.features.find(
              (f) => String(f.properties?.codarea ?? "") === code,
            );
            if (feat?.geometry) {
              bbox = computeFeatureBbox(feat.geometry);
            }
          }
          let name = initName;
          let uf = initUf;
          let centroid: [number, number] | undefined =
            hit?.lon != null && hit?.lat != null ? [hit.lon, hit.lat] : undefined;
          let bioma = hit?.bioma;

          if (profRes.status === "fulfilled") {
            const m = profRes.value.municipality as Record<string, unknown>;
            if (typeof m.municipio === "string") name = m.municipio;
            if (typeof m.uf === "string") uf = m.uf;
            if (typeof m.bioma_predominante === "string") bioma = m.bioma_predominante;
            if (typeof m.lon === "number" && typeof m.lat === "number") {
              centroid = [m.lon, m.lat];
            }
          }

          setState((prev) => ({
            ...prev,
            territorySelection: { code, name, uf, bbox, centroid, bioma },
            cameraCommand: bbox
              ? nextCommand({ kind: "fitBounds", bbox })
              : centroid
                ? nextCommand({ kind: "flyTo", center: centroid, zoom: 8.6 })
                : prev.cameraCommand,
          }));
        },
      );
    },
    [nextCommand],
  );

  const loadLiveTemporalMetric = useCallback(
    async (
      metric: string,
      code?: string,
      uf?: string,
      startYear = 2000,
      endYear = 2025,
    ) => {
      const targetCode = code ?? stateRef.current.territorySelection?.code ?? "";
      const targetUf = uf ?? (targetCode ? "" : stateRef.current.territorySelection?.uf ?? "");
      try {
        const res = await fetchTemporal({
          metric,
          start_year: startYear,
          end_year: endYear,
          code: targetCode || undefined,
          uf: targetUf || undefined,
          classes: metric === "land_cover" ? [39] : undefined,
        });
        const t = res.temporal;
        const series = t.frames
          .filter((f) => /^\d{4}$/.test(f.period))
          .map((f) => ({ year: Number(f.period), value: f.value }));
        const stats = computeSeriesStats(series, startYear);
        const lastY = stats.lastObserved?.year ?? endYear;
        const localT = targetCode ? getTerritoryByCode(targetCode) : undefined;

        setState((prev) => ({
          ...prev,
          activeMeasurement: {
            territoryCode: targetCode || targetUf || "BR",
            territoryName: t.focus?.name || localT?.name || prev.territorySelection?.name || t.scope,
            uf: t.uf || localT?.uf || "",
            metricId: t.metric,
            metricLabel: t.label,
            unit: t.unit,
            source: t.source,
            isDemo: false,
            requestedStartYear: startYear,
            series,
            selectedYear: lastY,
            landUseLatest: localT?.landUseLatest ?? prev.activeMeasurement?.landUseLatest ?? [],
          },
          latestPipelineEvidence: {
            question: t.label,
            answer: t.scope,
            tables: res.dashboard?.tables ?? [],
            dashboard: res.dashboard ?? null,
            isLive: true,
          },
          isDirty: true,
        }));
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Falha ao carregar série temporal.");
      }
    },
    [showToast],
  );

  const showMapResult = useCallback(
    (spec: AskPipelineResponse["map_spec"]) => {
      if (!spec) return;
      const current = stateRef.current;
      const affectsLayers = Boolean(
        spec.metric || spec.show_flows || spec.show_deter || spec.show_facilities ||
        spec.show_recent_fires || spec.mapbiomas_mode,
      );
      if (affectsLayers) restoredPipelineConfigRef.current = null;
      const highlights = (spec.highlight_codes ?? []).map(String).filter((code) => /^\d{7}$/.test(code));
      const code = spec.municipality_code || (highlights.length === 1 ? highlights[0] : "");
      const singleMunFlowFocus = Boolean(spec.show_flows && code && /^\d{7}$/.test(code));
      const uf = spec.uf ?? (code === current.territorySelection?.code ? current.territorySelection?.uf : "") ?? "";
      const bioma = spec.bioma ?? "";
      const stateShape = uf && statesGeoJson.features.find((feature) => feature.properties.sigla === uf);
      const bounds = stateShape ? computeFeatureBbox(stateShape.geometry as GeoJSON.Geometry) : null;
      const rasterYear = spec.mapbiomas_mode
        ? Math.min(2025, Math.max(1985, spec.mapbiomas_year ?? spec.year ?? 2025))
        : undefined;

      setState((prev) => ({
        ...prev,
        activeDrawer: affectsLayers ? null : prev.activeDrawer,
        focusMode: affectsLayers ? false : prev.focusMode,
        focusPlace: affectsLayers ? null : prev.focusPlace,
        activeMobileModuleId: null,
        selectedAlert: affectsLayers ? null : prev.selectedAlert,
        activeMeasurement:
          code && prev.activeMeasurement?.territoryCode === code ? prev.activeMeasurement : null,
        evolution: affectsLayers && prev.evolution ? { ...prev.evolution, visible: false } : prev.evolution,
        highlightCodes: code ? [...new Set([code, ...highlights])] : highlights,
        territorySelection: affectsLayers && !code ? null : prev.territorySelection,
        pipelineLayers: affectsLayers
          ? {
              ...prev.pipelineLayers,
              ...(!spec.metric || singleMunFlowFocus
                ? {
                    choropleth: {
                      ...prev.pipelineLayers.choropleth,
                      enabled: false,
                      data: null,
                      loading: false,
                      error: null,
                    },
                  }
                : {}),
              ...(!spec.show_flows
                ? { flows: { ...prev.pipelineLayers.flows, enabled: false, data: null, origin: "", loading: false, error: null } }
                : {}),
              ...(!spec.show_deter
                ? { deter: { ...prev.pipelineLayers.deter, enabled: false, data: null, loading: false, error: null } }
                : {}),
              ...(!spec.show_recent_fires
                ? { recentFires: { ...prev.pipelineLayers.recentFires, enabled: false, data: null, loading: false, error: null } }
                : {}),
              ...(!spec.show_facilities
                ? { facilities: { ...prev.pipelineLayers.facilities, enabled: false, data: null, loading: false, error: null } }
                : {}),
            }
          : prev.pipelineLayers,
        cameraCommand: affectsLayers && !code
          ? nextCommand({
              kind: "fitBounds",
              bbox: bounds ?? [-74, -34, -34, 6],
              ...(spec.view_3d ? { pitch: VIEW_3D_PITCH, bearing: VIEW_3D_BEARING } : {}),
            })
          : prev.cameraCommand,
        layers: affectsLayers ? {
          ...prev.layers,
          measurementChoropleth: false,
          mapbiomasRaster: Boolean(spec.mapbiomas_mode),
          mapbiomasRasterYear: rasterYear,
          mapbiomasRasterClasses: spec.mapbiomas_classes,
          mapbiomasRasterMode: spec.mapbiomas_classes?.length === 1 && spec.mapbiomas_classes[0] === 39 ? "soy" : "all",
        } : prev.layers,
        isDirty: true,
      }));
      if (code && code !== current.territorySelection?.code) {
        selectTerritory(code, { name: code, uf });
      }
      if (!affectsLayers) return;

      if (spec.metric && !singleMunFlowFocus) {
        const years = current.agroMeta?.metric_years?.[spec.metric];
        void loadChoroplethLayer({
          enabled: true,
          metric: spec.metric,
          year: spec.year ?? (years?.length ? Math.max(...years) : current.agroMeta?.default_year ?? 2025),
          strictYear: spec.year !== undefined,
          uf,
          code,
          bioma,
          skipCamera: Boolean(singleMunFlowFocus || spec.show_flows),
        });
      } else {
        void loadChoroplethLayer({ enabled: false, code: "", strictYear: false });
      }

      if (spec.show_flows) {
        void loadFlowsLayer({
          enabled: true,
          product: spec.flow_product ?? "soja",
          year: spec.year ?? 2022,
          uf,
          origin: code,
          bioma,
          strictYear: spec.year !== undefined,
        });
      } else {
        void loadFlowsLayer({ enabled: false, origin: "", bioma: "", strictYear: false });
      }

      if (spec.show_deter) {
        const years = current.agroMeta?.alert_years;
        const year = spec.deter_year ?? spec.year;
        void loadDeterLayer({
          enabled: true,
          year: year ?? (years?.length ? Math.max(...years) : 2025),
          strictYear: year !== undefined,
          uf,
          code,
          bioma,
          mode: spec.deter_mode === "hex" ? "hex" : "points",
        }).then((data) => {
          if (!data || code) return;
          const bbox = bounds || pointsBbox(data.points);
          if (!bbox) return;
          setState((prev) => !prev.pipelineLayers.deter.enabled || prev.pipelineLayers.deter.data !== data
            ? prev
            : { ...prev, cameraCommand: nextCommand({
              kind: "fitBounds", bbox, ...(spec.view_3d ? { pitch: VIEW_3D_PITCH, bearing: VIEW_3D_BEARING } : {}),
            }) });
        });
      } else {
        void loadDeterLayer({ enabled: false, code: "", uf: "", bioma: "", strictYear: false });
      }

      void loadRecentFiresLayer(spec.show_recent_fires
        ? { enabled: true, hours: spec.fire_hours ?? 6, uf, code }
        : { enabled: false, code: "" });
      void loadFacilitiesLayer(spec.show_facilities
        ? { enabled: true, chain: spec.facilities_chain ?? spec.flow_product ?? "bovinos", uf, code, bioma }
        : { enabled: false, code: "", bioma: "" });
    },
    [loadChoroplethLayer, loadDeterLayer, loadFacilitiesLayer, loadFlowsLayer, loadRecentFiresLayer, nextCommand, selectTerritory],
  );

  const runAnalyticalQuestionRef = useRef<WorkspaceActions["runAnalyticalQuestion"]>(() => {});

  // Abre uma pergunta salva (do painel Histórico ou de uma pergunta repetida) no chat e no mapa.
  const openSavedItemInWorkspace = useCallback(
    (item: HistoryItem, opts?: { targetChatId?: string; closeDrawer?: boolean; addRecent?: boolean; newChat?: boolean }) => {
      const now = new Date().toISOString();
      restoredPipelineConfigRef.current = null;
      const userMsg: ChatMessage = { id: makeId("msg-u"), role: "user", text: item.question, createdAt: now };
      const assistantMsg: ChatMessage = {
        id: makeId("msg-a"),
        role: "assistant",
        text: item.answer,
        createdAt: now,
        isDemo: item.isDemo,
        isLive: item.isLive,
        seconds: item.seconds,
        domain: item.domain,
        summary: item.summary,
        sources: item.sources ?? [],
        tables: item.tables ?? [],
        toolCalls: item.toolCalls ?? [],
        dashboard: item.dashboard ?? null,
        temporal: item.temporal ?? null,
        mapSpec: item.mapSpec ?? undefined,
        savedFromHistoryAt: item.askedAt,
        savedFromHistoryId: item.id,
      };
      const resolved = resolveFocusAndLabel({ temporal: item.temporal, mapSpec: item.mapSpec });
      const focusCode =
        item.territoryCode && /^\d{7}$/.test(item.territoryCode) ? item.territoryCode : resolved.focusCode;
      const selection = item.territorySelection ?? resolved.territorySelection;
      const label = item.territoryLabel || resolved.territoryLabel || "";

      setState((prev) => {
        const z = nextZIndex(prev.windows);
        const toolbarOffset = getToolbarExtraOffset(
          prev.selectionTool.active || prev.selectedTerritories.length > 0,
          selectionToolbarReserveRef.current,
        );
        const target = opts?.targetChatId
          ? prev.windows.find((w) => w.id === opts.targetChatId)
          : opts?.newChat
            ? undefined
            : [...prev.windows].filter((w) => w.type === "chat").sort((a, b) => b.zIndex - a.zIndex)[0];
        const chatId = target ? target.id : makeId("win-chat");
        const titleSuffix = label ? ` · ${label.split(",")[0]}` : "";
        let windows = [...prev.windows];
        if (target) {
          windows = windows.map((w) =>
            w.id === chatId
              ? {
                  ...w,
                  freeRect: !opts?.targetChatId && !w.pinned ? getDefaultWindowRect("chat", 0, toolbarOffset) : w.freeRect,
                  title: w.title.split(" · ")[0] + titleSuffix,
                  minimized: false,
                  zIndex: z,
                  chat: {
                    ...w.chat,
                    territoryCode: focusCode || w.chat?.territoryCode,
                    draft: "",
                    hasUnreadReply: false,
                    messages: [...(w.chat?.messages ?? []), userMsg, assistantMsg],
                  },
                }
              : w,
          );
        } else {
          const count = windows.filter((w) => w.type === "chat").length;
          windows.push({
            id: chatId,
            type: "chat",
            title: `Chat ${count + 1}${titleSuffix}`,
            freeRect: getDefaultWindowRect("chat", opts?.newChat ? 0 : count, toolbarOffset),
            gridOrder: windows.length,
            zIndex: z,
            pinned: false,
            minimized: false,
            chat: { territoryCode: focusCode || undefined, draft: "", messages: [userMsg, assistantMsg] },
          });
        }

        let measurement = buildMeasurementFromTemporal(item.temporal, prev.activeMeasurement?.landUseLatest ?? []);
        if (!measurement && item.summary?.territoryCode) {
          const localT = getTerritoryByCode(item.summary.territoryCode);
          if (localT) {
            const st = computeSeriesStats(localT.soySeries, item.summary.requestedStartYear);
            measurement = {
              territoryCode: localT.code,
              territoryName: localT.name,
              uf: localT.uf,
              metricId: "mapbiomas_soja_ha",
              metricLabel: "Área de soja (MapBiomas)",
              unit: "ha",
              source: item.summary.source,
              isDemo: item.summary.isDemo,
              requestedStartYear: item.summary.requestedStartYear,
              series: localT.soySeries,
              selectedYear: st.lastObserved?.year ?? 2025,
              landUseLatest: localT.landUseLatest,
            };
          }
        }

        let cameraCommand = prev.cameraCommand;
        if (!focusCode && !item.mapSpec) {
          const bbox = selection?.bbox ?? item.temporal?.focus?.bbox;
          if (bbox) cameraCommand = nextCommand({ kind: "fitBounds", bbox });
          else if (item.camera) cameraCommand = nextCommand({ kind: "flyTo", ...item.camera });
        }

        return {
          ...prev,
          focusMode: false,
          focusPlace: null,
          activeDrawer: opts?.closeDrawer ? null : prev.activeDrawer,
          activeMeasurement: measurement ?? prev.activeMeasurement,
          layers: measurement ? { ...prev.layers, measurementChoropleth: true } : prev.layers,
          latestPipelineEvidence:
            (item.tables && item.tables.length > 0) || item.dashboard
              ? {
                  question: item.question,
                  answer: item.answer,
                  tables: item.tables ?? [],
                  dashboard: item.dashboard ?? null,
                  isLive: Boolean(item.isLive),
                }
              : prev.latestPipelineEvidence,
          cameraCommand,
          // Chat novo: os anteriores saem da tela e ficam no histórico.
          windows: opts?.newChat ? showOnlyChat(windows, chatId) : windows,
          activeMobileModuleId: chatId,
          isDirty: true,
          recents: opts?.addRecent
            ? {
                ...prev.recents,
                queries: [
                  {
                    id: makeId("rq"),
                    question: item.question,
                    territoryCode: focusCode,
                    territoryLabel: label,
                    askedAt: now,
                    isDemo: Boolean(item.isDemo),
                  },
                  ...prev.recents.queries.filter((q) => q.question !== item.question),
                ].slice(0, 8),
              }
            : prev.recents,
        };
      });

      if (item.mapSpec) {
        showMapResult(item.mapSpec);
      } else if (focusCode && focusCode !== stateRef.current.territorySelection?.code) {
        selectTerritory(focusCode, {
          name: selection?.name || item.temporal?.focus?.name || label.split(",")[0] || focusCode,
          uf: selection?.uf || item.temporal?.uf || "",
          lon: selection?.centroid?.[0],
          lat: selection?.centroid?.[1],
          bioma: selection?.bioma,
        });
      }
    },
    [nextCommand, selectTerritory, showMapResult],
  );

  const openHistoryItem = useCallback(
    (item: HistoryItem) => openSavedItemInWorkspace(item, { closeDrawer: true }),
    [openSavedItemInWorkspace],
  );

  const clearAllHistory = useCallback(async () => {
    await clearHistoryStore();
    historyItemsRef.current = [];
    setState((prev) => ({ ...prev, historyItems: [] }));
    showToast("Histórico apagado");
  }, [showToast]);

  const exportHistoryJson = useCallback(() => {
    const payload = buildHistoryExport(historyItemsRef.current);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ambiance-historico-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Histórico baixado");
  }, [showToast]);

  const importHistoryJson = useCallback(
    async (rawText: string): Promise<{ ok: boolean; error?: string; added?: number; skipped?: number }> => {
      const parsed = parseHistoryExport(rawText);
      if (!parsed.ok) {
        showToast(parsed.error);
        return { ok: false, error: parsed.error };
      }
      const res = await mergeHistoryItems(parsed.items);
      historyItemsRef.current = res.items;
      setState((prev) => ({ ...prev, historyItems: res.items }));
      showToast(
        res.added > 0
          ? res.added === 1
            ? "1 pergunta carregada"
            : `${res.added} perguntas carregadas`
          : "Histórico já está atualizado",
      );
      return { ok: true, added: res.added, skipped: res.skipped };
    },
    [showToast],
  );

  const stopAnalyticalQuestion = useCallback((chatWindowId: string) => {
    const entry = activeAbortControllersRef.current.get(chatWindowId);
    if (entry) {
      entry.controller.abort();
      activeAbortControllersRef.current.delete(chatWindowId);
    }
    setState((prev) => ({
      ...prev,
      windows: prev.windows.map((w) =>
        w.id === chatWindowId && w.chat
          ? {
              ...w,
              chat: {
                ...w.chat,
                messages: w.chat.messages.map((m) =>
                  m.pending && (!entry || m.id === entry.msgId)
                    ? { ...m, pending: false, text: "Geração interrompida pelo usuário." }
                    : m,
                ),
              },
            }
          : w,
      ),
    }));
  }, []);

  const runAnalyticalQuestion = useCallback(
    (
      question: string,
      targetChatId?: string,
      requestedPlugins?: string[],
      options?: {
        thinking?: boolean;
        attachments?: Array<{ id: string; name: string; size: number; textContext?: string }>;
        skipHistory?: boolean;
        newChat?: boolean;
      },
    ) => {
      const trimmed = question.trim();
      if (!trimmed) return;
      restoredPipelineConfigRef.current = null;

      // Pergunta repetida nos últimos dias: abre a resposta salva no navegador, sem gastar IA.
      // Vale só para pergunta nova (não para continuação de conversa, anexos, plugins ou raciocínio).
      const shortcutTarget = targetChatId
        ? stateRef.current.windows.find((w) => w.id === targetChatId)
        : undefined;
      const isFollowUp = Boolean(
        shortcutTarget?.chat?.messages.some((m) => m.role === "assistant" && !m.pending),
      );
      const canUseShortcut =
        !options?.skipHistory &&
        !isFollowUp &&
        !options?.thinking &&
        !(options?.attachments?.length) &&
        !(requestedPlugins?.length) &&
        !/(^|\s)@\w/.test(trimmed) &&
        stateRef.current.pipelineHealth.online;
      if (canUseShortcut) {
        if (!historyLoadedRef.current) {
          void historyReadyRef.current.then(() =>
            runAnalyticalQuestionRef.current(question, targetChatId, requestedPlugins, options),
          );
          return;
        }
        const matched = findRecentHistoryMatch(historyItemsRef.current, trimmed, HISTORY_SHORTCUT_DAYS);
        if (matched) {
          openSavedItemInWorkspace(
            { ...matched, question: trimmed },
            { targetChatId, addRecent: true, newChat: options?.newChat },
          );
          return;
        }
      }

      const thinkingEnabled = Boolean(options?.thinking);
      const attachmentList = options?.attachments ?? [];
      const attachmentMeta = attachmentList.map(({ id, name, size }) => ({ id, name, size }));
      const attachmentContext = attachmentList
        .filter((a) => a.textContext && a.textContext.trim().length > 0)
        .map((a) => `[Contexto de arquivo anexado: ${a.name}]\n${a.textContext!.trim().slice(0, 4000)}`)
        .join("\n\n");
      const { plugins: activePlugins, cleanText } = parsePluginMentions(trimmed, requestedPlugins);
      const pipelineQuestionText = attachmentContext
        ? `${cleanText}\n\n${attachmentContext}`
        : cleanText;
      const questionId = ++questionSequence.current;

      const parsed = resolveAnalyticalQuestion(cleanText);
      const { territory, series, source, isDemo, requestedStartYear } = parsed;
      const isSoyEvolutionQuery =
        /soja|mapbiomas/i.test(cleanText) &&
        normalizeText(cleanText).includes(normalizeText(territory.name));
      const { text: localText, summary: localSummary } = buildInvestigationResponse(
        territory,
        series,
        source,
        isDemo,
        requestedStartYear,
      );
      const stats = computeSeriesStats(series, requestedStartYear);
      const lastYear = stats.lastObserved?.year ?? 2025;
      const now = new Date().toISOString();

      const health = stateRef.current.pipelineHealth;
      const shouldUseLivePipeline = health.online && !isDemo;

      const existingTarget = targetChatId
        ? stateRef.current.windows.find((w) => w.id === targetChatId)
        : options?.newChat
          ? undefined
          : [...stateRef.current.windows]
              .filter((w) => w.type === "chat")
              .sort((a, b) => b.zIndex - a.zIndex)[0];
      const resolvedChatId = existingTarget ? existingTarget.id : makeId("win-chat");

      const prevAbort = activeAbortControllersRef.current.get(resolvedChatId);
      if (prevAbort) {
        prevAbort.controller.abort();
        activeAbortControllersRef.current.delete(resolvedChatId);
      }

      const demoThinkingSteps: ThinkingStep[] = thinkingEnabled && !shouldUseLivePipeline
        ? [
            {
              id: "demo-scope",
              icon: "search",
              title: "Recorte territorial identificado",
              items: [
                { text: `Município: ${territory.name}/${territory.uf} (IBGE ${territory.code})` },
                { text: `Período solicitado: a partir de ${requestedStartYear}` },
              ],
            },
            {
              id: "demo-series",
              icon: "database",
              title: "Leitura da série histórica local (MapBiomas)",
              items: [
                {
                  text: `Área inicial (${localSummary.firstObservedYear}): ${localSummary.firstObservedValue} ha · Final (${localSummary.lastObservedYear}): ${localSummary.lastObservedValue} ha`,
                },
                { text: `Fonte: ${source}` },
              ],
            },
            {
              id: "demo-synth",
              icon: "target",
              title: "Síntese e atualização do painel",
              items: [{ text: "Resumo calculado com segurança e pronto para abrir no Dashboard." }],
            },
          ]
        : [];

      const userMsg: ChatMessage = {
        id: makeId("msg-u"),
        role: "user",
        text: cleanText,
        createdAt: now,
      };
      const assistantMsgId = makeId("msg-a");
      const initialAssistantMsg: ChatMessage = shouldUseLivePipeline
        ? {
            id: assistantMsgId,
            role: "assistant",
            text: thinkingEnabled
              ? "Raciocinando passo a passo com as bases agroambientais…"
              : "Consultando bases agroambientais e legislação no pipeline do Ambiance…",
            createdAt: now,
            pending: true,
            isLive: true,
            thinkingUsed: thinkingEnabled,
            summary: isSoyEvolutionQuery ? localSummary : undefined,
          }
        : {
            id: assistantMsgId,
            role: "assistant",
            text: localText,
            createdAt: now,
            isDemo: true,
            thinkingUsed: thinkingEnabled,
            thinkingSteps: demoThinkingSteps,
            summary: localSummary,
          };

      const attachedTerritories = existingTarget?.chat?.attachedTerritories?.length
        ? existingTarget.chat.attachedTerritories
        : stateRef.current.selectedTerritories;
      const attachedLabels = attachedTerritories.map((item) =>
        item.kind === "state" ? `${item.name} (${item.code})` : `${item.name}/${item.uf}`,
      );
      const userMsgWithContext: ChatMessage = {
        ...userMsg,
        ...(attachedLabels.length ? { attachedTerritoryLabels: attachedLabels } : {}),
        ...(activePlugins.length ? { activePlugins } : {}),
        ...(attachmentMeta.length ? { attachments: attachmentMeta } : {}),
      };
      const historySnapshot: Array<{ question: string; answer: string }> = [];
      if (existingTarget?.chat?.messages) {
        const msgs = existingTarget.chat.messages;
        for (let i = 0; i < msgs.length - 1; i++) {
          if (msgs[i].role === "user" && msgs[i + 1].role === "assistant" && !msgs[i + 1].pending) {
            historySnapshot.push({ question: msgs[i].text, answer: msgs[i + 1].text });
          }
        }
      }

      setState((prev) => {
        const z = nextZIndex(prev.windows);
        let updatedWindows = [...prev.windows];
        const toolbarOffset = getToolbarExtraOffset(
          prev.selectionTool.active || prev.selectedTerritories.length > 0,
          selectionToolbarReserveRef.current,
        );

        if (existingTarget && updatedWindows.some((w) => w.id === resolvedChatId)) {
          updatedWindows = updatedWindows.map((w) =>
            w.id === resolvedChatId
              ? {
                  ...w,
                  // Pergunta pela busca: o chat reaproveitado volta para o canto direito (se não estiver
                  // fixado), para não ficar no meio cobrindo o município.
                  freeRect: !targetChatId && !w.pinned ? getDefaultWindowRect("chat", 0, toolbarOffset) : w.freeRect,
                  title:
                    w.title.split(" · ")[0] +
                    (isSoyEvolutionQuery || !shouldUseLivePipeline ? ` · ${territory.name}` : ""),
                  minimized: false,
                  zIndex: z,
                  chat: {
                    territoryCode: isSoyEvolutionQuery || !shouldUseLivePipeline ? territory.code : w.chat?.territoryCode,
                    draft: "",
                    attachedTerritories: w.chat?.attachedTerritories,
                    hasUnreadReply: false,
                    messages: [...(w.chat?.messages ?? []), userMsgWithContext, initialAssistantMsg],
                  },
                }
              : w,
          );
        } else {
          const existingChats = updatedWindows.filter((w) => w.type === "chat");
          const chatWin: WorkspaceWindow = {
            id: resolvedChatId,
            type: "chat",
            title: `Chat ${existingChats.length + 1}${isSoyEvolutionQuery || !shouldUseLivePipeline ? ` · ${territory.name}` : ""}`,
            // Chat novo no lugar do primeiro (canto direito): os anteriores saem da tela.
            freeRect: getDefaultWindowRect("chat", options?.newChat ? 0 : existingChats.length, toolbarOffset),
            gridOrder: updatedWindows.length,
            zIndex: z,
            pinned: false,
            minimized: false,
            chat: {
              territoryCode: isSoyEvolutionQuery || !shouldUseLivePipeline ? territory.code : undefined,
              draft: "",
              attachedTerritories: attachedTerritories.length ? [...attachedTerritories] : undefined,
              messages: [userMsgWithContext, initialAssistantMsg],
            },
          };
          updatedWindows.push(chatWin);
        }

        const shouldSetMeasurement = isSoyEvolutionQuery || !shouldUseLivePipeline;
        const newMeasurement: ActiveMeasurement | null = shouldSetMeasurement
          ? {
              territoryCode: territory.code,
              territoryName: territory.name,
              uf: territory.uf,
              metricId: "mapbiomas_soja_ha",
              metricLabel: "Área de soja (MapBiomas)",
              unit: "ha",
              source,
              isDemo,
              requestedStartYear,
              series,
              selectedYear: lastYear,
              landUseLatest: territory.landUseLatest,
            }
          : prev.activeMeasurement;

        return {
          ...prev,
          focusMode: false,
          focusPlace: null,
          territorySelection: shouldSetMeasurement
            ? {
                code: territory.code,
                name: territory.name,
                uf: territory.uf,
                bbox: territory.bbox,
                centroid: territory.centroid,
                bioma: territory.biomes.join(" / "),
              }
            : prev.territorySelection,
          activeMeasurement: newMeasurement,
          cameraCommand: shouldSetMeasurement
            ? nextCommand({ kind: "fitBounds", bbox: territory.bbox })
            : prev.cameraCommand,
          layers: shouldSetMeasurement
            ? {
                ...prev.layers,
                municipalitySelection: true,
                measurementChoropleth: true,
              }
            : prev.layers,
          pipelineLayers: !shouldUseLivePipeline
            ? {
                ...prev.pipelineLayers,
                choropleth: { ...prev.pipelineLayers.choropleth, enabled: false, data: null, loading: false, error: null },
                flows: { ...prev.pipelineLayers.flows, enabled: false, data: null, origin: "", loading: false, error: null },
                deter: { ...prev.pipelineLayers.deter, enabled: false, data: null, loading: false, error: null },
                facilities: { ...prev.pipelineLayers.facilities, enabled: false, data: null, loading: false, error: null },
              }
            : prev.pipelineLayers,
          windows: showOnlyChat(updatedWindows, resolvedChatId),
          activeMobileModuleId: resolvedChatId,
          isDirty: true,
          recents: {
            territories: shouldSetMeasurement
              ? [
                  { code: territory.code, name: territory.name, uf: territory.uf, viewedAt: now },
                  ...prev.recents.territories.filter((item) => item.code !== territory.code),
                ].slice(0, 8)
              : prev.recents.territories,
            queries: [
              {
                id: makeId("rq"),
                question: trimmed,
                territoryCode: shouldSetMeasurement ? territory.code : "",
                territoryLabel: shouldSetMeasurement
                  ? `${territory.name}, ${territory.uf}`
                  : "",
                askedAt: now,
                isDemo: !shouldUseLivePipeline,
              },
              ...prev.recents.queries.filter((q) => q.question !== trimmed),
            ].slice(0, 8),
          },
        };
      });

      if (!shouldUseLivePipeline) {
        persistHistoryEntry({
          id: assistantMsgId,
          question: cleanText,
          normalizedQuestion: normalizeQuestion(cleanText),
          askedAt: now,
          territoryCode: territory.code,
          territoryLabel: `${territory.name}, ${territory.uf}`,
          territorySelection: {
            code: territory.code,
            name: territory.name,
            uf: territory.uf,
            bbox: territory.bbox,
            centroid: territory.centroid,
            bioma: territory.biomes.join(" / "),
          },
          camera: readLiveCamera() ?? stateRef.current.camera,
          answer: localText,
          seconds: 0,
          isDemo: true,
          isLive: false,
          isFollowUp: historySnapshot.length > 0,
          summary: localSummary,
        });
        return;
      }

      // Live backend execution: in parallel fetch PostgreSQL temporal (for soy evolution queries) + /api/ask
      const temporalPromise =
        isSoyEvolutionQuery && health.agroPostgres
          ? fetchTemporal({
              metric: "land_cover",
              start_year: requestedStartYear,
              end_year: 2025,
              code: territory.code,
              classes: [39],
            }).catch(() => null)
          : Promise.resolve(null);

      const { territorySelection: selected, pipelineLayers: currentLayers, camera } = stateRef.current;
      const viewContext: Record<string, unknown> = { view_3d: camera.pitch > 5 };
      if (selected) viewContext.selected_municipality = { code: selected.code, municipio: selected.name, uf: selected.uf };
      if (attachedTerritories.length > 0) {
        viewContext.selected_territories = attachedTerritories.map((item) => ({
          kind: item.kind,
          code: item.code,
          name: item.name,
          uf: item.uf,
        }));
        if (attachedTerritories.length === 1) {
          const only = attachedTerritories[0];
          if (only.kind === "municipality" && !viewContext.selected_municipality) {
            viewContext.selected_municipality = { code: only.code, municipio: only.name, uf: only.uf };
          } else if (only.kind === "state") {
            viewContext.uf = only.code;
          }
        }
      }
      if (currentLayers.choropleth.enabled) {
        Object.assign(viewContext, {
          metric: currentLayers.choropleth.metric, year: currentLayers.choropleth.year,
          uf: currentLayers.choropleth.uf, bioma: currentLayers.choropleth.bioma,
        });
      }
      if (currentLayers.deter.enabled) {
        Object.assign(viewContext, {
          show_deter: true, deter_year: currentLayers.deter.year, deter_mode: currentLayers.deter.mode,
          uf: currentLayers.deter.uf, bioma: currentLayers.deter.bioma,
        });
      }
      if (currentLayers.flows.enabled) {
        Object.assign(viewContext, { show_flows: true, flow_product: currentLayers.flows.product, uf: currentLayers.flows.uf });
      }
      if (currentLayers.facilities.enabled) {
        Object.assign(viewContext, { show_facilities: true, facilities_chain: currentLayers.facilities.chain, uf: currentLayers.facilities.uf });
      }
      if (currentLayers.recentFires.enabled) {
        Object.assign(viewContext, { show_recent_fires: true, fire_hours: currentLayers.recentFires.hours, uf: currentLayers.recentFires.uf });
      }
      if (activePlugins.length > 0) {
        viewContext.requested_plugins = activePlugins;
      }

      // Sem plugin escolhido, o modo é decidido pelo roteador do backend dentro do askPipeline.
      const askMode: "laws" | "agro" | undefined =
        activePlugins.length === 1 && activePlugins[0] === "leis"
          ? "laws"
          : activePlugins.length > 0
            ? "agro"
            : undefined;

      const controller = new AbortController();
      activeAbortControllersRef.current.set(resolvedChatId, { controller, msgId: assistantMsgId });
      const startedAtMs = Date.now();

      Promise.all([
        temporalPromise,
        askPipeline(
          {
            question: pipelineQuestionText,
            mode: askMode,
            routeText: cleanText,
            thinking: thinkingEnabled,
            history: historySnapshot.slice(-4),
            view_context: Object.keys(viewContext).length > 0 ? viewContext : undefined,
          },
          controller.signal,
        ).catch((err: unknown) => ({
          __error: err instanceof Error ? err.message : "Erro ao consultar pipeline.",
        })),
      ]).then(([pgTemporal, askRes]) => {
        const activeEntry = activeAbortControllersRef.current.get(resolvedChatId);
        if (activeEntry?.msgId === assistantMsgId) {
          activeAbortControllersRef.current.delete(resolvedChatId);
        }
        if (controller.signal.aborted) return;

        let liveSeries = series;
        let liveSource = source;
        let liveSummary = isSoyEvolutionQuery ? localSummary : undefined;

        if (pgTemporal?.temporal?.frames?.length) {
          const framesSeries = pgTemporal.temporal.frames
            .filter((f) => /^\d{4}$/.test(f.period))
            .map((f) => ({ year: Number(f.period), value: f.value }));
          if (framesSeries.length > 0) {
            liveSeries = framesSeries;
            liveSource = pgTemporal.temporal.source || "MapBiomas Coleção 11 (PostgreSQL)";
            const built = buildInvestigationResponse(
              territory,
              liveSeries,
              liveSource,
              false,
              requestedStartYear,
            );
            liveSummary = built.summary;
          }
        }

        if ("__error" in askRes) {
          // Graceful fallback to local/PostgreSQL answer if LLM endpoint is unavailable (e.g. missing key)
          const wasMinimized = Boolean(
            stateRef.current.windows.find((w) => w.id === resolvedChatId)?.minimized,
          );
          const completedAt = Date.now();
          const fallbackBuilt = buildInvestigationResponse(
            territory,
            liveSeries,
            liveSource,
            !pgTemporal,
            requestedStartYear,
          );
          setState((prev) => ({
            ...prev,
            windows: prev.windows.map((w) =>
              w.id === resolvedChatId && w.chat
                ? {
                    ...w,
                    chat: {
                      ...w.chat,
                      lastCompletedAt: completedAt,
                      hasUnreadReply: w.minimized ? true : w.chat.hasUnreadReply,
                      messages: w.chat.messages.map((m) =>
                        m.id === assistantMsgId
                          ? {
                              ...m,
                              pending: false,
                              isLive: Boolean(pgTemporal),
                              isDemo: isSoyEvolutionQuery && !pgTemporal,
                              text: isSoyEvolutionQuery
                                ? fallbackBuilt.text
                                : `Não foi possível concluir a consulta ao assistente. ${askRes.__error}`,
                              summary: isSoyEvolutionQuery ? fallbackBuilt.summary : undefined,
                            }
                          : m,
                      ),
                    },
                  }
                : w,
            ),
          }));
          if (wasMinimized) {
            showToast(
              isSoyEvolutionQuery
                ? "Bob terminou a resposta."
                : "Bob encontrou um erro na consulta.",
            );
          }
          return;
        }

        // Update chat message with full live pipeline answer, sources, tables, dashboard
        const res = askRes as AskPipelineResponse;
        const returnedTemporal = res.temporal ?? pgTemporal?.temporal ?? null;
        const returnedDashboard = res.dashboard ?? pgTemporal?.dashboard ?? null;
        const wasMinimizedOnSuccess = Boolean(
          stateRef.current.windows.find((w) => w.id === resolvedChatId)?.minimized,
        );
        const completedAtSuccess = Date.now();

        setState((prev) => {
          let nextMeasurement = prev.activeMeasurement;
          if (pgTemporal?.temporal && isSoyEvolutionQuery) {
            const st = computeSeriesStats(liveSeries, requestedStartYear);
            nextMeasurement = {
              territoryCode: territory.code,
              territoryName: territory.name,
              uf: territory.uf,
              metricId: "mapbiomas_soja_ha",
              metricLabel: "Área de soja (MapBiomas)",
              unit: "ha",
              source: liveSource,
              isDemo: false,
              requestedStartYear,
              series: liveSeries,
              selectedYear: st.lastObserved?.year ?? 2025,
              landUseLatest: territory.landUseLatest,
            };
          } else if (res.temporal && res.temporal.frames?.length) {
            const tSeries = res.temporal.frames
              .filter((f) => /^\d{4}$/.test(f.period))
              .map((f) => ({ year: Number(f.period), value: f.value }));
            if (tSeries.length > 0) {
              const st = computeSeriesStats(tSeries, Number(res.temporal.frames[0]?.period) || 2000);
              nextMeasurement = {
                territoryCode: res.temporal.code || res.temporal.uf || "BR",
                territoryName: res.temporal.focus?.name || res.temporal.scope,
                uf: res.temporal.uf || "",
                metricId: res.temporal.metric,
                metricLabel: res.temporal.label,
                unit: res.temporal.unit,
                source: res.temporal.source,
                isDemo: false,
                requestedStartYear: st.requestedStartYear,
                series: tSeries,
                selectedYear: st.lastObserved?.year ?? 2025,
                landUseLatest: prev.activeMeasurement?.landUseLatest ?? [],
              };
            }
          }

          return {
            ...prev,
            activeMeasurement: nextMeasurement,
            layers: nextMeasurement !== prev.activeMeasurement
              ? { ...prev.layers, measurementChoropleth: true }
              : prev.layers,
            latestPipelineEvidence: {
              question: trimmed,
              answer: res.answer,
              tables: res.tables ?? [],
              dashboard: returnedDashboard,
              isLive: true,
            },
            windows: prev.windows.map((w) =>
              w.id === resolvedChatId && w.chat
                ? {
                    ...w,
                    chat: {
                      ...w.chat,
                      lastCompletedAt: completedAtSuccess,
                      hasUnreadReply: w.minimized ? true : w.chat.hasUnreadReply,
                      messages: w.chat.messages.map((m) =>
                        m.id === assistantMsgId
                          ? {
                              ...m,
                              pending: false,
                              isLive: true,
                              isDemo: false,
                              text: res.answer,
                              seconds: res.seconds,
                              domain: res.domain,
                              sources: res.sources ?? [],
                              tables: res.tables ?? [],
                              toolCalls: res.tool_calls ?? [],
                              dashboard: returnedDashboard,
                              temporal: returnedTemporal,
                              report: res.report ?? null,
                              mapSpec: res.map_spec,
                              llmTraceId: res.llm_trace_id,
                              summary: liveSummary,
                              thinkingUsed: res.thinking ?? thinkingEnabled,
                              thinkingSteps: res.thinking_steps ?? [],
                            }
                          : m,
                      ),
                    },
                  }
                : w,
            ),
            ...(res.report
              ? {
                  activeReport: res.report,
                  selectionStudioInitialTab: "report" as const,
                  selectionStudioOpen: true,
                }
              : {}),
          };
        });

        if (wasMinimizedOnSuccess) {
          showToast("Bob terminou a resposta.");
        }

        // Só respostas completas da IA entram no histórico (respostas de erro/reserva não).
        if (!res.used_fallback_answer) {
          const resolvedInfo = resolveFocusAndLabel({ temporal: returnedTemporal, mapSpec: res.map_spec });
          const soyFallback = isSoyEvolutionQuery && !resolvedInfo.focusCode;
          persistHistoryEntry({
            id: assistantMsgId,
            question: cleanText,
            normalizedQuestion: normalizeQuestion(cleanText),
            askedAt: new Date().toISOString(),
            territoryCode: resolvedInfo.focusCode || (soyFallback ? territory.code : undefined),
            territoryLabel:
              resolvedInfo.territoryLabel || (soyFallback ? `${territory.name}, ${territory.uf}` : undefined),
            territorySelection:
              resolvedInfo.territorySelection ??
              (soyFallback
                ? {
                    code: territory.code,
                    name: territory.name,
                    uf: territory.uf,
                    bbox: territory.bbox,
                    centroid: territory.centroid,
                    bioma: territory.biomes.join(" / "),
                  }
                : null),
            camera: readLiveCamera() ?? stateRef.current.camera,
            answer: res.answer,
            seconds:
              typeof res.seconds === "number"
                ? res.seconds
                : Number(((Date.now() - startedAtMs) / 1000).toFixed(1)),
            domain: res.domain,
            isLive: true,
            isDemo: false,
            isFollowUp: historySnapshot.length > 0,
            tables: res.tables ?? [],
            sources: res.sources ?? [],
            toolCalls: res.tool_calls ?? [],
            mapSpec: res.map_spec ?? null,
            temporal: returnedTemporal,
            dashboard: returnedDashboard,
            summary: liveSummary,
          });
        }

        if (questionId !== questionSequence.current) return;
        if (res.map_spec) showMapResult(res.map_spec);

        // O mapa vai ao município da resposta só quando ela é sobre UM município (série temporal ou
        // um único destaque). Em rankings com vários municípios, nenhum é escolhido: o mapa enquadra
        // todos (antes o 1º da lista virava a seleção e subia sozinho no 3D).
        const isMunicipalityCode = (c: unknown) => c != null && /^\d{7}$/.test(String(c));
        const answerCodes = (res.map_spec?.highlight_codes ?? [])
          .filter(isMunicipalityCode)
          .map(String);
        const focusCode = isMunicipalityCode(res.temporal?.code)
          ? String(res.temporal?.code)
          : answerCodes.length === 1
            ? answerCodes[0]
            : undefined;
        if (focusCode) {
          const label = [res.temporal?.focus?.name || res.temporal?.scope, res.temporal?.uf]
            .filter(Boolean)
            .join(", ");
          if (label) {
            setState((prev) => ({
              ...prev,
              recents: {
                ...prev.recents,
                queries: prev.recents.queries.map((q) =>
                  q.question === trimmed && !q.territoryCode
                    ? { ...q, territoryCode: focusCode, territoryLabel: label }
                    : q,
                ),
              },
            }));
          }
        }
        if (!res.map_spec && focusCode && focusCode !== stateRef.current.territorySelection?.code) {
          selectTerritory(focusCode, {
            name: res.temporal?.focus?.name || focusCode,
            uf: res.temporal?.uf || "",
          });
        } else if (!focusCode && answerCodes.length > 1) {
          // Vários municípios: tira a seleção anterior e enquadra todos os destacados.
          setState((prev) => ({ ...prev, territorySelection: null }));
          const wanted = new Set(answerCodes);
          fetchBrazilGeoJson()
            .then((geo) => {
              let bbox: [number, number, number, number] | undefined;
              for (const f of geo.features) {
                if (!f.geometry || !wanted.has(String(f.properties?.codarea ?? ""))) continue;
                const b = computeFeatureBbox(f.geometry);
                if (!b) continue;
                bbox = bbox
                  ? [Math.min(bbox[0], b[0]), Math.min(bbox[1], b[1]), Math.max(bbox[2], b[2]), Math.max(bbox[3], b[3])]
                  : b;
              }
              if (bbox) {
                const fit = bbox;
                setState((prev) => ({ ...prev, cameraCommand: nextCommand({ kind: "fitBounds", bbox: fit }) }));
              }
            })
            .catch(() => {
              // Sem o GeoJSON do Brasil, o mapa fica onde está; os destaques continuam desenhados.
            });
        }
      });
    },
    [nextCommand, openSavedItemInWorkspace, persistHistoryEntry, selectTerritory, showMapResult, showToast],
  );
  runAnalyticalQuestionRef.current = runAnalyticalQuestion;

  // "Atualizar" numa resposta salva: tira a resposta antiga do chat e pergunta de novo à IA.
  const refreshChatMessage = useCallback(
    (chatId: string, messageId: string, question: string) => {
      const trimmed = question.trim();
      if (!trimmed) return;
      restoredPipelineConfigRef.current = null;
      const win = stateRef.current.windows.find((w) => w.id === chatId);
      const msgs = win?.chat?.messages ?? [];
      const idx = msgs.findIndex((m) => m.id === messageId);
      if (idx < 0 || msgs[idx].pending) return;
      const dropIds = new Set([messageId]);
      if (idx > 0 && msgs[idx - 1].role === "user") dropIds.add(msgs[idx - 1].id);
      setState((prev) => ({
        ...prev,
        windows: prev.windows.map((w) =>
          w.id === chatId && w.chat
            ? { ...w, chat: { ...w.chat, messages: w.chat.messages.filter((m) => !dropIds.has(m.id)) } }
            : w,
        ),
      }));
      runAnalyticalQuestionRef.current(trimmed, chatId, undefined, { skipHistory: true });
    },
    [],
  );

  const selectMeasurementYear = useCallback((year: number) => {
    setState((prev) => {
      if (!prev.activeMeasurement) return prev;
      return {
        ...prev,
        activeMeasurement: {
          ...prev.activeMeasurement,
          selectedYear: year,
        },
        layers: prev.layers.mapbiomasRaster
          ? { ...prev.layers, mapbiomasRasterYear: year }
          : prev.layers,
        isDirty: true,
      };
    });
  }, []);

  const setLayerSetting = useCallback(
    <K extends keyof LayerSettings>(key: K, value: LayerSettings[K]) => {
      setState((prev) => ({
        ...prev,
        layers: {
          ...prev.layers,
          [key]: value,
        },
        isDirty: true,
      }));
    },
    [],
  );

  const toggleMapbiomasRaster = useCallback((mode?: RasterMode) => {
    setState((prev) => {
      const nextEnabled = mode ? true : !prev.layers.mapbiomasRaster;
      const nextMode = mode ?? prev.layers.mapbiomasRasterMode;
      const nextYear = prev.layers.mapbiomasRasterYear ?? prev.activeMeasurement?.selectedYear ?? 2025;
      return {
        ...prev,
        layers: {
          ...prev.layers,
          mapbiomasRaster: nextEnabled,
          mapbiomasRasterMode: nextMode,
          mapbiomasRasterYear: nextYear,
          mapbiomasRasterClasses: mode ? (mode === "soy" ? [39] : []) : prev.layers.mapbiomasRasterClasses,
        },
        isDirty: true,
      };
    });
  }, []);

  const setMapbiomasConfig = useCallback(
    (patch: { enabled?: boolean; year?: number; mode?: RasterMode; classes?: number[] }) => {
      setState((prev) => {
        const nextMode = patch.mode ?? prev.layers.mapbiomasRasterMode;
        const rawYear = patch.year ?? prev.layers.mapbiomasRasterYear ?? prev.activeMeasurement?.selectedYear ?? 2025;
        const clampedYear = Math.min(2025, Math.max(1985, rawYear));
        return {
          ...prev,
          layers: {
            ...prev.layers,
            mapbiomasRaster: patch.enabled ?? prev.layers.mapbiomasRaster,
            mapbiomasRasterYear: clampedYear,
            mapbiomasRasterMode: nextMode,
            mapbiomasRasterClasses:
              patch.classes !== undefined
                ? patch.classes
                : patch.mode === "soy"
                  ? [39]
                  : patch.mode === "all"
                    ? []
                    : prev.layers.mapbiomasRasterClasses,
          },
          isDirty: true,
        };
      });
    },
    [],
  );

  const setRasterStatus = useCallback((rasterStatus: { loading: boolean; error: string | null }) => {
    setState((prev) => ({ ...prev, rasterStatus }));
  }, []);

  const setMunicipalityGeoLoading = useCallback((municipalityGeoLoading: boolean) => {
    setState((prev) => ({ ...prev, municipalityGeoLoading }));
  }, []);

  const createNewChat = useCallback((maximize = false) => {
    const newId = makeId("win-chat");
    setState((prev) => {
      const chatCount = prev.windows.filter((w) => w.type === "chat").length;
      const toolbarOffset = getToolbarExtraOffset(
        prev.selectionTool.active || prev.selectedTerritories.length > 0,
        selectionToolbarReserveRef.current,
      );
      if (toolbarOffset > 0) {
        const base = getDefaultWindowRect("chat", chatCount, 0);
        preToolbarWindowsRef.current[newId] = { y: base.y, height: base.height };
      }
      const win: WorkspaceWindow = {
        id: newId,
        type: "chat",
        title: `Chat ${chatCount + 1}`,
        freeRect: getDefaultWindowRect("chat", 0, toolbarOffset),
        gridOrder: prev.windows.length,
        zIndex: nextZIndex(prev.windows),
        pinned: false,
        minimized: false,
        maximized: maximize,
        chat: {
          territoryCode: prev.territorySelection?.code,
          draft: "",
          messages: [],
        },
      };
      return {
        ...prev,
        windows: [...clearMaximizedWindows(showOnlyChat(prev.windows, newId)), win],
        activeMobileModuleId: newId,
        isDirty: true,
      };
    });
    return newId;
  }, []);
  const openChat = useCallback(() => createNewChat(), [createNewChat]);

  const openNote = useCallback((initialFinding?: NoteFinding) => {
    const newId = makeId("win-note");
    setState((prev) => {
      const noteCount = prev.windows.filter((w) => w.type === "note").length;
      const leftCount = prev.windows.filter((w) => !w.minimized && w.type !== "chat").length;
      const win: WorkspaceWindow = {
        id: newId,
        type: "note",
        title: `Nota ${noteCount + 1}`,
        freeRect: getDefaultWindowRect("note", leftCount),
        gridOrder: prev.windows.length,
        zIndex: nextZIndex(prev.windows),
        pinned: false,
        minimized: false,
        note: {
          content: "",
          findings: initialFinding ? [initialFinding] : [],
        },
      };
      return {
        ...prev,
        windows: [...clearMaximizedWindows(prev.windows), win],
        activeMobileModuleId: newId,
        isDirty: true,
      };
    });
    return newId;
  }, []);

  const openEvolution = useCallback(() => {
    setState((prev) => {
      const existing = prev.windows.find((item) => item.type === "evolution");
      const zIndex = nextZIndex(prev.windows);
      const unmaximized = clearMaximizedWindows(prev.windows, existing?.id);
      if (existing) {
        return {
          ...prev,
          activeDrawer: null,
          activeMobileModuleId: existing.id,
          windows: unmaximized.map((item) => item.id === existing.id
            ? { ...item, minimized: false, zIndex }
            : item),
        };
      }
      const leftCount = prev.windows.filter((w) => !w.minimized && w.type !== "chat").length;
      const win: WorkspaceWindow = {
        id: makeId("win-evolution"),
        type: "evolution",
        title: "Evolução",
        freeRect: getDefaultWindowRect("evolution", leftCount),
        gridOrder: prev.windows.length,
        zIndex,
        pinned: false,
        minimized: false,
      };
      return {
        ...prev,
        activeDrawer: null,
        activeMobileModuleId: win.id,
        windows: [...unmaximized, win],
        isDirty: true,
      };
    });
  }, []);

  const applyEvolution = useCallback(
    (windowId: string, config: EvolutionConfig, temporal: TemporalResponse, dashboard: StudioDashboard | null) => {
      setState((prev) => {
        if (!prev.windows.some((item) => item.id === windowId)) return prev;
        const arcs = temporal.frames.find((frame) => frame.arcs?.length)?.arcs;
        const routeView = arcs ? framingForRoutes(arcs) : null;
        const bounds = temporal.focus?.bbox ?? [-74, -34, -34, 6];
        const [west, south, east, north] = bounds;
        const bbox: [number, number, number, number] = [
          Math.min(west, east - 0.12), Math.min(south, north - 0.12),
          Math.max(east, west + 0.12), Math.max(north, south + 0.12),
        ];
        return {
          ...prev,
          windows: prev.windows.map((item) => item.id === windowId ? { ...item, evolutionConfig: config } : item),
          evolution: { windowId, temporal, dashboard, index: 0, visible: true },
          cameraCommand: routeView
            ? nextCommand({ kind: "flyTo", ...routeView })
            : nextCommand({ kind: "fitBounds", bbox }),
          selectedAlert: null,
          isDirty: true,
        };
      });
    },
    [nextCommand],
  );

  const setEvolutionFrame = useCallback((index: number) => {
    setState((prev) => {
      if (!prev.evolution) return prev;
      const frame = clamp(index, 0, prev.evolution.temporal.frames.length - 1);
      return { ...prev, evolution: { ...prev.evolution, index: frame, visible: true } };
    });
  }, []);

  const setEvolutionVisible = useCallback((visible: boolean) => {
    setState((prev) => prev.evolution
      ? { ...prev, evolution: { ...prev.evolution, visible } }
      : prev);
  }, []);

  const openEvolutionWithResult = useCallback(
    (temporal: TemporalResponse, dashboard: StudioDashboard | null) => {
      const firstPeriod = temporal.frames[0]?.period ?? "2020";
      const lastPeriod = temporal.frames[temporal.frames.length - 1]?.period ?? "2025";
      const startYear = Number(firstPeriod.slice(0, 4)) || 2020;
      const endYear = Number(lastPeriod.slice(0, 4)) || 2025;
      const monthly = firstPeriod.length === 7;
      const config: EvolutionConfig = {
        metric: temporal.metric,
        start_year: startYear,
        end_year: endYear,
        frequency: monthly ? "monthly" : "annual",
        start_month: monthly ? Number(firstPeriod.slice(5, 7)) || 1 : 1,
        end_month: monthly ? Number(lastPeriod.slice(5, 7)) || 12 : 12,
        uf: temporal.uf || undefined,
        bioma: temporal.bioma || undefined,
        code: temporal.code || undefined,
        territoryName: temporal.focus?.name || temporal.scope,
        classes: temporal.classes,
        include_dashboard: true,
        showTable: true,
      };
      const arcs = temporal.frames.find((frame) => frame.arcs?.length)?.arcs;
      const routeView = arcs ? framingForRoutes(arcs) : null;
      const bounds = temporal.focus?.bbox ?? [-74, -34, -34, 6];
      const [west, south, east, north] = bounds;
      const bbox: [number, number, number, number] = [
        Math.min(west, east - 0.12), Math.min(south, north - 0.12),
        Math.max(east, west + 0.12), Math.max(north, south + 0.12),
      ];

      setState((prev) => {
        const existing = prev.windows.find((item) => item.type === "evolution");
        const zIndex = nextZIndex(prev.windows);
        const targetId = existing?.id ?? makeId("win-evolution");
        const nextWin: WorkspaceWindow = existing
          ? { ...existing, minimized: false, zIndex, evolutionConfig: config }
          : {
              id: targetId,
              type: "evolution",
              title: "Evolução",
              freeRect: getDefaultWindowRect("evolution", 0),
              gridOrder: prev.windows.length,
              zIndex,
              pinned: false,
              minimized: false,
              evolutionConfig: config,
            };
        const baseWindows = clearMaximizedWindows(prev.windows);
        return {
          ...prev,
          activeDrawer: null,
          activeMobileModuleId: targetId,
          windows: existing
            ? baseWindows.map((item) => (item.id === targetId ? { ...nextWin, maximized: false } : item))
            : [...baseWindows, nextWin],
          evolution: { windowId: targetId, temporal, dashboard, index: 0, visible: true },
          cameraCommand: routeView
            ? nextCommand({ kind: "flyTo", ...routeView })
            : nextCommand({ kind: "fitBounds", bbox }),
          selectedAlert: null,
          isDirty: true,
        };
      });
    },
    [nextCommand],
  );

  const syncEvolutionToDashboard = useCallback(() => {
    const evo = stateRef.current.evolution;
    if (!evo) return;
    const t = evo.temporal;
    const annualSeries = t.frames
      .filter((f) => /^\d{4}$/.test(f.period))
      .map((f) => ({ year: Number(f.period), value: f.value }));
    const localT = t.code ? getTerritoryByCode(t.code) : undefined;
    const targetDashId = makeId("win-dash");

    setState((prev) => {
      let nextMeasurement = prev.activeMeasurement;
      if (annualSeries.length > 0) {
        const stats = computeSeriesStats(annualSeries, annualSeries[0].year);
        nextMeasurement = {
          territoryCode: t.code || t.uf || "BR",
          territoryName: t.focus?.name || t.scope,
          uf: t.uf || "",
          metricId: t.metric,
          metricLabel: t.label,
          unit: t.unit,
          source: t.source,
          isDemo: false,
          requestedStartYear: stats.requestedStartYear,
          series: annualSeries,
          selectedYear: stats.lastObserved?.year ?? annualSeries[annualSeries.length - 1].year,
          landUseLatest: localT?.landUseLatest ?? prev.activeMeasurement?.landUseLatest ?? [],
        };
      }
      const preferredTab = annualSeries.length > 0 ? "chart" : "pipeline";
      const existingDash = prev.windows.find((w) => w.type === "dashboard");
      const z = nextZIndex(prev.windows);
      const nextWindows = existingDash
        ? prev.windows.map((w) =>
            w.id === existingDash.id
              ? { ...w, minimized: false, zIndex: z, dashboard: { activeTab: preferredTab as "chart" | "pipeline" } }
              : w,
          )
        : [
            ...prev.windows,
            {
              id: targetDashId,
              type: "dashboard" as const,
              title: `Dashboard · ${t.focus?.name || t.scope}`,
              freeRect: getDefaultWindowRect(
                "dashboard",
                prev.windows.filter((w) => !w.minimized && w.type !== "chat").length,
              ),
              gridOrder: prev.windows.length,
              zIndex: z,
              pinned: false,
              minimized: false,
              dashboard: { activeTab: preferredTab as "chart" | "pipeline" },
            },
          ];

      return {
        ...prev,
        activeMeasurement: nextMeasurement,
        latestPipelineEvidence: {
          question: t.label,
          answer: t.scope,
          tables: evo.dashboard?.tables ?? [],
          dashboard: evo.dashboard ?? null,
          isLive: true,
        },
        windows: nextWindows,
        activeMobileModuleId: existingDash?.id ?? targetDashId,
        isDirty: true,
      };
    });
  }, []);

  const openDashboard = useCallback((preferredTab?: DashboardPayload["activeTab"], options?: {
    maximize?: boolean;
    evidence?: DashboardPayload["evidence"];
    sourceChatId?: string;
  }) => {
    const targetId = stateRef.current.windows.find((w) => w.type === "dashboard")?.id ?? makeId("win-dash");
    setState((prev) => {
      const existing = prev.windows.find((w) => w.type === "dashboard");
      const rawEv = options?.evidence;
      const hasValidProvidedEvidence = Boolean(
        rawEv &&
          ((rawEv.tables && rawEv.tables.length > 0) ||
            (rawEv.dashboard &&
              ((rawEv.dashboard.widgets && rawEv.dashboard.widgets.length > 0) ||
                (rawEv.dashboard.tables && rawEv.dashboard.tables.length > 0)))),
      );
      const evidence = hasValidProvidedEvidence
        ? rawEv
        : preferredTab === undefined
          ? existing?.dashboard?.evidence
          : undefined;

      const liveDashboard = evidence ? evidence.dashboard : prev.latestPipelineEvidence?.dashboard;
      const liveTables = evidence
        ? (liveDashboard?.tables?.length ? liveDashboard.tables : evidence.tables ?? [])
        : (liveDashboard?.tables?.length ? liveDashboard.tables : prev.latestPipelineEvidence?.tables ?? []);
      const inferredCharts = getDashboardCharts(liveDashboard, liveTables);

      const maximize = options?.maximize ?? existing?.maximized ?? false;
      // Always clear maximized flag on other windows so Dashboard is never hidden behind a maximized Chat
      const windows = clearMaximizedWindows(prev.windows, targetId);

      const cleanTitle = (evidence || prev.latestPipelineEvidence) && (liveDashboard || liveTables.length > 0)
        ? `Dashboard · ${cleanAnalyticalTitle(liveDashboard?.title ?? prev.latestPipelineEvidence?.question, inferredCharts, liveTables)}`
        : existing?.title ??
          (prev.activeMeasurement
            ? `Dashboard · ${prev.activeMeasurement.territoryName}`
            : "Dashboard · Painel analítico");

      const resolvedTab: DashboardPayload["activeTab"] =
        preferredTab ??
        (inferredCharts.length > 0 || prev.activeMeasurement ? "chart" : existing?.dashboard?.activeTab ?? "chart");

      const win: WorkspaceWindow = {
        ...(existing ?? {
          id: targetId,
          type: "dashboard",
          freeRect: getDefaultWindowRect("dashboard", 0),
          gridOrder: prev.windows.length,
          pinned: false,
        }),
        title: cleanTitle,
        zIndex: nextZIndex(prev.windows),
        minimized: false,
        maximized: maximize,
        dashboard: {
          activeTab: resolvedTab,
          evidence,
          sourceChatId: options?.sourceChatId ?? existing?.dashboard?.sourceChatId,
        },
      };
      return {
        ...prev,
        windows: existing ? windows.map((w) => (w.id === win.id ? win : w)) : [...windows, win],
        activeMobileModuleId: win.id,
        isDirty: true,
      };
    });
    return targetId;
  }, []);

  const focusWindow = useCallback((id: string) => {
    setState((prev) => {
      const z = nextZIndex(prev.windows);
      return {
        ...prev,
        windows: prev.windows.map((w) =>
          w.id === id
            ? {
                ...w,
                zIndex: z,
                minimized: false,
                chat: w.chat ? { ...w.chat, hasUnreadReply: false } : w.chat,
              }
            : w,
        ),
        activeMobileModuleId: id,
      };
    });
  }, []);

  const closeWindow = useCallback((id: string) => {
    delete preToolbarWindowsRef.current[id];
    setState((prev) => {
      const remaining = prev.windows.filter((w) => w.id !== id);
      const nextMobile =
        prev.activeMobileModuleId === id
          ? remaining.filter((w) => !w.historyOnly).at(-1)?.id ?? null
          : prev.activeMobileModuleId;
      return {
        ...prev,
        windows: remaining,
        evolution: prev.evolution?.windowId === id ? null : prev.evolution,
        activeMobileModuleId: nextMobile,
        isDirty: true,
      };
    });
  }, []);

  const togglePin = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      windows: prev.windows.map((w) => (w.id === id ? { ...w, pinned: !w.pinned } : w)),
      isDirty: true,
    }));
  }, []);

  const toggleMinimize = useCallback((id: string) => {
    setState((prev) => {
      const target = prev.windows.find((w) => w.id === id);
      const z = nextZIndex(prev.windows);
      const windows = target?.type === "chat" && target.minimized
        ? showOnlyChat(prev.windows, id)
        : prev.windows;
      return {
        ...prev,
        windows: windows.map((w) =>
          w.id === id
            ? {
                ...w,
                minimized: !w.minimized,
                maximized: !w.minimized ? false : w.maximized,
                zIndex: w.minimized ? z : w.zIndex,
                chat: w.minimized && w.chat ? { ...w.chat, hasUnreadReply: false } : w.chat,
              }
            : w,
        ),
        activeMobileModuleId: target?.minimized ? id : prev.activeMobileModuleId,
        isDirty: true,
      };
    });
  }, []);

  const toggleMaximize = useCallback((id: string) => {
    setState((prev) => {
      const target = prev.windows.find((w) => w.id === id);
      if (!target) return prev;
      const nextMax = !target.maximized;
      const z = nextZIndex(prev.windows);
      return {
        ...prev,
        windows: prev.windows.map((w) =>
          w.id === id
            ? { ...w, maximized: nextMax, minimized: false, zIndex: z }
            : { ...w, maximized: false },
        ),
        isDirty: true,
      };
    });
  }, []);

  const sendWindowToGrid = useCallback(
    (id: string) => {
      const target = stateRef.current.windows.find((w) => w.id === id);
      if (!target) return;
      setState((prev) => {
        const rest = prev.windows
          .filter((w) => w.id !== id)
          .sort((a, b) => a.gridOrder - b.gridOrder);
        const orderMap = new Map<string, number>([[id, 0]]);
        rest.forEach((w, idx) => orderMap.set(w.id, idx + 1));
        return {
          ...prev,
          layoutMode: "grid",
          windows: prev.windows.map((w) => ({
            ...w,
            gridOrder: orderMap.get(w.id) ?? w.gridOrder,
            minimized: w.id === id ? false : w.minimized,
            maximized: false,
          })),
          isDirty: true,
        };
      });
      showToast(`"${target.title}" adicionado à grade.`);
    },
    [showToast],
  );

  const updateFreeRect = useCallback((id: string, rect: WindowRect) => {
    const clamped = clampRectToViewport(rect);
    setState((prev) => ({
      ...prev,
      windows: prev.windows.map((w) => (w.id === id ? { ...w, freeRect: clamped } : w)),
      isDirty: true,
    }));
  }, []);

  const reorderGridWindow = useCallback((id: string, direction: "up" | "down") => {
    setState((prev) => {
      const ordered = [...prev.windows].sort((a, b) => a.gridOrder - b.gridOrder);
      const idx = ordered.findIndex((w) => w.id === id);
      if (idx === -1) return prev;
      const swapIdx = direction === "up" ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= ordered.length) return prev;
      const tmp = ordered[idx];
      ordered[idx] = ordered[swapIdx];
      ordered[swapIdx] = tmp;
      const orderMap = new Map(ordered.map((w, i) => [w.id, i]));
      return {
        ...prev,
        windows: prev.windows.map((w) => ({
          ...w,
          gridOrder: orderMap.get(w.id) ?? w.gridOrder,
        })),
        isDirty: true,
      };
    });
  }, []);

  const setChatDraft = useCallback((id: string, draft: string) => {
    setState((prev) => ({
      ...prev,
      windows: prev.windows.map((w) =>
        w.id === id && w.chat ? { ...w, chat: { ...w.chat, draft } } : w,
      ),
      isDirty: true,
    }));
  }, []);

  const renameWindow = useCallback((id: string, title: string) => {
    setState((prev) => ({
      ...prev,
      windows: prev.windows.map((w) => (w.id === id ? { ...w, title } : w)),
      isDirty: true,
    }));
  }, []);

  const setNoteContent = useCallback((id: string, content: string) => {
    setState((prev) => ({
      ...prev,
      windows: prev.windows.map((w) =>
        w.id === id && w.note ? { ...w, note: { ...w.note, content } } : w,
      ),
      isDirty: true,
    }));
  }, []);

  const removeNoteFinding = useCallback((winId: string, findingId: string) => {
    setState((prev) => ({
      ...prev,
      windows: prev.windows.map((w) =>
        w.id === winId && w.note
          ? {
              ...w,
              note: {
                ...w.note,
                findings: w.note.findings.filter((f) => f.id !== findingId),
              },
            }
          : w,
      ),
      isDirty: true,
    }));
  }, []);

  const setDashboardTab = useCallback((id: string, tab: "chart" | "table" | "pipeline") => {
    setState((prev) => ({
      ...prev,
      windows: prev.windows.map((w) =>
        w.id === id && w.dashboard
          ? { ...w, dashboard: { ...w.dashboard, activeTab: tab } }
          : w,
      ),
      isDirty: true,
    }));
  }, []);

  const addFindingToNotes = useCallback(
    (findingInput: Omit<NoteFinding, "id" | "createdAt">) => {
      const finding: NoteFinding = {
        ...findingInput,
        id: makeId("finding"),
        createdAt: new Date().toISOString(),
      };
      setState((prev) => {
        const z = nextZIndex(prev.windows);
        const noteWindows = prev.windows
          .filter((w) => w.type === "note")
          .sort((a, b) => b.zIndex - a.zIndex);
        const target = noteWindows[0];

        if (target) {
          return {
            ...prev,
            windows: clearMaximizedWindows(prev.windows, target.id).map((w) =>
              w.id === target.id && w.note
                ? {
                    ...w,
                    minimized: false,
                    zIndex: z,
                    note: {
                      ...w.note,
                      findings: [finding, ...w.note.findings],
                    },
                  }
                : w,
            ),
            activeMobileModuleId: target.id,
            isDirty: true,
          };
        }

        const newId = makeId("win-note");
        const newNote: WorkspaceWindow = {
          id: newId,
          type: "note",
          title: `Nota 1 · ${finding.territory}`,
          freeRect: getDefaultWindowRect("note", prev.windows.filter((w) => w.type === "note").length),
          gridOrder: prev.windows.length,
          zIndex: z,
          pinned: false,
          minimized: false,
          note: {
            content: "",
            findings: [finding],
          },
        };
        return {
          ...prev,
          windows: [...clearMaximizedWindows(prev.windows), newNote],
          activeMobileModuleId: newId,
          isDirty: true,
        };
      });
      showToast("Achado registrado nas notas");
    },
    [showToast],
  );

  const setActiveMobileModuleId = useCallback((id: string | null) => {
    setState((prev) => ({ ...prev, activeMobileModuleId: id }));
  }, []);

  const saveCurrentInvestigation = useCallback(
    (customTitle?: string): SavedInvestigation => {
      let savedOut!: SavedInvestigation;
      setState((prev) => {
        const now = new Date().toISOString();
        const existing = prev.activeInvestigationId
          ? prev.investigations.find((inv) => inv.id === prev.activeInvestigationId)
          : undefined;

        const defaultTitle = prev.activeMeasurement
          ? `Avanço da soja em ${prev.activeMeasurement.territoryName} desde ${prev.activeMeasurement.requestedStartYear}`
          : prev.territorySelection
            ? `Exploração em ${prev.territorySelection.name}`
            : `Mapa ${prev.investigations.length + 1}`;

        const title = customTitle?.trim() || existing?.title || defaultTitle;
        const territoryLabel = prev.activeMeasurement
          ? `${prev.activeMeasurement.territoryName}, ${prev.activeMeasurement.uf}`
          : prev.territorySelection
            ? `${prev.territorySelection.name}, ${prev.territorySelection.uf}`
            : "Brasil (visão global)";

        let periodLabel = "Sem série ativa";
        if (prev.activeMeasurement) {
          const stats = computeSeriesStats(
            prev.activeMeasurement.series,
            prev.activeMeasurement.requestedStartYear,
          );
          const fY = stats.firstObserved?.year ?? prev.activeMeasurement.requestedStartYear;
          const lY = stats.lastObserved?.year ?? 2025;
          periodLabel = `${fY}–${lY}`;
        }

        const snapshot = cloneSnapshot(prev);
        const invId = existing?.id ?? makeId("inv");

        const saved: SavedInvestigation = {
          id: invId,
          title,
          territoryLabel,
          periodLabel,
          updatedAt: now,
          isDemo: Boolean(prev.activeMeasurement?.isDemo),
          snapshot,
        };
        savedOut = saved;

        const others = prev.investigations.filter((inv) => inv.id !== invId);
        return {
          ...prev,
          investigations: [saved, ...others],
          activeInvestigationId: invId,
          isDirty: false,
        };
      });
      showToast("Mapa salvo");
      return savedOut;
    },
    [showToast],
  );

  const openInvestigation = useCallback(
    (id: string) => {
      restoredPipelineConfigRef.current = null;
      const inv = stateRef.current.investigations.find((item) => item.id === id);
      if (!inv) return;
      const snap = JSON.parse(JSON.stringify(inv.snapshot)) as InvestigationSnapshot;
      const visibleChat = snap.windows
        .filter((w) => w.type === "chat" && !w.minimized)
        .sort((a, b) => Number(Boolean(b.maximized)) - Number(Boolean(a.maximized)) || b.zIndex - a.zIndex)[0];
      const windows = visibleChat ? showOnlyChat(snap.windows, visibleChat.id) : snap.windows;
      const clampedWindows = windows.map((w) => ({
        ...w,
        freeRect: clampRectToViewport(w.freeRect),
      }));

      setState((prev) => ({
        ...prev,
        activeDrawer: null,
        layoutMode: snap.layoutMode,
        gridSplitWidth: snap.gridSplitWidth,
        dashboardExpanded: snap.dashboardExpanded,
        camera: snap.camera,
        cameraCommand: nextCommand({
          kind: "flyTo",
          center: snap.camera.center,
          zoom: snap.camera.zoom,
          bearing: snap.camera.bearing,
          pitch: snap.camera.pitch,
        }),
        territorySelection: snap.territorySelection,
        activeMeasurement: snap.activeMeasurement,
        layers: snap.layers,
        highlightCodes: snap.highlightCodes ?? [],
        windows: clampedWindows,
        evolution: null,
        activeMobileModuleId: clampedWindows.find((w) => !w.historyOnly)?.id ?? null,
        activeInvestigationId: inv.id,
        isDirty: false,
      }));

      const { pipelineHealth, pipelineLayers } = stateRef.current;
      const config = pipelineHealth.online ? snap.pipelineConfig : undefined;
      if (config?.choropleth?.enabled || pipelineLayers.choropleth.enabled) {
        void loadChoroplethLayer({ enabled: false, code: "", strictYear: false, ...config?.choropleth });
      }
      if (config?.flows?.enabled || pipelineLayers.flows.enabled) {
        void loadFlowsLayer({ enabled: false, origin: "", bioma: "", strictYear: false, ...config?.flows });
      }
      if (config?.deter?.enabled || pipelineLayers.deter.enabled) {
        void loadDeterLayer({ enabled: false, mode: "points", code: "", strictYear: false, ...config?.deter });
      }
      if (config?.recentFires?.enabled || pipelineLayers.recentFires.enabled) {
        void loadRecentFiresLayer({ enabled: false, code: "", ...config?.recentFires });
      }
      if (config?.facilities?.enabled || pipelineLayers.facilities.enabled) {
        void loadFacilitiesLayer({ enabled: false, code: "", bioma: "", ...config?.facilities });
      }

      showToast("Mapa aberto");
    },
    [
      loadChoroplethLayer,
      loadDeterLayer,
      loadFacilitiesLayer,
      loadFlowsLayer,
      loadRecentFiresLayer,
      nextCommand,
      showToast,
    ],
  );

  const createNewInvestigation = useCallback(() => {
    restoredPipelineConfigRef.current = null;
    questionSequence.current++;
    // Discard responses still in flight from the previous investigation.
    for (const layer of Object.keys(layerRequests.current) as Array<keyof PipelineLayersState>) {
      layerRequests.current[layer]++;
    }
    setState((prev) => ({
      ...prev,
      activeDrawer: null,
      layoutMode: "free",
      dashboardExpanded: false,
      camera: DEFAULT_GLOBE_CAMERA,
      cameraCommand: nextCommand({
        kind: "flyTo",
        ...DEFAULT_GLOBE_CAMERA,
      }),
      territorySelection: null,
      activeMeasurement: null,
      layers: DEFAULT_LAYERS,
      pipelineLayers: DEFAULT_PIPELINE_LAYERS,
      highlightCodes: [],
      selectedAlert: null,
      latestPipelineEvidence: null,
      windows: [],
      evolution: null,
      selectedTerritories: [],
      selectionStudioOpen: false,
      selectionTool: { ...prev.selectionTool, active: false },
      activeMobileModuleId: null,
      activeInvestigationId: null,
      isDirty: false,
    }));
    showToast("Novo mapa começado");
  }, [nextCommand, showToast]);

  const renameInvestigation = useCallback((id: string, newTitle: string) => {
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    const now = new Date().toISOString();
    setState((prev) => ({
      ...prev,
      investigations: prev.investigations.map((inv) =>
        inv.id === id ? { ...inv, title: trimmed, updatedAt: now } : inv,
      ),
    }));
  }, []);

  const toggleSelectionTool = useCallback((force?: boolean) => {
    setState((prev) => {
      const nextActive = typeof force === "boolean" ? force : !prev.selectionTool.active;
      return {
        ...prev,
        activeDrawer: nextActive ? null : prev.activeDrawer,
        selectionTool: { ...prev.selectionTool, active: nextActive },
      };
    });
  }, []);

  const setSelectionGranularity = useCallback((granularity: SelectionToolGranularity) => {
    setState((prev) => ({
      ...prev,
      selectionTool: { ...prev.selectionTool, granularity },
    }));
  }, []);

  const toggleSelectionMultiMode = useCallback(() => {
    setState((prev) => ({
      ...prev,
      selectionTool: { ...prev.selectionTool, multiMode: !prev.selectionTool.multiMode },
    }));
  }, []);

  const toggleTerritoryInSelection = useCallback((item: SelectedTerritoryItem, additive: boolean) => {
    setState((prev) => {
      const exists = prev.selectedTerritories.some(
        (t) => t.kind === item.kind && t.code === item.code,
      );
      let nextList: SelectedTerritoryItem[];
      if (additive) {
        nextList = exists
          ? prev.selectedTerritories.filter((t) => !(t.kind === item.kind && t.code === item.code))
          : [...prev.selectedTerritories, item].slice(-30);
      } else {
        nextList = exists && prev.selectedTerritories.length === 1 ? [] : [item];
      }
      return {
        ...prev,
        selectedTerritories: nextList,
        isDirty: true,
      };
    });
  }, []);

  const removeSelectedTerritory = useCallback((kind: SelectionToolGranularity, code: string) => {
    setState((prev) => ({
      ...prev,
      selectedTerritories: prev.selectedTerritories.filter(
        (t) => !(t.kind === kind && t.code === code),
      ),
    }));
  }, []);

  const clearSelectedTerritories = useCallback(() => {
    setState((prev) => ({
      ...prev,
      selectedTerritories: [],
      selectionStudioOpen: false,
    }));
  }, []);

  const openSelectionStudio = useCallback((initialTab: "dashboard" | "report" = "dashboard") => {
    setState((prev) => ({
      ...prev,
      activeReport: null,
      selectionStudioOpen: true,
      selectionStudioInitialTab: initialTab,
    }));
  }, []);

  const openReportStudio = useCallback((report?: GeneratedReportPayload | null) => {
    setState((prev) => ({
      ...prev,
      activeReport: report ?? prev.activeReport,
      selectionStudioOpen: true,
      selectionStudioInitialTab: "report",
    }));
  }, []);

  const closeSelectionStudio = useCallback(() => {
    setState((prev) => ({ ...prev, selectionStudioOpen: false }));
  }, []);

  const attachSelectionToChat = useCallback(() => {
    const selected = stateRef.current.selectedTerritories;
    if (selected.length === 0) {
      showToast("Selecione ao menos um município ou estado no mapa.");
      return;
    }
    setState((prev) => {
      const existingChat = [...prev.windows]
        .filter((w) => w.type === "chat")
        .sort((a, b) => b.zIndex - a.zIndex)[0];
      const z = nextZIndex(prev.windows);
      const copy = [...selected];
      const toolbarOffset = getToolbarExtraOffset(
        prev.selectionTool.active || prev.selectedTerritories.length > 0,
        selectionToolbarReserveRef.current,
      );
      if (existingChat) {
        const vh = typeof window !== "undefined" ? window.innerHeight : 900;
        const stageW = typeof window !== "undefined" ? Math.max(360, window.innerWidth - 84) : 1356;
        const targetTop = 76 + toolbarOffset;
        let nextRect = existingChat.freeRect;
        if (
          toolbarOffset > 0 &&
          !existingChat.maximized &&
          !existingChat.pinned &&
          nextRect.x + nextRect.width > stageW - 418 &&
          nextRect.y < targetTop
        ) {
          if (!preToolbarWindowsRef.current[existingChat.id]) {
            preToolbarWindowsRef.current[existingChat.id] = { y: nextRect.y, height: nextRect.height };
          }
          nextRect = {
            ...nextRect,
            y: targetTop,
            height: Math.max(220, Math.min(nextRect.height, vh - targetTop - 24)),
          };
        }
        return {
          ...prev,
          activeMobileModuleId: existingChat.id,
          windows: showOnlyChat(prev.windows, existingChat.id).map((w) =>
            w.id === existingChat.id && w.chat
              ? {
                  ...w,
                  minimized: false,
                  zIndex: z,
                  freeRect: nextRect,
                  chat: { ...w.chat, attachedTerritories: copy },
                }
              : w,
          ),
        };
      }
      const newId = makeId("win-chat");
      const chatCount = prev.windows.filter((w) => w.type === "chat").length;
      if (toolbarOffset > 0) {
        const base = getDefaultWindowRect("chat", chatCount, 0);
        preToolbarWindowsRef.current[newId] = { y: base.y, height: base.height };
      }
      const win: WorkspaceWindow = {
        id: newId,
        type: "chat",
        title: `Chat ${chatCount + 1}`,
        freeRect: getDefaultWindowRect("chat", chatCount, toolbarOffset),
        gridOrder: prev.windows.length,
        zIndex: z,
        pinned: false,
        minimized: false,
        chat: {
          draft: "",
          attachedTerritories: copy,
          messages: [],
        },
      };
      return {
        ...prev,
        windows: [...prev.windows, win],
        activeMobileModuleId: newId,
        isDirty: true,
      };
    });
    showToast(`${selected.length} território(s) adicionado(s) ao chat de IA`);
  }, [showToast]);

  const removeChatAttachedTerritory = useCallback(
    (winId: string, kind: SelectionToolGranularity, code: string) => {
      setState((prev) => ({
        ...prev,
        windows: prev.windows.map((w) =>
          w.id === winId && w.chat
            ? {
                ...w,
                chat: {
                  ...w.chat,
                  attachedTerritories: (w.chat.attachedTerritories ?? []).filter(
                    (t) => !(t.kind === kind && t.code === code),
                  ),
                },
              }
            : w,
        ),
      }));
    },
    [],
  );

  const clearChatAttachedTerritories = useCallback((winId: string) => {
    setState((prev) => ({
      ...prev,
      windows: prev.windows.map((w) =>
        w.id === winId && w.chat
          ? { ...w, chat: { ...w.chat, attachedTerritories: [] } }
          : w,
      ),
    }));
  }, []);

  const openEvolutionForSelection = useCallback(async () => {
    const selected = stateRef.current.selectedTerritories;
    if (selected.length !== 1) return;
    const only = selected[0];
    const availableYears = stateRef.current.agroMeta?.metric_years?.mapbiomas_desmatamento_ha;
    const endYear = availableYears?.length ? Math.max(...availableYears) : 2025;
    try {
      const res = await fetchTemporal({
        metric: "mapbiomas_desmatamento_ha",
        start_year: Math.max(2000, endYear - 5),
        end_year: endYear,
        frequency: "annual",
        uf: only.kind === "state" ? only.code : only.uf || undefined,
        code: only.kind === "municipality" ? only.code : undefined,
        include_dashboard: true,
      });
      openEvolutionWithResult(res.temporal, res.dashboard ?? null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Falha ao carregar evolução da seleção.");
    }
  }, [openEvolutionWithResult, showToast]);

  const duplicateInvestigation = useCallback(
    (id: string) => {
      const now = new Date().toISOString();
      setState((prev) => {
        const src = prev.investigations.find((inv) => inv.id === id);
        if (!src) return prev;
        const copy: SavedInvestigation = {
          ...JSON.parse(JSON.stringify(src)),
          id: makeId("inv"),
          title: `${src.title} (cópia)`,
          updatedAt: now,
        };
        return {
          ...prev,
          investigations: [copy, ...prev.investigations],
        };
      });
      showToast("Mapa duplicado");
    },
    [showToast],
  );

  const deleteInvestigation = useCallback(
    (id: string) => {
      setState((prev) => {
        const exists = prev.investigations.some((inv) => inv.id === id);
        if (!exists) return prev;
        const deletingActive = prev.activeInvestigationId === id;
        return {
          ...prev,
          investigations: prev.investigations.filter((inv) => inv.id !== id),
          activeInvestigationId: deletingActive ? null : prev.activeInvestigationId,
          isDirty: deletingActive ? false : prev.isDirty,
        };
      });
      showToast("Mapa excluído");
    },
    [showToast],
  );

  const setSelectionToolbarReserve = useCallback((nextBottom: number) => {
    if (selectionToolbarReserveRef.current === nextBottom) return;
    selectionToolbarReserveRef.current = nextBottom;
    setState((prev) => {
      const vh = typeof window !== "undefined" ? window.innerHeight : 900;
      const stageW = typeof window !== "undefined" ? Math.max(360, window.innerWidth - 84) : 1356;
      if (nextBottom <= 0) {
        const entries = preToolbarWindowsRef.current;
        const ids = Object.keys(entries);
        if (ids.length === 0) return prev;
        preToolbarWindowsRef.current = {};
        return {
          ...prev,
          windows: prev.windows.map((w) => {
            const saved = entries[w.id];
            if (!saved || w.maximized) return w;
            return {
              ...w,
              freeRect: clampRectToViewport({ ...w.freeRect, y: saved.y, height: saved.height }),
            };
          }),
        };
      }
      const targetTop = nextBottom + 14;
      let changed = false;
      const nextWindows = prev.windows.map((w) => {
        if (w.maximized || w.minimized || w.pinned) return w;
        const orig = preToolbarWindowsRef.current[w.id] ?? { y: w.freeRect.y, height: w.freeRect.height };
        const overlapsX = w.freeRect.x + w.freeRect.width > stageW - 418;
        if (!overlapsX) return w;
        if (orig.y >= targetTop && !preToolbarWindowsRef.current[w.id]) return w;
        if (!preToolbarWindowsRef.current[w.id]) {
          preToolbarWindowsRef.current[w.id] = { y: w.freeRect.y, height: w.freeRect.height };
        }
        const nextY = Math.max(orig.y, targetTop);
        const nextH = Math.max(220, Math.min(orig.height, vh - nextY - 24));
        if (w.freeRect.y === nextY && w.freeRect.height === nextH) return w;
        changed = true;
        return {
          ...w,
          freeRect: { ...w.freeRect, y: nextY, height: nextH },
        };
      });
      return changed ? { ...prev, windows: nextWindows } : prev;
    });
  }, []);
  const openChatFromHistory = useCallback((threadId: string, maximize = true) => {
    setState((prev) => {
      const z = nextZIndex(prev.windows);
      const existingWin = prev.windows.find((w) => w.id === threadId && w.type === "chat");
      if (existingWin) {
        const baseWindows = maximize ? clearMaximizedWindows(prev.windows, threadId) : prev.windows;
        return {
          ...prev,
          windows: showOnlyChat(baseWindows, threadId).map((w) => {
            if (w.id === threadId) {
              return {
                ...w,
                minimized: false,
                maximized: maximize ? true : w.maximized,
                zIndex: z,
                chat: w.chat ? { ...w.chat, hasUnreadReply: false } : w.chat,
              };
            }
            return w;
          }),
          activeMobileModuleId: threadId,
        };
      }

      const saved = prev.savedChats.find((t) => t.id === threadId);
      if (!saved) return prev;
      const toolbarOffset = getToolbarExtraOffset(
        prev.selectionTool.active || prev.selectedTerritories.length > 0,
        selectionToolbarReserveRef.current,
      );
      const restoredWin: WorkspaceWindow = {
        id: saved.id,
        type: "chat",
        title: saved.title,
        freeRect: getDefaultWindowRect("chat", 0, toolbarOffset),
        gridOrder: prev.windows.length,
        zIndex: z,
        pinned: false,
        minimized: false,
        maximized: maximize,
        chat: {
          territoryCode: saved.territoryCode,
          draft: "",
          messages: saved.messages,
        },
      };
      const baseWindows = maximize ? clearMaximizedWindows(prev.windows, threadId) : prev.windows;
      return {
        ...prev,
        windows: [...showOnlyChat(baseWindows, threadId), restoredWin],
        activeMobileModuleId: saved.id,
      };
    });
  }, []);

  const deleteSavedChat = useCallback((threadId: string) => {
    setState((prev) => {
      const nextSaved = prev.savedChats.filter((t) => t.id !== threadId);
      saveSavedChats(nextSaved);
      return {
        ...prev,
        savedChats: nextSaved,
        windows: prev.windows.filter((w) => w.id !== threadId),
        activeMobileModuleId: prev.activeMobileModuleId === threadId ? null : prev.activeMobileModuleId,
      };
    });
  }, []);

  const openTutorials = useCallback(() => {
    setState((prev) => ({
      ...prev,
      activeDrawer: null,
      tutorialsOpen: true,
    }));
  }, []);

  const closeTutorials = useCallback(() => {
    setState((prev) => ({
      ...prev,
      tutorialsOpen: false,
    }));
  }, []);

  const value = useMemo(
    () => ({
      ...state,
      setActiveDrawer,
      setLayoutMode,
      setGridSplitWidth,
      toggleDashboardExpanded,
      updateCameraFromMap,
      flyToGlobeHome,
      focusSelection,
      toggle3D,
      toggleFocusMode,
      setFocusPlace,
      toggleMapProjection,
      stepZoom,
      resetNorth,
      selectTerritory,
      runAnalyticalQuestion,
      refreshChatMessage,
      stopAnalyticalQuestion,
      selectMeasurementYear,
      setLayerSetting,
      toggleMapbiomasRaster,
      setMapbiomasConfig,
      setRasterStatus,
      setMunicipalityGeoLoading,
      setSelectedAlert,
      setHighlightCodes,
      loadChoroplethLayer,
      loadFlowsLayer,
      loadDeterLayer,
      loadRecentFiresLayer,
      loadFacilitiesLayer,
      showMapResult,
      loadLiveTemporalMetric,
      openChat,
      createNewChat,
      openChatFromHistory,
      deleteSavedChat,
      openNote,
      openDashboard,
      openEvolution,
      openEvolutionWithResult,
      openEvolutionForSelection,
      syncEvolutionToDashboard,
      applyEvolution,
      setEvolutionFrame,
      setEvolutionVisible,
      focusWindow,
      closeWindow,
      togglePin,
      toggleMinimize,
      toggleMaximize,
      sendWindowToGrid,
      updateFreeRect,
      reorderGridWindow,
      setChatDraft,
      renameWindow,
      setNoteContent,
      removeNoteFinding,
      setDashboardTab,
      addFindingToNotes,
      setActiveMobileModuleId,
      saveCurrentInvestigation,
      openInvestigation,
      createNewInvestigation,
      renameInvestigation,
      duplicateInvestigation,
      deleteInvestigation,
      openHistoryItem,
      clearAllHistory,
      exportHistoryJson,
      importHistoryJson,
      openTutorials,
      closeTutorials,
      showToast,
      toggleSelectionTool,
      setSelectionGranularity,
      toggleSelectionMultiMode,
      toggleTerritoryInSelection,
      removeSelectedTerritory,
      clearSelectedTerritories,
      openSelectionStudio,
      openReportStudio,
      closeSelectionStudio,
      attachSelectionToChat,
      setSelectionToolbarReserve,
      removeChatAttachedTerritory,
      clearChatAttachedTerritories,
    }),
    [
      state,
      setActiveDrawer,
      setLayoutMode,
      setGridSplitWidth,
      toggleDashboardExpanded,
      updateCameraFromMap,
      flyToGlobeHome,
      focusSelection,
      toggle3D,
      toggleFocusMode,
      setFocusPlace,
      toggleMapProjection,
      stepZoom,
      resetNorth,
      selectTerritory,
      runAnalyticalQuestion,
      refreshChatMessage,
      stopAnalyticalQuestion,
      selectMeasurementYear,
      setLayerSetting,
      toggleMapbiomasRaster,
      setMapbiomasConfig,
      setRasterStatus,
      setMunicipalityGeoLoading,
      setSelectedAlert,
      setHighlightCodes,
      loadChoroplethLayer,
      loadFlowsLayer,
      loadDeterLayer,
      loadRecentFiresLayer,
      loadFacilitiesLayer,
      showMapResult,
      loadLiveTemporalMetric,
      openChat,
      createNewChat,
      openChatFromHistory,
      deleteSavedChat,
      openNote,
      openDashboard,
      openEvolution,
      openEvolutionWithResult,
      openEvolutionForSelection,
      syncEvolutionToDashboard,
      applyEvolution,
      setEvolutionFrame,
      setEvolutionVisible,
      focusWindow,
      closeWindow,
      togglePin,
      toggleMinimize,
      toggleMaximize,
      sendWindowToGrid,
      updateFreeRect,
      reorderGridWindow,
      setChatDraft,
      renameWindow,
      setNoteContent,
      removeNoteFinding,
      setDashboardTab,
      addFindingToNotes,
      setActiveMobileModuleId,
      saveCurrentInvestigation,
      openInvestigation,
      createNewInvestigation,
      renameInvestigation,
      duplicateInvestigation,
      deleteInvestigation,
      openHistoryItem,
      clearAllHistory,
      exportHistoryJson,
      importHistoryJson,
      openTutorials,
      closeTutorials,
      showToast,
      toggleSelectionTool,
      setSelectionGranularity,
      toggleSelectionMultiMode,
      toggleTerritoryInSelection,
      removeSelectedTerritory,
      clearSelectedTerritories,
      openSelectionStudio,
      openReportStudio,
      closeSelectionStudio,
      attachSelectionToChat,
      setSelectionToolbarReserve,
      removeChatAttachedTerritory,
      clearChatAttachedTerritories,
    ],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
};

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error("useWorkspace must be used inside WorkspaceProvider");
  }
  return ctx;
}
