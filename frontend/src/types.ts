export type DrawerTab = "map" | "investigations" | "history" | "recents" | null;
export type LayoutMode = "free" | "grid";
export type WindowType = "chat" | "note" | "dashboard" | "evolution";
export type RasterMode = "soy" | "all";
export type SelectionToolGranularity = "municipality" | "state";

export interface SelectedTerritoryItem {
  kind: SelectionToolGranularity;
  code: string;
  name: string;
  uf: string;
  bbox?: [number, number, number, number];
  centroid?: [number, number];
}

export interface TerritorySummaryItem {
  kind: SelectionToolGranularity;
  code: string;
  name: string;
  uf: string;
  uf_nome?: string;
  regiao?: string;
  bioma?: string;
  area_km2?: number | null;
  municipality_count?: number;
  metrics: Record<string, number | null>;
  metric_years: Record<string, number>;
}

export interface TerritorySummarySeriesPoint {
  ano: number;
  [metric: string]: number | null;
}

export interface TerritorySummaryResponse {
  scope_label: string;
  start_year: number;
  end_year: number;
  items: TerritorySummaryItem[];
  series: TerritorySummarySeriesPoint[];
  deter_recent: Array<{ ano: number; alertas: number; area_km2: number }>;
  sources: Record<string, AgroMetricMeta>;
}

export interface SeriesPoint {
  year: number;
  value: number | null;
  byBiome?: Record<string, number> | null;
}

export interface LandUseItem {
  classId: string;
  label: string;
  color: string;
  areaHa: number;
}

export interface TerritoryData {
  code: string;
  name: string;
  uf: string;
  ufName: string;
  biomes: string[];
  centroid: [number, number];
  bbox: [number, number, number, number];
  geometry: GeoJSON.Geometry;
  soySeries: SeriesPoint[];
  landUseLatest: LandUseItem[];
  source: string;
  isDemo: boolean;
}

export interface CameraState {
  center: [number, number];
  zoom: number;
  bearing: number;
  pitch: number;
}

export interface CameraCommand {
  seq: number;
  kind: "flyTo" | "fitBounds" | "jumpTo";
  center?: [number, number];
  zoom?: number;
  bearing?: number;
  pitch?: number;
  bbox?: [number, number, number, number];
}

export interface TerritorySelection {
  code: string;
  name: string;
  uf: string;
  bbox?: [number, number, number, number];
  centroid?: [number, number];
  bioma?: string;
}

export interface ActiveMeasurement {
  territoryCode: string;
  territoryName: string;
  uf: string;
  metricId: string;
  metricLabel: string;
  unit: string;
  source: string;
  isDemo: boolean;
  requestedStartYear: number;
  series: SeriesPoint[];
  selectedYear: number;
  landUseLatest: LandUseItem[];
}

export interface LayerSettings {
  satellite: boolean;
  labels: boolean;
  ufBorders: boolean;
  municipalityBorders?: boolean;
  municipalitySelection: boolean;
  measurementChoropleth: boolean;
  mapbiomasRaster: boolean;
  mapbiomasRasterMode: RasterMode;
  mapbiomasOpacity: number;
  /** Grossura dos cilindros do DETER (multiplica o tamanho da célula; 1 = automático). */
  deterColumnScale?: number;
  mapbiomasRasterYear?: number;
  mapbiomasRasterClasses?: number[];
}

export interface WindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ChatMetricsSummary {
  territoryCode: string;
  territoryLabel: string;
  source: string;
  isDemo: boolean;
  requestedStartYear: number;
  firstObservedYear: number;
  firstObservedValue: number;
  lastObservedYear: number;
  lastObservedValue: number;
  deltaHa: number;
  deltaPct: number | null;
  missingRequestedStart: boolean;
  gapYears: number[];
  periodLabel: string;
}

/* ===== Live Ambiance Backend Pipeline Types ===== */

export interface PipelineHealth {
  online: boolean;
  agroPostgres: boolean;
  analytics: boolean;
  voice: boolean;
  tts: boolean;
}

export interface AgroMetricMeta {
  label: string;
  unit: string;
  source?: string;
  palette?: string;
  caveat?: string;
  years?: number[];
}

export interface AgroMetaResponse {
  metrics: Record<string, AgroMetricMeta>;
  ufs: string[];
  biomes: string[];
  metric_years?: Record<string, number[]>;
  flow_years?: number[];
  alert_years?: number[];
  default_year?: number;
}

export interface MunicipalitySearchHit {
  code: string;
  municipio: string;
  uf: string;
  bioma?: string;
  lat: number;
  lon: number;
}

