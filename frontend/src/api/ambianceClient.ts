import type {
  AgroMetaResponse,
  AskPipelineResponse,
  ChoroplethResponse,
  DeterResponse,
  FacilitiesResponse,
  FlowsResponse,
  MethodologyResponse,
  MunicipalitySearchHit,
  PipelineHealth,
  PipelineTable,
  RecentFiresResponse,
  SatelliteComparisonResponse,
  TemporalResponse,
  TemporalQuery,
  TerritorySummaryItem,
  TerritorySummaryResponse,
  TerritorySummarySeriesPoint,
} from "../types";

async function jsonFetch<T>(url: string, init?: RequestInit, timeoutMs = 15000): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const external = init?.signal;
  if (external) {
    external.addEventListener("abort", () => controller.abort(), { once: true });
  }
  try {
    const res = await fetch(url, {
      ...init,
      credentials: "include",
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      const msg =
        (parsed && typeof parsed === "object" && "error" in parsed && typeof (parsed as { error?: unknown }).error === "string"
          ? (parsed as { error: string }).error
          : null) || `HTTP ${res.status}`;
      throw new Error(msg);
    }
    return parsed as T;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchHealth(): Promise<PipelineHealth> {
  try {
    const raw = await jsonFetch<{
      ok?: boolean;
      agro_postgres_available?: boolean;
      analytics_available?: boolean;
      voice_available?: boolean;
      tts_available?: boolean;
    }>("/api/health", undefined, 15000);
    return {
      online: Boolean(raw.ok),
      agroPostgres: Boolean(raw.agro_postgres_available),
      analytics: Boolean(raw.analytics_available),
      voice: Boolean(raw.voice_available),
      tts: Boolean(raw.tts_available),
    };
  } catch {
    return {
      online: false,
      agroPostgres: false,
      analytics: false,
      voice: false,
      tts: false,
    };
  }
}

let cachedMeta: AgroMetaResponse | null = null;
export async function fetchMeta(): Promise<AgroMetaResponse> {
  if (cachedMeta) return cachedMeta;
  cachedMeta = await jsonFetch<AgroMetaResponse>("/api/agro/meta", undefined, 10000);
  return cachedMeta;
}

let cachedGeoJsonPromise: Promise<GeoJSON.FeatureCollection> | null = null;
export function fetchBrazilGeoJson(): Promise<GeoJSON.FeatureCollection> {
  if (!cachedGeoJsonPromise) {
    cachedGeoJsonPromise = jsonFetch<GeoJSON.FeatureCollection>("/api/agro/geojson", undefined, 20000).catch(
      (err) => {
        cachedGeoJsonPromise = null;
        throw err;
      },
    );
  }
  return cachedGeoJsonPromise;
}

export function fetchTerritoryNames(signal: AbortSignal): Promise<{
  municipalities: Record<string, [name: string, uf: string]>;
  states: Record<string, string>;
}> {
  return jsonFetch("/api/agro/territory-names", { signal }, 10000);
}

export async function searchMunicipalitiesApi(
  q: string,
  signal?: AbortSignal,
  uf?: string,
): Promise<MunicipalitySearchHit[]> {
  const qs = new URLSearchParams({ q });
  if (uf) qs.set("uf", uf);
  const data = await jsonFetch<{ results?: MunicipalitySearchHit[] }>(
    `/api/agro/search?${qs.toString()}`,
    { signal },
    8000,
  );
  return data.results ?? [];
}

export async function fetchMunicipalityProfile(code: string, year?: number) {
  const qs = new URLSearchParams({ code });
  if (year) qs.set("year", String(year));
  else qs.set("profile", "territory");
  return jsonFetch<{ municipality: Record<string, unknown> }>(
    `/api/agro/municipality?${qs.toString()}`,
    undefined,
    10000,
  );
}

export function fetchChoropleth(params: {
  metric: string;
  year: number;
  uf?: string;
  bioma?: string;
  grain?: "municipality" | "state";
  code?: string;
  strictYear?: boolean;
}): Promise<ChoroplethResponse> {
  const qs = new URLSearchParams({
    metric: params.metric,
    year: String(params.year),
    grain: params.grain ?? "municipality",
  });
  if (params.uf) qs.set("uf", params.uf);
  if (params.bioma) qs.set("bioma", params.bioma);
  if (params.code) qs.set("codes", params.code);
  if (params.strictYear) qs.set("strict_year", "1");
  return jsonFetch<ChoroplethResponse>(`/api/agro/choropleth?${qs.toString()}`, undefined, 15000);
}

export function fetchFlows(params: {
  product: "soja" | "bovinos";
  year: number;
  uf?: string;
  bioma?: string;
  origin?: string;
  limit?: number;
  strictYear?: boolean;
}): Promise<FlowsResponse> {
  const qs = new URLSearchParams({
    product: params.product,
    year: String(params.year),
    limit: String(params.limit ?? 180),
  });
  if (params.uf) qs.set("uf", params.uf);
  if (params.bioma) qs.set("bioma", params.bioma);
  if (params.origin) qs.set("origin", params.origin);
  if (params.strictYear) qs.set("strict_year", "1");
  return jsonFetch<FlowsResponse>(`/api/agro/flows?${qs.toString()}`, undefined, 15000);
}

export function fetchDeterAlerts(params: {
  year: number;
  uf?: string;
  bioma?: string;
  code?: string;
  limit?: number;
  strictYear?: boolean;
}): Promise<DeterResponse> {
  const qs = new URLSearchParams({
    year: String(params.year),
    limit: String(params.limit ?? 4000),
  });
  if (params.uf) qs.set("uf", params.uf);
  if (params.bioma) qs.set("bioma", params.bioma);
  if (params.code) qs.set("code", params.code);
  if (params.strictYear) qs.set("strict_year", "1");
  return jsonFetch<DeterResponse>(`/api/agro/deter?${qs.toString()}`, undefined, 15000);
}

export function fetchRecentFires(params: {
  hours: 1 | 6 | 24;
  uf?: string;
  code?: string;
}): Promise<RecentFiresResponse> {
  const qs = new URLSearchParams({ hours: String(params.hours) });
  if (params.uf) qs.set("uf", params.uf);
  if (params.code) qs.set("code", params.code);
  return jsonFetch<RecentFiresResponse>(`/api/agro/focos-recentes?${qs.toString()}`, undefined, 20000);
}

export function fetchFacilities(params: {
  chain: "soja" | "bovinos";
  uf?: string;
  bioma?: string;
  limit?: number;
  code?: string;
}): Promise<FacilitiesResponse> {
  const qs = new URLSearchParams({
    chain: params.chain,
    limit: String(params.limit ?? 4000),
  });
  if (params.uf) qs.set("uf", params.uf);
  if (params.bioma) qs.set("bioma", params.bioma);
  if (params.code) qs.set("code", params.code);
  return jsonFetch<FacilitiesResponse>(`/api/agro/facilities?${qs.toString()}`, undefined, 15000);
}

export function fetchTemporal(
  body: TemporalQuery,
  signal?: AbortSignal,
): Promise<{ temporal: TemporalResponse; dashboard: AskPipelineResponse["dashboard"] }> {
  return jsonFetch("/api/agro/temporal", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }, 35000);
}

async function buildFallbackSummary(
  body: { codes?: string[]; ufs?: string[]; start_year?: number; end_year?: number },
  signal?: AbortSignal,
): Promise<TerritorySummaryResponse> {
  const startYear = body.start_year ?? 2015;
  const endYear = body.end_year ?? 2025;
  const codes = (body.codes ?? []).slice(0, 15);
  const ufs = (body.ufs ?? []).slice(0, 10);
  const items: TerritorySummaryItem[] = [];
  const seriesByYear = new Map<number, TerritorySummarySeriesPoint>();

  if (codes.length > 0) {
    const profiles = await Promise.allSettled(
      codes.map((code) => fetchMunicipalityProfile(code, endYear)),
    );
    for (const res of profiles) {
      if (res.status !== "fulfilled") continue;
      const raw = res.value as {
        municipality?: Record<string, unknown>;
        snapshot?: Record<string, unknown>;
        series?: Array<Record<string, unknown>>;
      };
      const m = raw.municipality ?? {};
      const snap = raw.snapshot ?? {};
      const code = String(m.code ?? "");
      const name = String(m.municipio ?? code);
      const uf = String(m.uf ?? "");
      const metrics: Record<string, number | null> = {};
      const metricYears: Record<string, number> = {};
      const snapYear = Number(snap.ano ?? endYear);
      for (const [k, v] of Object.entries(snap)) {
        if (typeof v === "number" && k !== "ano") {
          metrics[k] = v;
          metricYears[k] = snapYear;
        }
      }
      items.push({
        kind: "municipality",
        code,
        name,
        uf,
        uf_nome: typeof m.uf_nome === "string" ? m.uf_nome : undefined,
        regiao: typeof m.regiao === "string" ? m.regiao : undefined,
        bioma: typeof m.bioma === "string" ? m.bioma : undefined,
        metrics,
        metric_years: metricYears,
      });
      for (const row of raw.series ?? []) {
        const ano = Number(row.ano);
        if (!Number.isFinite(ano) || ano < startYear || ano > endYear) continue;
        const acc = seriesByYear.get(ano) ?? { ano };
        for (const [k, v] of Object.entries(row)) {
          if (k === "ano" || typeof v !== "number") continue;
          acc[k] = (Number(acc[k] ?? 0) || 0) + v;
        }
        seriesByYear.set(ano, acc);
      }
    }
  }

  if (ufs.length > 0) {
    const ufTemporals = await Promise.allSettled(
      ufs.map((uf) =>
        fetchTemporal(
          {
            metric: "mapbiomas_desmatamento_ha",
            start_year: startYear,
            end_year: endYear,
            uf,
            include_dashboard: false,
          },
          signal,
        ),
      ),
    );
    ufTemporals.forEach((res, idx) => {
      const uf = ufs[idx];
      if (res.status !== "fulfilled") return;
      const t = res.value.temporal;
      const lastFrame = [...t.frames].reverse().find((f) => f.value !== null);
      items.push({
        kind: "state",
        code: uf,
        name: t.focus?.name || uf,
        uf,
        metrics: {
          mapbiomas_desmatamento_ha: lastFrame?.value ?? null,
        },
        metric_years: lastFrame ? { mapbiomas_desmatamento_ha: Number(lastFrame.period) || endYear } : {},
      });
      for (const f of t.frames) {
        const ano = Number(f.period);
        if (!Number.isFinite(ano) || f.value === null) continue;
        const acc = seriesByYear.get(ano) ?? { ano };
        acc.mapbiomas_desmatamento_ha = (Number(acc.mapbiomas_desmatamento_ha ?? 0) || 0) + f.value;
        seriesByYear.set(ano, acc);
      }
    });
  }

  const labels = items.map((it) => `${it.name} (${it.uf})`);
  return {
    scope_label: labels.slice(0, 4).join(", ") + (labels.length > 4 ? ` (+${labels.length - 4})` : ""),
    start_year: startYear,
    end_year: endYear,
    items,
    series: [...seriesByYear.values()].sort((a, b) => a.ano - b.ano),
    deter_recent: [],
    sources: {},
  };
}

export async function fetchTerritorySummary(
  body: {
    codes?: string[];
    ufs?: string[];
    start_year?: number;
    end_year?: number;
  },
  signal?: AbortSignal,
): Promise<TerritorySummaryResponse> {
  try {
    return await jsonFetch<TerritorySummaryResponse>("/api/agro/territory-summary", {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }, 25000);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/404|não encontrado/i.test(msg)) {
      return buildFallbackSummary(body, signal);
    }
    throw err;
  }
}

