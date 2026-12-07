import type {
  AgroMetaResponse,
  AskPipelineResponse,
  ChoroplethResponse,
  DeterResponse,
  FacilitiesResponse,
  FlowsResponse,
  LlmTrackerResponse,
  MethodologyResponse,
  MunicipalitySearchHit,
  PipelineHealth,
  RecentFiresResponse,
  SatelliteComparisonResponse,
  TemporalResponse,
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
    }>("/api/health", undefined, 3500);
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

export async function searchMunicipalitiesApi(
  q: string,
  signal?: AbortSignal,
): Promise<MunicipalitySearchHit[]> {
  const qs = new URLSearchParams({ q });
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
}): Promise<ChoroplethResponse> {
  const qs = new URLSearchParams({
    metric: params.metric,
    year: String(params.year),
    grain: params.grain ?? "municipality",
  });
  if (params.uf) qs.set("uf", params.uf);
  if (params.bioma) qs.set("bioma", params.bioma);
  return jsonFetch<ChoroplethResponse>(`/api/agro/choropleth?${qs.toString()}`, undefined, 15000);
}

export function fetchFlows(params: {
  product: "soja" | "bovinos";
  year: number;
  uf?: string;
  origin?: string;
  limit?: number;
}): Promise<FlowsResponse> {
  const qs = new URLSearchParams({
    product: params.product,
    year: String(params.year),
    limit: String(params.limit ?? 180),
  });
  if (params.uf) qs.set("uf", params.uf);
  if (params.origin) qs.set("origin", params.origin);
  return jsonFetch<FlowsResponse>(`/api/agro/flows?${qs.toString()}`, undefined, 15000);
}

export function fetchDeterAlerts(params: {
  year: number;
  uf?: string;
  bioma?: string;
  code?: string;
  limit?: number;
}): Promise<DeterResponse> {
  const qs = new URLSearchParams({
    year: String(params.year),
    limit: String(params.limit ?? 4000),
  });
  if (params.uf) qs.set("uf", params.uf);
  if (params.bioma) qs.set("bioma", params.bioma);
  if (params.code) qs.set("code", params.code);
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
  limit?: number;
}): Promise<FacilitiesResponse> {
  const qs = new URLSearchParams({
    chain: params.chain,
    limit: String(params.limit ?? 4000),
  });
  if (params.uf) qs.set("uf", params.uf);
  return jsonFetch<FacilitiesResponse>(`/api/agro/facilities?${qs.toString()}`, undefined, 15000);
}

export function fetchTemporal(body: {
  metric: string;
  start_year: number;
  end_year: number;
  uf?: string;
  bioma?: string;
  code?: string;
  classes?: number[];
}): Promise<{ temporal: TemporalResponse; dashboard: AskPipelineResponse["dashboard"] }> {
  return jsonFetch("/api/agro/temporal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }, 20000);
}

const LAW_TERMS = /\b(lei|leis|artigo|artigos|c[oó]digo florestal|app|reserva legal|car|embargo|ibama|icmbio|multa|infra[cç][aã]o|crime ambiental|decreto|resolu[cç][aã]o|conama|constitui[cç][aã]o|legisla[cç][aã]o|prodes|jur[ií]dic|norma)\b/i;
const DATA_TERMS = /\b(soja|bovino|bovinos|rebanho|gado|abate|desmatamento|deter|emiss[oõ]es|seeg|exporta[cç]|trase|comex|hectare|ha|tonelada|munic[ií]pio|ranking|s[eé]rie|produ[cç][aã]o|sorriso|mato grosso|par[aá]|mapbiomas|foco|focos|queimada)\b/i;

export function detectAskMode(question: string): "laws" | "agro" {
  return LAW_TERMS.test(question) && !DATA_TERMS.test(question) ? "laws" : "agro";
}

// A landing processa a pergunta antes do mergulho e deixa a resposta aqui (web/js/landing-ask.js).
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

export function askPipeline(body: {
  question: string;
  mode?: "laws" | "agro";
  history?: Array<{ question: string; answer: string }>;
  view_context?: Record<string, unknown>;
}): Promise<AskPipelineResponse> {
  const prefetched = takePrefetchedAnswer(body.question, body.history);
  if (prefetched) return Promise.resolve(prefetched);
  const mode = body.mode ?? detectAskMode(body.question);
  return jsonFetch<AskPipelineResponse>(
    "/api/ask",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: body.question,
        mode,
        k: 6,
        history: body.history ?? [],
        view_context: body.view_context,
      }),
    },
    120000,
  );
}

export function generateFullDashboard(
  question: string,
  context?: Record<string, unknown>,
): Promise<{ url: string; title: string; domain: string; seconds: number; cached: boolean }> {
  return jsonFetch(
    "/api/dashboard",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, context }),
    },
    180000,
  );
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

export function fetchLlmTracker(limit = 50): Promise<LlmTrackerResponse> {
  return jsonFetch<LlmTrackerResponse>(`/api/llm/tracker?limit=${limit}`, undefined, 8000);
}

export function fetchMethodology(): Promise<MethodologyResponse> {
  return jsonFetch<MethodologyResponse>("/api/agro/methodology", undefined, 10000);
}

export async function speakText(text: string): Promise<Blob> {
  const res = await fetch("/api/voice/speak", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) {
    throw new Error("Síntese de voz indisponível.");
  }
  return res.blob();
}