export interface ChoroplethResponse {
  metric: string;
  grain: string;
  meta: AgroMetricMeta;
  year: number;
  uf?: string | null;
  bioma?: string | null;
  count: number;
  total: number;
  max: number;
  p95: number;
  bbox?: [number, number, number, number] | null;
  values: Record<string, number>;
  top?: Array<{ code: string; name: string; uf: string; value: number }>;
}

export interface FlowArc {
  origin_code: string;
  origin_uf: string;
  origin_name: string;
  target_id: string;
  target_name: string;
  source: [number, number];
  target: [number, number];
  volume_t: number;
  exposicao_ha?: number;
}

export interface FlowsResponse {
  product: "soja" | "bovinos";
  year: number;
  count: number;
  total: number;
  arcs: FlowArc[];
}

export interface DeterPoint {
  bioma: string;
  view_date: string;
  classname: string;
  code: string;
  municipio: string;
  uf: string;
  area_km2: number;
  lat: number;
  lon: number;
}

export interface DeterResponse {
  year: number;
  total_alerts: number;
  area_total_km2: number;
  returned: number;
  points: DeterPoint[];
}

export interface RecentFirePoint {
  lon: number;
  lat: number;
  detected_at: string;
  satellite: string;
  code?: string | null;
  uf?: string | null;
  municipality?: string | null;
}

export interface RecentFiresResponse {
  hours: number;
  total: number;
  returned: number;
  source: string;
  latest_detection?: string | null;
  points: RecentFirePoint[];
}

export interface FacilityPoint {
  cadeia: string;
  empresa: string;
  tipo: string;
  nivel_inspecao?: string;
  status?: string;
  capacidade_valor?: number | null;
  capacidade_unidade?: string | null;
  code: string;
  municipio: string;
  uf: string;
  lat: number;
  lon: number;
}

export interface FacilitiesResponse {
  chain: string;
  total: number;
  returned: number;
  points: FacilityPoint[];
}

export interface LawSource {
  label?: string;
  title: string;
  artigo?: string | null;
  parte?: string | null;
  excerpt?: string;
  url?: string;
  score?: number;
}

export interface PipelineTable {
  label?: string;
  purpose?: string;
  source?: string;
  unit?: string;
  columns: string[];
  rows: Array<Record<string, unknown>>;
}

export interface ToolCallInfo {
  label?: string;
  name: string;
  summary?: string;
  ok?: boolean;
  rows?: number;
  seconds?: number;
}

export interface DashboardWidget {
  id: string;
  kind?: "kpi" | "line" | "bar" | "area" | "progress" | "table" | "pie" | "donut" | "gauge" | "waterfall";
  type?: "kpi" | "line" | "bar" | "area" | "table";
  title: string;
  unit?: string;
  source?: string;
  dataset_id?: string;
  x?: string;
  y?: string[];
  color?: string | null;
  orientation?: "v" | "h";
  sort_by?: string | null;
  ascending?: boolean;
  top_n?: number | null;
  column?: string | null;
  agg?: string;
  value?: number | string | null;
  formatted?: string;
  subtitle?: string;
}

export interface StudioDashboard {
  title: string;
  widgets: DashboardWidget[];
  tables?: PipelineTable[];
  datasets?: Record<string, Array<Record<string, unknown>>>;
}

export interface TemporalFrame {
  period: string;
  value: number | null;
  coverage_through?: string;
  areas?: { code: string; name: string; value: number }[];
  cells?: { position: [number, number]; value: number | null }[];
  arcs?: FlowArc[];
}

export interface TemporalResponse {
  metric: string;
  label: string;
  unit: string;
  source: string;
  scope: string;
  uf?: string;
  code?: string;
  bioma?: string;
  classes?: number[];
  focus?: { name: string; bbox?: [number, number, number, number] | null } | null;
  frames: TemporalFrame[];
  facts: Array<{ id: string; period: string; title: string; value: number; change_pct?: number }>;
  grain?: "state" | "municipality";
  mode?: "areas" | "arcs" | "cells";
  max?: number;
  grid_degrees?: number | null;
}

export interface TemporalQuery {
  metric: string;
  start_year: number;
  end_year: number;
  frequency?: "annual" | "monthly";
  start_month?: number;
  end_month?: number;
  uf?: string;
  bioma?: string;
  code?: string;
  classes?: number[];
  include_dashboard?: boolean;
}

export interface EvolutionConfig extends TemporalQuery {
  territoryName?: string;
  showTable: boolean;
}

export interface EvolutionResult {
  windowId: string;
  temporal: TemporalResponse;
  dashboard: StudioDashboard | null;
  index: number;
  visible: boolean;
}