const LAW_TERMS = /\b(lei|leis|artigo|artigos|c[oó]digo florestal|app|reserva legal|car|embargo|ibama|icmbio|multa|infra[cç][aã]o|crime ambiental|decreto|resolu[cç][aã]o|conama|constitui[cç][aã]o|legisla[cç][aã]o|prodes|jur[ií]dic|norma)\b/i;
const DATA_TERMS = /\b(soja|bovino|bovinos|rebanho|gado|abate|desmatamento|deter|emiss[oõ]es|seeg|exporta[cç]|trase|comex|hectare|ha|tonelada|munic[ií]pio|ranking|s[eé]rie|produ[cç][aã]o|sorriso|mato grosso|par[aá]|mapbiomas|foco|focos|queimada)\b/i;

export function detectAskMode(question: string): "laws" | "agro" {
  return LAW_TERMS.test(question) && !DATA_TERMS.test(question) ? "laws" : "agro";
}

/**
 * Decide o modo pelo roteador do backend (src/ask_router.py, o mesmo da landing).
 * "laws" -> base de leis; "answer" (conceito) e "map" (dados) -> agente agro.
 * Se o roteador falhar ou demorar, usa a regra por palavras-chave (detectAskMode).
 */
export async function resolveAskMode(
  question: string,
  previousQuestion?: string,
  signal?: AbortSignal,
): Promise<"laws" | "agro"> {
  try {
    const res = await jsonFetch<{ route?: string }>(
      "/api/ask/route",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({ question, previous_question: previousQuestion || undefined }),
      },
      8000,
    );
    if (res?.route === "laws") return "laws";
    if (res?.route === "answer" || res?.route === "map") return "agro";
  } catch {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  }
  return detectAskMode(question);
}

