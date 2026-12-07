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
  detectAskMode,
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
import {
  DEFAULT_GLOBE_CAMERA,
  getTerritoryByCode,
  resolveAnalyticalQuestion,
} from "../data/demoDatasets";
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
  DeterPoint,
  DeterResponse,
  DrawerTab,
  HistoryItem,
  InvestigationSnapshot,
  LandUseItem,
  LayerSettings,
  LayoutMode,
  NoteFinding,
  PersistedStorage,
  PipelineHealth,
  PipelineLayersState,
  PipelineTable,
  RasterMode,
  SavedInvestigation,
  StudioDashboard,
  TemporalResponse,
  TerritorySelection,
  WindowRect,
  WindowType,
  WorkspaceWindow,
} from "../types";

export interface WorkspaceState {
  activeDrawer: DrawerTab;
  layoutMode: LayoutMode;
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
  latestPipelineEvidence: {
    question: string;
    answer: string;
    tables: PipelineTable[];
    dashboard: StudioDashboard | null;
    isLive: boolean;
  } | null;
  windows: WorkspaceWindow[];
  activeMobileModuleId: string | null;
  investigations: SavedInvestigation[];
  activeInvestigationId: string | null;
  isDirty: boolean;
  recents: PersistedStorage["recents"];
  rasterStatus: { loading: boolean; error: string | null };
  toastMessage: string | null;
  historyItems: HistoryItem[];
}

const DEFAULT_LAYERS: LayerSettings = {
  satellite: true,
  labels: true,
  ufBorders: true,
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

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

// Janelas nas laterais (Chat à direita; Dashboard e Notas à esquerda) e mais estreitas: o mapa
// centraliza o foco no espaço livre entre elas (ver padding em MapCanvas). Antes Chat e Dashboard
// abriam lado a lado à esquerda e cobriam o município da pergunta.
function getDefaultWindowRect(type: WindowType, countOfSameOrAll: number): WindowRect {
  const stageW = typeof window !== "undefined" ? Math.max(360, window.innerWidth - 84) : 1356;
  const vh = typeof window !== "undefined" ? window.innerHeight : 900;
  const offset = (countOfSameOrAll % 4) * 24;

  if (type === "chat") {
    const w = Math.min(360, Math.max(300, stageW - 32));
    const h = Math.min(440, Math.max(320, vh - 210));
    // Segundo chat ao lado do primeiro (não em cima); do terceiro em diante, em cascata.
    const slot = countOfSameOrAll % 4;
    const sideBySide = slot === 1 && stageW - 2 * (w + 16) > 420;
    const x = sideBySide ? stageW - 2 * (w + 16) : stageW - w - 16 - offset;
    return {
      x: clamp(x, 12, Math.max(12, stageW - w - 16)),
      y: clamp(76 + offset, 72, Math.max(72, vh - h - 96)),
      width: w,
      height: h,
    };
  }
  if (type === "dashboard") {
    const w = Math.min(420, Math.max(320, stageW - 32));
    const h = Math.min(440, Math.max(320, vh - 210));
    return {
      x: clamp(16 + offset, 12, Math.max(12, stageW - w - 16)),
      y: clamp(76 + offset, 72, Math.max(72, vh - h - 96)),
      width: w,
      height: h,
    };
  }
  const w = Math.min(320, Math.max(280, stageW - 32));
  const h = Math.min(300, Math.max(240, vh - 240));
  return {
    x: clamp(16 + offset, 12, Math.max(12, stageW - w - 16)),
    y: clamp(vh - h - 110 - offset, 72, Math.max(72, vh - h - 96)),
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
  const minW = 280;
  const minH = 220;
  const width = clamp(rect.width, minW, Math.max(minW, vw - 24));
  const height = clamp(rect.height, minH, Math.max(minH, vh - 96));
  const maxX = Math.max(12, vw - 160);
  const maxY = Math.max(12, vh - 88);
  return {
    x: clamp(rect.x, 12, maxX),
    y: clamp(rect.y, 12, maxY),
    width,
    height,
  };
}

function nextZIndex(windows: WorkspaceWindow[]): number {
  return windows.reduce((max, w) => Math.max(max, w.zIndex), 10) + 1;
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
    },
    flows: {
      enabled: pl.flows.enabled,
      product: pl.flows.product,
      year: pl.flows.year,
      uf: pl.flows.uf,
      origin: pl.flows.origin,
    },
    deter: {
      enabled: pl.deter.enabled,
      year: pl.deter.year,
      uf: pl.deter.uf,
      bioma: pl.deter.bioma,
      mode: pl.deter.mode,
    },
    recentFires: {
      enabled: pl.recentFires.enabled,
      hours: pl.recentFires.hours,
      uf: pl.recentFires.uf,
    },
    facilities: {
      enabled: pl.facilities.enabled,
      chain: pl.facilities.chain,
      uf: pl.facilities.uf,
    },
  };
}