export interface GeneratedReportPayload {
  title: string;
  scope_label: string;
  start_year: number;
  end_year: number;
  focus_metric: string;
  summary: TerritorySummaryResponse;
  markdown: string;
}

export interface ThinkingStepItem {
  text: string;
  code?: string;
  language?: string;
}

export interface ThinkingStep {
  id: string;
  icon?: "search" | "database" | "lightbulb" | "book" | "map" | "file" | "target";
  title: string;
  items: ThinkingStepItem[];
}

export interface AskPipelineResponse {
  answer: string;
  /** true quando a IA falhou e a resposta veio do texto de reserva (não entra no histórico). */
  used_fallback_answer?: boolean;
  thinking?: boolean;
  thinking_steps?: ThinkingStep[];
  temporal?: TemporalResponse | null;
  dashboard?: StudioDashboard | null;
  report?: GeneratedReportPayload | null;
  domain?: string;
  seconds?: number;
  llm_calls?: number;
  total_tokens?: number;
  llm_trace_id?: string | null;
  tool_calls?: ToolCallInfo[];
  tables?: PipelineTable[];
  map_spec?: {
    metric?: string;
    year?: number;
    uf?: string;
    bioma?: string;
    highlight_codes?: string[];
    show_flows?: boolean;
    flow_product?: "soja" | "bovinos";
    /** Ano das rotas quando o `year` do mapa passa do último ano da Trase. */
    flow_year?: number;
    show_deter?: boolean;
    deter_year?: number;
    deter_mode?: "points" | "hex";
    view_3d?: boolean;
    basemap?: string;
    show_facilities?: boolean;
    facilities_chain?: "soja" | "bovinos";
    show_recent_fires?: boolean;
    fire_hours?: 1 | 6 | 24;
    municipality_code?: string;
    mapbiomas_mode?: boolean;
    mapbiomas_year?: number;
    mapbiomas_classes?: number[];
  } | null;
  sources?: LawSource[];
  error?: string;
}

export interface SatelliteComparisonResponse {
  date: string;
  window_days: number;
  scenes: {
    before: { id: string; date: string; cloud?: number; source?: string } | null;
    after: { id: string; date: string; cloud?: number; source?: string } | null;
  };
  radar_catalog: string;
}

export interface LlmTrackerResponse {
  events: Array<{
    ts?: string;
    stage?: string;
    route?: string;
    model?: string;
    duration_ms?: number;
    total_tokens?: number;
    ok?: boolean;
  }>;
  summary: {
    total_traces?: number;
    total_llm_calls?: number;
    total_tokens?: number;
    avg_duration_ms?: number;
    errors?: number;
  };
}

export interface MethodologyMetric {
  label?: string;
  source?: string;
  caveat?: string;
  meaning?: string;
  url?: string;
}

export interface MethodologyResponse {
  metrics?: Record<string, MethodologyMetric>;
  sources?:
    | Array<{
        id?: string;
        name?: string;
        label?: string;
        scope?: string;
        caveat?: string;
        url?: string;
      }>
    | Record<string, MethodologyMetric>;
  notes?: string[];
}

export interface PipelineLayersState {
  choropleth: {
    enabled: boolean;
    metric: string;
    year: number;
    uf: string;
    bioma: string;
    code?: string;
    strictYear?: boolean;
    data: ChoroplethResponse | null;
    loading: boolean;
    error: string | null;
  };
  flows: {
    enabled: boolean;
    product: "soja" | "bovinos";
    year: number;
    uf: string;
    origin: string;
    strictYear?: boolean;
    bioma?: string;
    data: FlowsResponse | null;
    loading: boolean;
    error: string | null;
  };
  deter: {
    enabled: boolean;
    year: number;
    uf: string;
    bioma: string;
    /** "hex": alertas agrupados em hexágonos (colunas elevadas no 3D). */
    mode: "points" | "hex";
    code?: string;
    strictYear?: boolean;
    data: DeterResponse | null;
    loading: boolean;
    error: string | null;
  };
  recentFires: {
    enabled: boolean;
    hours: 1 | 6 | 24;
    uf: string;
    code?: string;
    data: RecentFiresResponse | null;
    loading: boolean;
    error: string | null;
  };
  facilities: {
    enabled: boolean;
    chain: "soja" | "bovinos";
    uf: string;
    code?: string;
    bioma?: string;
    data: FacilitiesResponse | null;
    loading: boolean;
    error: string | null;
  };
}

export type PipelineLayerConfig<K extends keyof PipelineLayersState> =
  Omit<PipelineLayersState[K], "data" | "loading" | "error">;