// A landing processa a pergunta antes do mergulho e deixa a resposta aqui (public/js/landing-ask.js).
const PREFETCH_KEY = "ambiance:prefetch";
const PREFETCH_MAX_AGE_MS = 5 * 60 * 1000;

function takePrefetchedAnswer(question: string, history?: unknown[]): AskPipelineResponse | null {
  if (history && history.length > 0) return null;
  try {
    const raw = window.sessionStorage.getItem(PREFETCH_KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw) as { question?: string; at?: number; response?: AskPipelineResponse };
    if ((stored.question || "").trim() !== question.trim()) return null;
    window.sessionStorage.removeItem(PREFETCH_KEY);
    if (!stored.response || Date.now() - Number(stored.at || 0) > PREFETCH_MAX_AGE_MS) return null;
    return stored.response;
  } catch {
    return null;
  }
}

export async function askPipeline(
  body: {
    question: string;
    mode?: "laws" | "agro";
    /** Texto usado para decidir o modo quando `mode` não vem (sem anexos). Padrão: `question`. */
    routeText?: string;
    thinking?: boolean;
    history?: Array<{ question: string; answer: string }>;
    view_context?: Record<string, unknown>;
  },
  signal?: AbortSignal,
): Promise<AskPipelineResponse> {
  const prefetched = body.thinking ? null : takePrefetchedAnswer(body.question, body.history);
  if (prefetched) return prefetched;
  const mode =
    body.mode ??
    (await resolveAskMode(body.routeText ?? body.question, body.history?.at(-1)?.question, signal));
  return jsonFetch<AskPipelineResponse>(
    "/api/ask",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        question: body.question,
        mode,
        thinking: Boolean(body.thinking),
        k: 6,
        history: body.history ?? [],
        view_context: body.view_context,
      }),
    },
    120000,
  );
}