function buildMeasurementFromTemporal(
  temporal: TemporalResponse | null | undefined,
  fallbackLandUse: LandUseItem[] = [],
): ActiveMeasurement | null {
  if (!temporal || !Array.isArray(temporal.frames) || temporal.frames.length === 0) {
    return null;
  }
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

function resolveFocusAndLabel(params: {
  temporal?: TemporalResponse | null;
  mapSpec?: AskPipelineResponse["map_spec"];
  fallbackTerritory?: { code: string; name: string; uf: string; bbox?: [number, number, number, number]; centroid?: [number, number]; biomes?: string[] } | null;
}): {
  focusCode: string;
  territoryLabel: string;
  territorySelection: TerritorySelection | null;
} {
  const { temporal, mapSpec, fallbackTerritory } = params;
  const focusCode =
    [temporal?.code, ...(mapSpec?.highlight_codes ?? [])]
      .map((c) => (c == null ? "" : String(c)))
      .find((c) => /^\d{7}$/.test(c)) || "";
  const localT = focusCode ? getTerritoryByCode(focusCode) : undefined;

  let territoryLabel = "";
  if (focusCode) {
    const cityName =
      temporal?.focus?.name ||
      temporal?.scope ||
      localT?.name ||
      (fallbackTerritory?.code === focusCode ? fallbackTerritory.name : "");
    const uf =
      temporal?.uf ||
      localT?.uf ||
      (fallbackTerritory?.code === focusCode ? fallbackTerritory.uf : "") ||
      mapSpec?.uf ||
      "";
    territoryLabel = [cityName, uf].filter(Boolean).join(", ");
  } else if (temporal?.focus?.name) {
    territoryLabel =
      temporal.uf && temporal.focus.name !== temporal.uf
        ? `${temporal.focus.name}, ${temporal.uf}`
        : temporal.focus.name;
  } else if (temporal?.uf) {
    territoryLabel = temporal.uf;
  } else if (mapSpec?.uf) {
    territoryLabel = mapSpec.uf;
  } else if (mapSpec?.bioma) {
    territoryLabel = mapSpec.bioma;
  } else if (fallbackTerritory) {
    territoryLabel = `${fallbackTerritory.name}, ${fallbackTerritory.uf}`;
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

function buildPersistedData(st: WorkspaceState): PersistedStorage {
  const camera = readLiveCamera() ?? st.camera;
  return {
    version: 1,
    investigations: st.investigations,
    recents: st.recents,
    session: {
      windows: st.windows,
      camera,
      territorySelection: st.territorySelection,
      activeMeasurement: st.activeMeasurement,
      highlightCodes: st.highlightCodes,
      pipelineConfig: buildPipelineConfig(st.pipelineLayers),
      activeMobileModuleId: st.activeMobileModuleId,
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
  stepZoom: (delta: number) => void;
  resetNorth: () => void;
  selectTerritory: (code: string, hit?: { name: string; uf: string; lon?: number; lat?: number; bioma?: string }) => void;
  runAnalyticalQuestion: (question: string, targetChatId?: string) => void;
  refreshChatMessage: (chatId: string, messageId: string, question: string) => void;
  selectMeasurementYear: (year: number) => void;
  setLayerSetting: <K extends keyof LayerSettings>(key: K, value: LayerSettings[K]) => void;
  toggleMapbiomasRaster: (mode?: RasterMode) => void;
  setRasterStatus: (status: { loading: boolean; error: string | null }) => void;
  setSelectedAlert: (alert: DeterPoint | null) => void;
  setHighlightCodes: (codes: string[]) => void;
  loadChoroplethLayer: (
    patch?: Partial<{ enabled: boolean; metric: string; year: number; uf: string; bioma: string }>,
    options?: { preserveCamera?: boolean },
  ) => Promise<void>;
  loadFlowsLayer: (
    patch?: Partial<{ enabled: boolean; product: "soja" | "bovinos"; year: number; uf: string; origin: string }>,
    options?: { preserveCamera?: boolean },
  ) => Promise<void>;
  loadDeterLayer: (
    patch?: Partial<{ enabled: boolean; year: number; uf: string; bioma: string; mode: "points" | "hex" }>,
    options?: { preserveCamera?: boolean },
  ) => Promise<DeterResponse | null>;
  loadRecentFiresLayer: (patch?: Partial<{ enabled: boolean; hours: 1 | 6 | 24; uf: string }>) => Promise<void>;
  loadFacilitiesLayer: (patch?: Partial<{ enabled: boolean; chain: "soja" | "bovinos"; uf: string }>) => Promise<void>;
  loadLiveTemporalMetric: (metric: string, code?: string, uf?: string) => Promise<void>;
  openChat: () => string;
  openNote: (initialFinding?: NoteFinding) => string;
  openDashboard: (preferredTab?: "chart" | "table" | "pipeline") => string;
  focusWindow: (id: string) => void;
  closeWindow: (id: string) => void;
  togglePin: (id: string) => void;
  toggleMinimize: (id: string) => void;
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
  openHistoryItem: (item: HistoryItem) => void;
  clearAllHistory: () => Promise<void>;
  exportHistoryJson: () => void;
  importHistoryJson: (
    rawText: string,
  ) => Promise<{ ok: boolean; error?: string; added?: number; skipped?: number }>;
  showToast: (msg: string) => void;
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

export const WorkspaceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const persistedRef = useRef<PersistedStorage | null>(null);
  if (!persistedRef.current) {
    persistedRef.current = loadPersistedStorage();
  }
  const initialSession = persistedRef.current.session;
  const restoredPipelineConfigRef = useRef<InvestigationSnapshot["pipelineConfig"] | null>(
    initialSession?.pipelineConfig ?? null,
  );

  const [state, setState] = useState<WorkspaceState>(() => {
    const restoredWindows = (initialSession?.windows ?? []).map((w) => ({
      ...w,
      freeRect: clampRectToViewport(w.freeRect),
    }));
    const restoredMobileId =
      initialSession?.activeMobileModuleId &&
      restoredWindows.some((w) => w.id === initialSession.activeMobileModuleId)
        ? initialSession.activeMobileModuleId
        : (restoredWindows[0]?.id ?? null);
    return {
      activeDrawer: null,
      layoutMode: initialSession?.layoutMode ?? "free",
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
      latestPipelineEvidence: initialSession?.latestPipelineEvidence ?? null,
      windows: restoredWindows,
      activeMobileModuleId: restoredMobileId,
      investigations: persistedRef.current!.investigations,
      activeInvestigationId: null,
      isDirty: false,
      recents: persistedRef.current!.recents,
      rasterStatus: { loading: false, error: null },
      toastMessage: null,
      historyItems: [],
    };
  });

  const stateRef = useRef(state);
  stateRef.current = state;

  const seqRef = useRef(1);
  const toastTimerRef = useRef<number | null>(null);
  const persistTimerRef = useRef<number | null>(null);
  const historyItemsRef = useRef<HistoryItem[]>([]);
  historyItemsRef.current = state.historyItems;
  const historyReadyRef = useRef<Promise<void>>(Promise.resolve());
  const historyLoadedRef = useRef(false);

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

  // Load persistent question history from IndexedDB (no-op if blocked/unavailable)
  useEffect(() => {
    let active = true;
    const ready = listHistoryItems()
      .then((items) => {
        if (!active) return;
        historyItemsRef.current = items;
        setState((prev) => ({ ...prev, historyItems: items }));
      })
      .catch(() => {
        // Safe fallback when IndexedDB is unavailable
      })
      .finally(() => {
        historyLoadedRef.current = true;
      });
    historyReadyRef.current = ready;
    return () => {
      active = false;
    };
  }, []);

  // Persist investigations, recents & active session (critical structural updates save immediately;
  // high-frequency camera/drag/draft updates use a short debounce + synchronous flush on page leave).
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
        pl: [
          state.pipelineLayers.choropleth.enabled,
          state.pipelineLayers.choropleth.metric,
          state.pipelineLayers.choropleth.year,
          state.pipelineLayers.flows.enabled,
          state.pipelineLayers.flows.product,
          state.pipelineLayers.flows.origin,
          state.pipelineLayers.deter.enabled,
          state.pipelineLayers.deter.mode,
          state.pipelineLayers.recentFires.enabled,
          state.pipelineLayers.facilities.enabled,
        ],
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
    if (persistTimerRef.current) {
      window.clearTimeout(persistTimerRef.current);
    }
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
    const clamped = clamp(width, 320, Math.max(360, Math.round(vw * 0.62)));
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
          pitch: in3D ? 0 : 55,
          bearing: in3D ? 0 : -18,
        }),
      };
    });
  }, [nextCommand]);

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
      patch?: Partial<{ enabled: boolean; metric: string; year: number; uf: string; bioma: string }>,
      options?: { preserveCamera?: boolean },
    ) => {
      const cur = stateRef.current.pipelineLayers.choropleth;
      const nextCfg = {
        enabled: patch?.enabled ?? cur.enabled,
        metric: patch?.metric ?? cur.metric,
        year: patch?.year ?? cur.year,
        uf: patch?.uf ?? cur.uf,
        bioma: patch?.bioma ?? cur.bioma,
      };
      if (!nextCfg.enabled) {
        setState((prev) => ({
          ...prev,
          pipelineLayers: {
            ...prev.pipelineLayers,
            choropleth: { ...prev.pipelineLayers.choropleth, ...nextCfg, loading: false, error: null },
          },
          isDirty: true,
        }));
        return;
      }

      setState((prev) => ({
        ...prev,
        pipelineLayers: {
          ...prev.pipelineLayers,
          choropleth: { ...prev.pipelineLayers.choropleth, ...nextCfg, loading: true, error: null },
        },
        isDirty: true,
      }));
      try {
        const data = await fetchChoropleth({
          metric: nextCfg.metric,
          year: nextCfg.year,
          uf: nextCfg.uf || undefined,
          bioma: nextCfg.bioma || undefined,
          grain: "municipality",
        });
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
            !options?.preserveCamera && data.bbox && nextCfg.uf
              ? nextCommand({ kind: "fitBounds", bbox: data.bbox })
              : prev.cameraCommand,
        }));
      } catch (err) {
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
      patch?: Partial<{ enabled: boolean; product: "soja" | "bovinos"; year: number; uf: string; origin: string }>,
      options?: { preserveCamera?: boolean },
    ) => {
      const cur = stateRef.current.pipelineLayers.flows;
      const nextCfg = {
        enabled: patch?.enabled ?? cur.enabled,
        product: patch?.product ?? cur.product,
        year: patch?.year ?? cur.year,
        uf: patch?.uf ?? cur.uf,
        origin: patch?.origin ?? cur.origin,
      };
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
          flows: { ...prev.pipelineLayers.flows, ...nextCfg, loading: true, error: null },
        },
        isDirty: true,
      }));
      try {
        const data = await fetchFlows({
          product: nextCfg.product,
          year: nextCfg.year,
          uf: nextCfg.uf || undefined,
          origin: nextCfg.origin || undefined,
          limit: 180,
        });
        const routesView = options?.preserveCamera ? null : framingForRoutes(data.arcs ?? []);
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

  // Trocou o município com as rotas ligadas: recarrega as rotas desse território.
  const selectedFlowOrigin =
    state.territorySelection?.code && /^\d{7}$/.test(state.territorySelection.code) ? state.territorySelection.code : "";
  useEffect(() => {
    const flows = stateRef.current.pipelineLayers.flows;
    if (!flows.enabled || selectedFlowOrigin === (flows.origin || "")) return;
    void loadFlowsLayer({ origin: selectedFlowOrigin, uf: stateRef.current.territorySelection?.uf ?? flows.uf });
  }, [selectedFlowOrigin, loadFlowsLayer]);

  const loadDeterLayer = useCallback(
    async (
      patch?: Partial<{ enabled: boolean; year: number; uf: string; bioma: string; mode: "points" | "hex" }>,
      _options?: { preserveCamera?: boolean },
    ): Promise<DeterResponse | null> => {
      const cur = stateRef.current.pipelineLayers.deter;
      const nextCfg = {
        enabled: patch?.enabled ?? cur.enabled,
        year: patch?.year ?? cur.year,
        uf: patch?.uf ?? cur.uf,
        bioma: patch?.bioma ?? cur.bioma,
        mode: patch?.mode ?? cur.mode ?? "points",
      };
      // Só trocou pontos <-> hexágonos: os mesmos alertas, sem buscar de novo.
      const sameQuery =
        cur.data && cur.enabled && nextCfg.enabled &&
        nextCfg.year === cur.year && nextCfg.uf === cur.uf && nextCfg.bioma === cur.bioma;
      if (sameQuery) {
        setState((prev) => ({
          ...prev,
          pipelineLayers: { ...prev.pipelineLayers, deter: { ...prev.pipelineLayers.deter, mode: nextCfg.mode } },
          isDirty: true,
        }));
        return cur.data;
      }
      if (!nextCfg.enabled) {
        setState((prev) => ({
          ...prev,
          pipelineLayers: {
            ...prev.pipelineLayers,
            deter: { ...prev.pipelineLayers.deter, ...nextCfg, loading: false, error: null },
          },
          isDirty: true,
        }));
        return null;
      }
      setState((prev) => ({
        ...prev,
        pipelineLayers: {
          ...prev.pipelineLayers,
          deter: { ...prev.pipelineLayers.deter, ...nextCfg, loading: true, error: null },
        },
        isDirty: true,
      }));
      try {
        const data = await fetchDeterAlerts({
          year: nextCfg.year,
          uf: nextCfg.uf || undefined,
          bioma: nextCfg.bioma || undefined,
        });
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
    async (patch?: Partial<{ enabled: boolean; hours: 1 | 6 | 24; uf: string }>) => {
      const cur = stateRef.current.pipelineLayers.recentFires;
      const nextCfg = {
        enabled: patch?.enabled ?? cur.enabled,
        hours: patch?.hours ?? cur.hours,
        uf: patch?.uf ?? cur.uf,
      };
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
          recentFires: { ...prev.pipelineLayers.recentFires, ...nextCfg, loading: true, error: null },
        },
        isDirty: true,
      }));
      try {
        const data = await fetchRecentFires({
          hours: nextCfg.hours,
          uf: nextCfg.uf || undefined,
        });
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
    async (patch?: Partial<{ enabled: boolean; chain: "soja" | "bovinos"; uf: string }>) => {
      const cur = stateRef.current.pipelineLayers.facilities;
      const nextCfg = {
        enabled: patch?.enabled ?? cur.enabled,
        chain: patch?.chain ?? cur.chain,
        uf: patch?.uf ?? cur.uf,
      };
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
          facilities: { ...prev.pipelineLayers.facilities, ...nextCfg, loading: true, error: null },
        },
        isDirty: true,
      }));
      try {
        const data = await fetchFacilities({
          chain: nextCfg.chain,
          uf: nextCfg.uf || undefined,
        });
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

  // Rehydrate live pipeline layers from restored browser session once backend is online
  useEffect(() => {
    if (!state.pipelineHealth.online || !restoredPipelineConfigRef.current) return;
    const pc = restoredPipelineConfigRef.current;
    restoredPipelineConfigRef.current = null;
    if (pc.choropleth?.enabled) void loadChoroplethLayer(pc.choropleth, { preserveCamera: true });
    if (pc.flows?.enabled) void loadFlowsLayer(pc.flows, { preserveCamera: true });
    if (pc.deter?.enabled) void loadDeterLayer(pc.deter, { preserveCamera: true });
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
    async (metric: string, code?: string, uf?: string) => {
      const targetCode = code ?? stateRef.current.territorySelection?.code ?? "";
      const targetUf = uf ?? (targetCode ? "" : stateRef.current.territorySelection?.uf ?? "");
      try {
        const res = await fetchTemporal({
          metric,
          start_year: 2000,
          end_year: 2025,
          code: targetCode || undefined,
          uf: targetUf || undefined,
          classes: metric === "land_cover" ? [39] : undefined,
        });
        const t = res.temporal;
        const series = t.frames
          .filter((f) => /^\d{4}$/.test(f.period))
          .map((f) => ({ year: Number(f.period), value: f.value }));
        const stats = computeSeriesStats(series, 2000);
        const lastY = stats.lastObserved?.year ?? 2025;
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
            requestedStartYear: 2000,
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

  const applyMapSpec = useCallback(
    (mapSpec: AskPipelineResponse["map_spec"]) => {
      if (!mapSpec) return;
      if (Array.isArray(mapSpec.highlight_codes) && mapSpec.highlight_codes.length > 0) {
        setHighlightCodes(mapSpec.highlight_codes.map(String));
        const firstCode = String(mapSpec.highlight_codes[0]);
        const local = getTerritoryByCode(firstCode);
        if (local) {
          setState((prev) => ({
            ...prev,
            cameraCommand: nextCommand({ kind: "fitBounds", bbox: local.bbox }),
          }));
        }
      }
      if (mapSpec.metric) {
        void loadChoroplethLayer({
          enabled: true,
          metric: mapSpec.metric,
          year: mapSpec.year ?? 2024,
          uf: mapSpec.uf ?? "",
          bioma: mapSpec.bioma ?? "",
        });
      }
      if (mapSpec.show_flows) {
        void loadFlowsLayer({
          enabled: true,
          product: mapSpec.flow_product ?? "soja",
          year: mapSpec.year ?? 2022,
          uf: mapSpec.uf ?? "",
        });
      }
      if (mapSpec.show_deter) {
        const view3d = Boolean(mapSpec.view_3d);
        const fitToAlerts = !(Array.isArray(mapSpec.highlight_codes) && mapSpec.highlight_codes.length > 0);
        void loadDeterLayer({
          enabled: true,
          year: mapSpec.deter_year ?? mapSpec.year ?? 2025,
          uf: mapSpec.uf ?? "",
          bioma: mapSpec.bioma ?? "",
          mode: mapSpec.deter_mode === "hex" ? "hex" : "points",
        }).then((data) => {
          // Enquadra a região dos alertas (e inclina a câmera quando a resposta pede 3D).
          const bbox = fitToAlerts && data ? pointsBbox(data.points) : null;
          if (!bbox && !view3d) return;
          setState((prev) => ({
            ...prev,
            cameraCommand: bbox
              ? nextCommand({
                  kind: "fitBounds",
                  bbox,
                  ...(view3d ? { pitch: 55, bearing: -18 } : {}),
                })
              : nextCommand({
                  kind: "flyTo",
                  center: prev.camera.center,
                  zoom: prev.camera.zoom,
                  pitch: 55,
                  bearing: -18,
                }),
          }));
        });
      }
      if (mapSpec.show_facilities) {
        void loadFacilitiesLayer({
          enabled: true,
          chain: mapSpec.flow_product ?? "soja",
          uf: mapSpec.uf ?? "",
        });
      }
    },
    [
      loadChoroplethLayer,
      loadDeterLayer,
      loadFacilitiesLayer,
      loadFlowsLayer,
      nextCommand,
      setHighlightCodes,
    ],
  );

  const openSavedItemInWorkspace = useCallback(
    (
      item: HistoryItem,
      opts?: { targetChatId?: string; closeDrawer?: boolean; addRecent?: boolean },
    ) => {
      const now = new Date().toISOString();
      const userMsg: ChatMessage = {
        id: makeId("msg-u"),
        role: "user",
        text: item.question,
        createdAt: now,
      };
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
        mapSpec: item.mapSpec ?? null,
        savedFromHistoryAt: item.askedAt,
        savedFromHistoryId: item.id,
      };

      const { focusCode, territoryLabel, territorySelection } = resolveFocusAndLabel({
        temporal: item.temporal,
        mapSpec: item.mapSpec,
      });
      const effectiveFocusCode = item.territoryCode && /^\d{7}$/.test(item.territoryCode)
        ? item.territoryCode
        : focusCode;
      const effectiveSelection = item.territorySelection ?? territorySelection;

      setState((prev) => {
        const z = nextZIndex(prev.windows);
        const existingTarget = opts?.targetChatId
          ? prev.windows.find((w) => w.id === opts.targetChatId)
          : [...prev.windows]
              .filter((w) => w.type === "chat")
              .sort((a, b) => b.zIndex - a.zIndex)[0];
        const resolvedChatId = existingTarget ? existingTarget.id : makeId("win-chat");

        let updatedWindows = [...prev.windows];
        const titleSuffix = territoryLabel ? ` · ${territoryLabel.split(",")[0]}` : "";

        if (existingTarget) {
          updatedWindows = updatedWindows.map((w) =>
            w.id === resolvedChatId
              ? {
                  ...w,
                  freeRect: !opts?.targetChatId && !w.pinned ? getDefaultWindowRect("chat", 0) : w.freeRect,
                  title: w.title.split(" · ")[0] + titleSuffix,
                  minimized: false,
                  zIndex: z,
                  chat: {
                    territoryCode: effectiveFocusCode || w.chat?.territoryCode,
                    draft: "",
                    messages: [...(w.chat?.messages ?? []), userMsg, assistantMsg],
                  },
                }
              : w,
          );
        } else {
          const existingChats = updatedWindows.filter((w) => w.type === "chat");
          const chatWin: WorkspaceWindow = {
            id: resolvedChatId,
            type: "chat",
            title: `Chat ${existingChats.length + 1}${titleSuffix}`,
            freeRect: getDefaultWindowRect("chat", existingChats.length),
            gridOrder: updatedWindows.length,
            zIndex: z,
            pinned: false,
            minimized: false,
            chat: {
              territoryCode: effectiveFocusCode || undefined,
              draft: "",
              messages: [userMsg, assistantMsg],
            },
          };
          updatedWindows.push(chatWin);
        }

        let nextMeasurement = buildMeasurementFromTemporal(
          item.temporal,
          prev.activeMeasurement?.landUseLatest ?? [],
        );
        if (!nextMeasurement && item.summary?.territoryCode) {
          const localT = getTerritoryByCode(item.summary.territoryCode);
          if (localT) {
            const st = computeSeriesStats(localT.soySeries, item.summary.requestedStartYear);
            nextMeasurement = {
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

        const nextEvidence =
          (item.tables && item.tables.length > 0) || item.dashboard
            ? {
                question: item.question,
                answer: item.answer,
                tables: item.tables ?? [],
                dashboard: item.dashboard ?? null,
                isLive: Boolean(item.isLive),
              }
            : null;

        const mapHandlesCamera = Boolean(
          item.mapSpec?.show_flows || item.mapSpec?.show_deter || item.mapSpec?.metric,
        );
        let nextCmd = prev.cameraCommand;
        if (!effectiveFocusCode && !mapHandlesCamera) {
          if (effectiveSelection?.bbox) {
            nextCmd = nextCommand({ kind: "fitBounds", bbox: effectiveSelection.bbox });
          } else if (item.temporal?.focus?.bbox) {
            nextCmd = nextCommand({ kind: "fitBounds", bbox: item.temporal.focus.bbox });
          } else if (item.camera) {
            nextCmd = nextCommand({
              kind: "flyTo",
              center: item.camera.center,
              zoom: item.camera.zoom,
              bearing: item.camera.bearing,
              pitch: item.camera.pitch,
            });
          }
        }

        const recentLabel = item.territoryLabel || territoryLabel || "";
        return {
          ...prev,
          activeDrawer: opts?.closeDrawer ? null : prev.activeDrawer,
          activeMeasurement: nextMeasurement,
          latestPipelineEvidence: nextEvidence,
          highlightCodes: item.mapSpec?.highlight_codes?.length
            ? item.mapSpec.highlight_codes.map(String)
            : [],
          territorySelection: effectiveSelection ?? prev.territorySelection,
          cameraCommand: nextCmd,
          windows: updatedWindows,
          activeMobileModuleId: resolvedChatId,
          isDirty: true,
          recents: opts?.addRecent
            ? {
                ...prev.recents,
                queries: [
                  {
                    id: makeId("rq"),
                    question: item.question,
                    territoryCode: effectiveFocusCode,
                    territoryLabel: recentLabel,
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
        applyMapSpec(item.mapSpec);
      }

      if (effectiveFocusCode) {
        selectTerritory(effectiveFocusCode, {
          name:
            effectiveSelection?.name ||
            item.temporal?.focus?.name ||
            item.territoryLabel?.split(",")[0] ||
            effectiveFocusCode,
          uf: effectiveSelection?.uf || item.temporal?.uf || item.mapSpec?.uf || "",
          lon: effectiveSelection?.centroid?.[0],
          lat: effectiveSelection?.centroid?.[1],
          bioma: effectiveSelection?.bioma,
        });
      }
    },
    [applyMapSpec, nextCommand, selectTerritory],
  );

  const openHistoryItem = useCallback(
    (item: HistoryItem) => {
      openSavedItemInWorkspace(item, { closeDrawer: true });
    },
    [openSavedItemInWorkspace],
  );

  const clearAllHistory = useCallback(async () => {
    await clearHistoryStore();
    historyItemsRef.current = [];
    setState((prev) => ({ ...prev, historyItems: [] }));
    showToast("Histórico apagado");
  }, [showToast]);

  const executeLiveRequest = useCallback(
    (params: {
      chatId: string;
      assistantMsgId: string;
      question: string;
      historySnapshot: Array<{ question: string; answer: string }>;
      isFollowUp: boolean;
      restoreOnError?: ChatMessage;
    }) => {
      const { chatId, assistantMsgId, question, historySnapshot, isFollowUp, restoreOnError } = params;
      const parsed = resolveAnalyticalQuestion(question);
      const { territory, series, source, requestedStartYear } = parsed;
      const normalizedQuestion = normalizeText(question);
      const isSoyEvolutionQuery =
        /soja|mapbiomas/i.test(question) &&
        /(avanc|evolu|area|hectar|mapbiomas|desde\s*\d{4})/.test(normalizedQuestion) &&
        !/(para onde|exporta|destino|rota|fluxo|exposicao|exposic)/.test(normalizedQuestion) &&
        normalizedQuestion.includes(normalizeText(territory.name));
      const { summary: localSummary } = buildInvestigationResponse(
        territory,
        series,
        source,
        false,
        requestedStartYear,
      );
      const health = stateRef.current.pipelineHealth;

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

      const viewContext: Record<string, unknown> = {};
      if (stateRef.current.territorySelection) {
        viewContext.territory = stateRef.current.territorySelection;
      }
      if (stateRef.current.pipelineLayers.choropleth.enabled) {
        viewContext.metric = stateRef.current.pipelineLayers.choropleth.metric;
        viewContext.year = stateRef.current.pipelineLayers.choropleth.year;
      }

      const askMode = detectAskMode(question);
      const startedAtMs = Date.now();

      Promise.all([
        temporalPromise,
        askPipeline({
          question,
          mode: askMode,
          history: historySnapshot.slice(-4),
          view_context: Object.keys(viewContext).length > 0 ? viewContext : undefined,
        }).catch((err: unknown) => ({
          __error: err instanceof Error ? err.message : "Erro ao consultar os dados.",
        })),
      ]).then(([pgTemporal, askRes]) => {
        let liveSeries = series;
        let liveSource = source;
        let liveSummary = isSoyEvolutionQuery ? localSummary : undefined;

        if (pgTemporal?.temporal?.frames?.length) {
          const framesSeries = pgTemporal.temporal.frames
            .filter((f) => /^\d{4}$/.test(f.period))
            .map((f) => ({ year: Number(f.period), value: f.value }));
          if (framesSeries.length > 0) {
            liveSeries = framesSeries;
            liveSource = pgTemporal.temporal.source || "MapBiomas Coleção 11";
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
          if (restoreOnError) {
            setState((prev) => ({
              ...prev,
              windows: prev.windows.map((w) =>
                w.id === chatId && w.chat
                  ? {
                      ...w,
                      chat: {
                        ...w.chat,
                        messages: w.chat.messages.map((m) =>
                          m.id === assistantMsgId ? restoreOnError : m,
                        ),
                      },
                    }
                  : w,
              ),
            }));
            showToast(askRes.__error);
            return;
          }
          // Graceful fallback to local/PostgreSQL answer if LLM endpoint is unavailable (e.g. missing key)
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
              w.id === chatId && w.chat
                ? {
                    ...w,
                    chat: {
                      ...w.chat,
                      messages: w.chat.messages.map((m) =>
                        m.id === assistantMsgId
                          ? {
                              ...m,
                              pending: false,
                              isLive: Boolean(pgTemporal),
                              isDemo: !pgTemporal,
                              text: isSoyEvolutionQuery
                                ? fallbackBuilt.text
                                : `Não foi possível obter síntese de IA (${askRes.__error}). Exibindo referência local para ${territory.name} (${territory.uf}): ${fallbackBuilt.text}`,
                              summary: fallbackBuilt.summary,
                            }
                          : m,
                      ),
                    },
                  }
                : w,
            ),
          }));
          return;
        }

        // Update chat message with full live pipeline answer, sources, tables, dashboard
        const res = askRes as AskPipelineResponse;
        const returnedTemporal = res.temporal ?? pgTemporal?.temporal ?? null;
        const returnedDashboard = res.dashboard ?? pgTemporal?.dashboard ?? null;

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
            nextMeasurement =
              buildMeasurementFromTemporal(
                res.temporal,
                prev.activeMeasurement?.landUseLatest ?? [],
              ) ?? nextMeasurement;
          }

          return {
            ...prev,
            activeMeasurement: nextMeasurement,
            latestPipelineEvidence: {
              question,
              answer: res.answer,
              tables: res.tables ?? [],
              dashboard: returnedDashboard,
              isLive: true,
            },
            windows: prev.windows.map((w) =>
              w.id === chatId && w.chat
                ? {
                    ...w,
                    chat: {
                      ...w.chat,
                      messages: w.chat.messages.map((m) =>
                        m.id === assistantMsgId
                          ? {
                              ...m,
                              pending: false,
                              interrupted: false,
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
                              mapSpec: res.map_spec,
                              llmTraceId: res.llm_trace_id,
                              summary: liveSummary,
                              savedFromHistoryAt: undefined,
                              savedFromHistoryId: undefined,
                            }
                          : m,
                      ),
                    },
                  }
                : w,
            ),
          };
        });

        if (res.map_spec) {
          applyMapSpec(res.map_spec);
        }

        // O mapa vai ao município da resposta. A lista local só tem 12 municípios; para os outros
        // (ex.: Formosa) a pergunta ficava presa no município anterior.
        const focusCode = [res.temporal?.code, ...(res.map_spec?.highlight_codes ?? [])]
          .map((c) => (c == null ? "" : String(c)))
          .find((c) => /^\d{7}$/.test(c));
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
                  q.question === question && !q.territoryCode
                    ? { ...q, territoryCode: focusCode, territoryLabel: label }
                    : q,
                ),
              },
            }));
          }
        }
        if (focusCode && focusCode !== stateRef.current.territorySelection?.code) {
          selectTerritory(focusCode, {
            name: res.temporal?.focus?.name || focusCode,
            uf: res.temporal?.uf || "",
          });
        }

        const resolvedInfo = resolveFocusAndLabel({
          temporal: returnedTemporal,
          mapSpec: res.map_spec,
          fallbackTerritory: isSoyEvolutionQuery ? territory : null,
        });
        const finalSeconds =
          typeof res.seconds === "number"
            ? res.seconds
            : Number(((Date.now() - startedAtMs) / 1000).toFixed(1));
        persistHistoryEntry({
          id: assistantMsgId,
          question,
          normalizedQuestion: normalizeQuestion(question),
          askedAt: new Date().toISOString(),
          territoryCode: resolvedInfo.focusCode || (isSoyEvolutionQuery ? territory.code : undefined),
          territoryLabel: resolvedInfo.territoryLabel || undefined,
          territorySelection:
            resolvedInfo.territorySelection ??
            (isSoyEvolutionQuery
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
          seconds: finalSeconds,
          domain: res.domain,
          isLive: true,
          isDemo: false,
          isFollowUp,
          tables: res.tables ?? [],
          sources: res.sources ?? [],
          toolCalls: res.tool_calls ?? [],
          mapSpec: res.map_spec ?? null,
          temporal: returnedTemporal,
          dashboard: returnedDashboard,
          summary: liveSummary,
        });
      });
    },
    [applyMapSpec, persistHistoryEntry, selectTerritory, showToast],
  );

  const runAnalyticalQuestion = useCallback(
    (question: string, targetChatId?: string) => {
      const trimmed = question.trim();
      if (!trimmed) return;

      const parsed = resolveAnalyticalQuestion(trimmed);
      const { territory, series, source, isDemo, requestedStartYear } = parsed;
      const normalizedQuestion = normalizeText(trimmed);
      const isSoyEvolutionQuery =
        /soja|mapbiomas/i.test(trimmed) &&
        /(avanc|evolu|area|hectar|mapbiomas|desde\s*\d{4})/.test(normalizedQuestion) &&
        !/(para onde|exporta|destino|rota|fluxo|exposicao|exposic)/.test(normalizedQuestion) &&
        normalizedQuestion.includes(normalizeText(territory.name));
      const { text: localText, summary: localSummary } = buildInvestigationResponse(
        territory,
        series,
        source,
        isDemo,
        requestedStartYear,
      );
      const stats = computeSeriesStats(series, requestedStartYear);
      const lastYear = stats.lastObserved?.year ?? 2025;
      const health = stateRef.current.pipelineHealth;
      const shouldUseLivePipeline = health.online && !isDemo;

      const existingTargetSnapshot = targetChatId
        ? stateRef.current.windows.find((w) => w.id === targetChatId)
        : [...stateRef.current.windows]
            .filter((w) => w.type === "chat")
            .sort((a, b) => b.zIndex - a.zIndex)[0];
      const historySnapshot: Array<{ question: string; answer: string }> = [];
      if (existingTargetSnapshot?.chat?.messages) {
        const msgs = existingTargetSnapshot.chat.messages;
        for (let i = 0; i < msgs.length - 1; i++) {
          if (msgs[i].role === "user" && msgs[i + 1].role === "assistant" && !msgs[i + 1].pending && !msgs[i + 1].interrupted) {
            historySnapshot.push({ question: msgs[i].text, answer: msgs[i + 1].text });
          }
        }
      }
      const isFollowUpInChat = Boolean(targetChatId) && historySnapshot.length > 0;
      const canUseShortcut = shouldUseLivePipeline && !isFollowUpInChat;

      const dispatchFreshQuestion = () => {
        const now = new Date().toISOString();
        const userMsg: ChatMessage = {
          id: makeId("msg-u"),
          role: "user",
          text: trimmed,
          createdAt: now,
        };
        const assistantMsgId = makeId("msg-a");
        const initialAssistantMsg: ChatMessage = shouldUseLivePipeline
          ? {
              id: assistantMsgId,
              role: "assistant",
              text: "Consultando dados e leis do Ambiance…",
              createdAt: now,
              pending: true,
              isLive: true,
              summary: isSoyEvolutionQuery ? localSummary : undefined,
            }
          : {
              id: assistantMsgId,
              role: "assistant",
              text: localText,
              createdAt: now,
              isDemo: true,
              summary: localSummary,
            };

        const existingTarget = targetChatId
          ? stateRef.current.windows.find((w) => w.id === targetChatId)
          : [...stateRef.current.windows]
              .filter((w) => w.type === "chat")
              .sort((a, b) => b.zIndex - a.zIndex)[0];
        const resolvedChatId = existingTarget ? existingTarget.id : makeId("win-chat");

        setState((prev) => {
          const z = nextZIndex(prev.windows);
          let updatedWindows = [...prev.windows];

          if (existingTarget && updatedWindows.some((w) => w.id === resolvedChatId)) {
            updatedWindows = updatedWindows.map((w) =>
              w.id === resolvedChatId
                ? {
                    ...w,
                    // Pergunta pela busca: o chat reaproveitado volta para o canto direito (se não estiver
                    // fixado), para não ficar no meio cobrindo o município.
                    freeRect: !targetChatId && !w.pinned ? getDefaultWindowRect("chat", 0) : w.freeRect,
                    title:
                      w.title.split(" · ")[0] +
                      (isSoyEvolutionQuery || !shouldUseLivePipeline ? ` · ${territory.name}` : ""),
                    minimized: false,
                    zIndex: z,
                    chat: {
                      territoryCode: isSoyEvolutionQuery || !shouldUseLivePipeline ? territory.code : w.chat?.territoryCode,
                      draft: "",
                      messages: [...(w.chat?.messages ?? []), userMsg, initialAssistantMsg],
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
              freeRect: getDefaultWindowRect("chat", updatedWindows.filter((w) => w.type === "chat").length),
              gridOrder: updatedWindows.length,
              zIndex: z,
              pinned: false,
              minimized: false,
              chat: {
                territoryCode: isSoyEvolutionQuery || !shouldUseLivePipeline ? territory.code : undefined,
                draft: "",
                messages: [userMsg, initialAssistantMsg],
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
            windows: updatedWindows,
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
            question: trimmed,
            normalizedQuestion: normalizeQuestion(trimmed),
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
            isFollowUp: isFollowUpInChat,
            summary: localSummary,
          });
          return;
        }

        executeLiveRequest({
          chatId: resolvedChatId,
          assistantMsgId,
          question: trimmed,
          historySnapshot,
          isFollowUp: isFollowUpInChat,
        });
      };

      const tryServeFromHistory = () => {
        const matched = findRecentHistoryMatch(
          historyItemsRef.current,
          trimmed,
          HISTORY_SHORTCUT_DAYS,
        );
        if (!matched) return false;
        openSavedItemInWorkspace(
          { ...matched, question: trimmed },
          { targetChatId, addRecent: true },
        );
        return true;
      };

      if (canUseShortcut) {
        if (historyLoadedRef.current) {
          if (tryServeFromHistory()) return;
        } else {
          void historyReadyRef.current.then(() => {
            if (tryServeFromHistory()) return;
            dispatchFreshQuestion();
          });
          return;
        }
      }

      dispatchFreshQuestion();
    },
    [executeLiveRequest, nextCommand, openSavedItemInWorkspace, persistHistoryEntry],
  );

  const refreshChatMessage = useCallback(
    (chatId: string, messageId: string, question: string) => {
      const trimmed = question.trim();
      if (!trimmed) return;
      const win = stateRef.current.windows.find((w) => w.id === chatId);
      const prevMsg = win?.chat?.messages.find((m) => m.id === messageId);
      if (!win || !prevMsg || prevMsg.pending) return;

      const backupMsg: ChatMessage = { ...prevMsg };
      setState((prev) => ({
        ...prev,
        windows: prev.windows.map((w) =>
          w.id === chatId && w.chat
            ? {
                ...w,
                chat: {
                  ...w.chat,
                  messages: w.chat.messages.map((m) =>
                    m.id === messageId
                      ? {
                          ...m,
                          pending: true,
                          interrupted: false,
                          text: "Consultando dados e leis do Ambiance…",
                          savedFromHistoryAt: undefined,
                          savedFromHistoryId: undefined,
                        }
                      : m,
                  ),
                },
              }
            : w,
        ),
      }));

      executeLiveRequest({
        chatId,
        assistantMsgId: messageId,
        question: trimmed,
        historySnapshot: [],
        isFollowUp: false,
        restoreOnError: backupMsg,
      });
    },
    [executeLiveRequest],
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
      if (!prev.activeMeasurement) return prev;
      const nextEnabled = mode ? true : !prev.layers.mapbiomasRaster;
      return {
        ...prev,
        layers: {
          ...prev.layers,
          mapbiomasRaster: nextEnabled,
          mapbiomasRasterMode: mode ?? prev.layers.mapbiomasRasterMode,
        },
        isDirty: true,
      };
    });
  }, []);

  const setRasterStatus = useCallback((rasterStatus: { loading: boolean; error: string | null }) => {
    setState((prev) => ({ ...prev, rasterStatus }));
  }, []);

  const openChat = useCallback(() => {
    const newId = makeId("win-chat");
    setState((prev) => {
      const chatCount = prev.windows.filter((w) => w.type === "chat").length;
      const win: WorkspaceWindow = {
        id: newId,
        type: "chat",
        title: `Chat ${chatCount + 1}`,
        freeRect: getDefaultWindowRect("chat", prev.windows.filter((w) => w.type === "chat").length),
        gridOrder: prev.windows.length,
        zIndex: nextZIndex(prev.windows),
        pinned: false,
        minimized: false,
        chat: {
          territoryCode: prev.territorySelection?.code,
          draft: "",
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
    return newId;
  }, []);

  const openNote = useCallback((initialFinding?: NoteFinding) => {
    const newId = makeId("win-note");
    setState((prev) => {
      const noteCount = prev.windows.filter((w) => w.type === "note").length;
      const win: WorkspaceWindow = {
        id: newId,
        type: "note",
        title: `Nota ${noteCount + 1}`,
        freeRect: getDefaultWindowRect("note", prev.windows.filter((w) => w.type === "note").length),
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
        windows: [...prev.windows, win],
        activeMobileModuleId: newId,
        isDirty: true,
      };
    });
    return newId;
  }, []);

  const openDashboard = useCallback((preferredTab?: "chart" | "table" | "pipeline") => {
    let targetId = makeId("win-dash");
    setState((prev) => {
      const existing = prev.windows.find((w) => w.type === "dashboard");
      if (existing) {
        targetId = existing.id;
        return {
          ...prev,
          windows: prev.windows.map((w) =>
            w.id === existing.id
              ? {
                  ...w,
                  minimized: false,
                  zIndex: nextZIndex(prev.windows),
                  dashboard: {
                    activeTab: preferredTab ?? w.dashboard?.activeTab ?? "chart",
                  },
                }
              : w,
          ),
          activeMobileModuleId: existing.id,
          isDirty: true,
        };
      }
      const win: WorkspaceWindow = {
        id: targetId,
        type: "dashboard",
        title: prev.activeMeasurement
          ? `Dashboard · ${prev.activeMeasurement.territoryName}`
          : prev.latestPipelineEvidence?.dashboard?.title
            ? `Dashboard · ${prev.latestPipelineEvidence.dashboard.title}`
            : "Dashboard · Evolução anual",
        freeRect: getDefaultWindowRect("dashboard", prev.windows.filter((w) => w.type === "dashboard").length),
        gridOrder: prev.windows.length,
        zIndex: nextZIndex(prev.windows),
        pinned: false,
        minimized: false,
        dashboard: {
          activeTab:
            preferredTab ??
            (!prev.activeMeasurement && prev.latestPipelineEvidence ? "pipeline" : "chart"),
        },
      };
      return {
        ...prev,
        windows: [...prev.windows, win],
        activeMobileModuleId: targetId,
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
          w.id === id ? { ...w, zIndex: z, minimized: false } : w,
        ),
        activeMobileModuleId: id,
      };
    });
  }, []);

  const closeWindow = useCallback((id: string) => {
    setState((prev) => {
      const remaining = prev.windows.filter((w) => w.id !== id);
      const nextMobile =
        prev.activeMobileModuleId === id
          ? remaining[remaining.length - 1]?.id ?? null
          : prev.activeMobileModuleId;
      return {
        ...prev,
        windows: remaining,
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
      const z = nextZIndex(prev.windows);
      return {
        ...prev,
        windows: prev.windows.map((w) =>
          w.id === id ? { ...w, minimized: !w.minimized, zIndex: w.minimized ? z : w.zIndex } : w,
        ),
        isDirty: true,
      };
    });
  }, []);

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
            windows: prev.windows.map((w) =>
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
          windows: [...prev.windows, newNote],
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
            : `Investigação ${prev.investigations.length + 1}`;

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
      showToast("Investigação salva localmente");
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
      const clampedWindows = snap.windows.map((w) => ({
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
        activeMobileModuleId: clampedWindows[0]?.id ?? null,
        activeInvestigationId: inv.id,
        isDirty: false,
      }));

      // Rehydrate saved live pipeline layers when online
      if (snap.pipelineConfig && stateRef.current.pipelineHealth.online) {
        const pc = snap.pipelineConfig;
        if (pc.choropleth?.enabled) void loadChoroplethLayer(pc.choropleth);
        if (pc.flows?.enabled) void loadFlowsLayer(pc.flows);
        if (pc.deter?.enabled) void loadDeterLayer(pc.deter);
        if (pc.recentFires?.enabled) void loadRecentFiresLayer(pc.recentFires);
        if (pc.facilities?.enabled) void loadFacilitiesLayer(pc.facilities);
      }

      showToast("Investigação restaurada");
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
      activeMobileModuleId: null,
      activeInvestigationId: null,
      isDirty: false,
    }));
    showToast("Nova investigação iniciada");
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
      showToast("Investigação duplicada");
    },
    [showToast],
  );

  const exportHistoryJson = useCallback(() => {
    const items = historyItemsRef.current;
    const payload = buildHistoryExport(items);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const datePart = new Date().toISOString().slice(0, 10);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ambiance-historico-${datePart}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Histórico baixado");
  }, [showToast]);

  const importHistoryJson = useCallback(
    async (
      rawText: string,
    ): Promise<{ ok: boolean; error?: string; added?: number; skipped?: number }> => {
      const parsed = parseHistoryExport(rawText);
      if (!parsed.ok) {
        showToast(parsed.error);
        return { ok: false, error: parsed.error };
      }
      const res = await mergeHistoryItems(parsed.items);
      historyItemsRef.current = res.items;
      setState((prev) => ({ ...prev, historyItems: res.items }));
      if (res.added > 0) {
        showToast(
          res.added === 1 ? "1 pergunta carregada" : `${res.added} perguntas carregadas`,
        );
      } else {
        showToast("Histórico já está atualizado");
      }
      return { ok: true, added: res.added, skipped: res.skipped };
    },
    [showToast],
  );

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
      stepZoom,
      resetNorth,
      selectTerritory,
      runAnalyticalQuestion,
      refreshChatMessage,
      selectMeasurementYear,
      setLayerSetting,
      toggleMapbiomasRaster,
      setRasterStatus,
      setSelectedAlert,
      setHighlightCodes,
      loadChoroplethLayer,
      loadFlowsLayer,
      loadDeterLayer,
      loadRecentFiresLayer,
      loadFacilitiesLayer,
      loadLiveTemporalMetric,
      openChat,
      openNote,
      openDashboard,
      focusWindow,
      closeWindow,
      togglePin,
      toggleMinimize,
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
      openHistoryItem,
      clearAllHistory,
      exportHistoryJson,
      importHistoryJson,
      showToast,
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
      stepZoom,
      resetNorth,
      selectTerritory,
      runAnalyticalQuestion,
      refreshChatMessage,
      selectMeasurementYear,
      setLayerSetting,
      toggleMapbiomasRaster,
      setRasterStatus,
      setSelectedAlert,
      setHighlightCodes,
      loadChoroplethLayer,
      loadFlowsLayer,
      loadDeterLayer,
      loadRecentFiresLayer,
      loadFacilitiesLayer,
      loadLiveTemporalMetric,
      openChat,
      openNote,
      openDashboard,
      focusWindow,
      closeWindow,
      togglePin,
      toggleMinimize,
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
      openHistoryItem,
      clearAllHistory,
      exportHistoryJson,
      importHistoryJson,
      showToast,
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