export interface ChatAttachmentItem {
  id: string;
  name: string;
  size: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: string;
  isDemo?: boolean;
  isLive?: boolean;
  pending?: boolean;
  interrupted?: boolean;
  seconds?: number;
  domain?: string;
  summary?: ChatMetricsSummary;
  sources?: LawSource[];
  tables?: PipelineTable[];
  toolCalls?: ToolCallInfo[];
  dashboard?: StudioDashboard | null;
  temporal?: TemporalResponse | null;
  report?: GeneratedReportPayload | null;
  mapSpec?: AskPipelineResponse["map_spec"];
  llmTraceId?: string | null;
  attachedTerritoryLabels?: string[];
  activePlugins?: string[];
  attachments?: ChatAttachmentItem[];
  thinkingUsed?: boolean;
  thinkingSteps?: ThinkingStep[];
  savedFromHistoryAt?: string;
  savedFromHistoryId?: string;
}

export interface HistoryItem {
  id: string;
  question: string;
  normalizedQuestion: string;
  askedAt: string;
  territoryCode?: string;
  territoryLabel?: string;
  territorySelection?: TerritorySelection | null;
  camera?: CameraState | null;
  answer: string;
  seconds?: number;
  domain?: string;
  isDemo?: boolean;
  isLive?: boolean;
  isFollowUp?: boolean;
  tables?: PipelineTable[];
  sources?: LawSource[];
  toolCalls?: ToolCallInfo[];
  mapSpec?: AskPipelineResponse["map_spec"];
  temporal?: TemporalResponse | null;
  dashboard?: StudioDashboard | null;
  summary?: ChatMetricsSummary;
}

export interface NoteFinding {
  id: string;
  territory: string;
  year: number | null;
  valueHa: number | null;
  periodLabel: string;
  source: string;
  isDemo: boolean;
  createdAt: string;
}

export interface ChatPayload {
  messages: ChatMessage[];
  draft: string;
  territoryCode?: string;
  attachedTerritories?: SelectedTerritoryItem[];
  hasUnreadReply?: boolean;
  lastCompletedAt?: number;
}

export interface SavedChatThread {
  id: string;
  title: string;
  updatedAt: string;
  messages: ChatMessage[];
  territoryCode?: string;
}

export interface NotePayload {
  content: string;
  findings: NoteFinding[];
}

export interface DashboardPayload {
  activeTab: "chart" | "table" | "pipeline";
  evidence?: { dashboard?: StudioDashboard | null; tables?: PipelineTable[] };
  sourceChatId?: string;
}

export interface WorkspaceWindow {
  id: string;
  type: WindowType;
  title: string;
  freeRect: WindowRect;
  gridOrder: number;
  zIndex: number;
  pinned: boolean;
  minimized: boolean;
  maximized?: boolean;
  historyOnly?: boolean;
  chat?: ChatPayload;
  note?: NotePayload;
  dashboard?: DashboardPayload;
  evolutionConfig?: EvolutionConfig;
}

export interface InvestigationSnapshot {
  camera: CameraState;
  territorySelection: TerritorySelection | null;
  activeMeasurement: ActiveMeasurement | null;
  layers: LayerSettings;
  highlightCodes?: string[];
  pipelineConfig?: { [K in keyof PipelineLayersState]?: Partial<PipelineLayerConfig<K>> };
  windows: WorkspaceWindow[];
  layoutMode: LayoutMode;
  gridSplitWidth: number;
  dashboardExpanded: boolean;
}

export interface SavedInvestigation {
  id: string;
  title: string;
  territoryLabel: string;
  periodLabel: string;
  updatedAt: string;
  isDemo: boolean;
  snapshot: InvestigationSnapshot;
}

export interface RecentTerritory {
  code: string;
  name: string;
  uf: string;
  viewedAt: string;
}

export interface RecentQuery {
  id: string;
  question: string;
  territoryCode: string;
  territoryLabel: string;
  askedAt: string;
  isDemo: boolean;
}

export interface PersistedSession {
  windows: WorkspaceWindow[];
  camera: CameraState;
  territorySelection: TerritorySelection | null;
  activeMeasurement: ActiveMeasurement | null;
  highlightCodes?: string[];
  pipelineConfig?: InvestigationSnapshot["pipelineConfig"];
  activeMobileModuleId?: string | null;
  layoutMode?: LayoutMode;
  latestPipelineEvidence?: {
    question: string;
    answer: string;
    tables: PipelineTable[];
    dashboard: StudioDashboard | null;
    isLive: boolean;
  } | null;
  savedAt: string;
}

export interface PersistedStorage {
  version: 1;
  investigations: SavedInvestigation[];
  recents: {
    territories: RecentTerritory[];
    queries: RecentQuery[];
  };
  session?: PersistedSession;
}