/** Etapa atual da geração do painel completo (GET /api/dashboard/status/<job_id>). */
export interface DashboardProgress {
  step: number;
  total: number;
  text: string;
}

interface DashboardJobStatus extends Partial<DashboardProgress> {
  status: "running" | "done" | "error";
  job_id?: string;
  url?: string;
  title?: string;
  domain?: string;
  seconds?: number;
  cached?: boolean;
  error?: string;
}

export interface FullDashboardResult {
  url: string;
  title: string;
  domain: string;
  seconds: number;
  cached: boolean;
}

const DASHBOARD_POLL_MS = 1500;
const DASHBOARD_MAX_WAIT_MS = 10 * 60 * 1000;

/** Tabelas da resposta do chat no formato que o backend reaproveita (até 200 linhas cada). */
export function chatTablesContext(tables?: PipelineTable[]): Record<string, unknown> | undefined {
  const usable = (tables ?? []).filter((t) => t.rows?.length > 0 && t.columns?.length > 0);
  if (usable.length === 0) return undefined;
  return {
    tables: usable.slice(0, 8).map((t) => ({
      label: t.label,
      purpose: t.purpose,
      source: t.source,
      unit: t.unit,
      columns: t.columns,
      rows: t.rows.slice(0, 200),
    })),
  };
}

/**
 * Pede o painel completo e acompanha a geração até o fim.
 * O backend responde na hora com um job_id; `onProgress` recebe cada etapa ("3 de 5 · Montando o visual").
 */
export async function generateFullDashboard(
  question: string,
  context?: Record<string, unknown>,
  onProgress?: (progress: DashboardProgress) => void,
): Promise<FullDashboardResult> {
  let status = await jsonFetch<DashboardJobStatus>(
    "/api/dashboard",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, context, async: true }),
    },
    30000,
  );
  const deadline = Date.now() + DASHBOARD_MAX_WAIT_MS;
  while (status.status === "running") {
    if (status.step && status.total && status.text) {
      onProgress?.({ step: status.step, total: status.total, text: status.text });
    }
    if (Date.now() > deadline) throw new Error("O painel está demorando demais. Tente de novo em instantes.");
    await new Promise((resolve) => window.setTimeout(resolve, DASHBOARD_POLL_MS));
    status = await jsonFetch<DashboardJobStatus>(
      `/api/dashboard/status/${encodeURIComponent(status.job_id ?? "")}`,
      undefined,
      15000,
    );
  }
  if (status.status === "error" || !status.url) {
    throw new Error(status.error || "Erro ao gerar o painel completo.");
  }
  return {
    url: status.url,
    title: status.title ?? "",
    domain: status.domain ?? "",
    seconds: status.seconds ?? 0,
    cached: Boolean(status.cached),
  };
}

export function fetchSatelliteComparison(
  lon: number,
  lat: number,
  date: string,
): Promise<SatelliteComparisonResponse> {
  const qs = new URLSearchParams({
    lon: String(lon),
    lat: String(lat),
    date,
  });
  return jsonFetch<SatelliteComparisonResponse>(
    `/api/agro/satellite?${qs.toString()}`,
    undefined,
    20000,
  );
}

export function fetchMethodology(): Promise<MethodologyResponse> {
  return jsonFetch<MethodologyResponse>("/api/agro/methodology", undefined, 10000);
}

export interface VoiceTranscriptionResponse {
  transcricao: string;
  local?: string | null;
  commodity?: string | null;
  ano?: number | null;
  tipo?: string;
  provedor?: string;
  modelo?: string;
  fallback_motivo?: string | null;
}

export async function transcribeVoice(wavBlob: Blob): Promise<VoiceTranscriptionResponse> {
  const res = await fetch("/api/voice", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "audio/wav" },
    body: wavBlob,
  });
  let parsed: unknown = null;
  try {
    parsed = await res.json();
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    const errMsg =
      parsed && typeof parsed === "object" && "error" in parsed && typeof (parsed as { error?: unknown }).error === "string"
        ? (parsed as { error: string }).error
        : `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return parsed as VoiceTranscriptionResponse;
}

export type VoiceProviderKind = "edge" | "gemini" | "openrouter" | "neural" | "browser";

function normalizeVoiceProvider(raw: string | null): VoiceProviderKind {
  const val = (raw || "").trim().toLowerCase();
  if (val === "edge" || val === "gemini" || val === "openrouter" || val === "browser") {
    return val;
  }
  return "neural";
}

export async function speakTextWithMeta(text: string): Promise<{ blob: Blob; provider: VoiceProviderKind }> {
  const res = await fetch("/api/voice/speak", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) {
    throw new Error("Síntese de voz indisponível.");
  }
  const provider = normalizeVoiceProvider(res.headers.get("X-Voice-Provider"));
  return { blob: await res.blob(), provider };
}

export async function speakText(text: string): Promise<Blob> {
  const { blob } = await speakTextWithMeta(text);
  return blob;
}
