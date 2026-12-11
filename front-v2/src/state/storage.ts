import type {
  CameraState,
  ChatMessage,
  PersistedSession,
  PersistedStorage,
  PipelineTable,
  WorkspaceWindow,
} from "../types";

export const STORAGE_KEY = "ambiance_front_v2_state_v1";
const SEEDED_IDS = new Set(["inv-sorriso-2000", "inv-altamira-demo"]);
const INTERRUPTED_ANSWER_TEXT = "Resposta interrompida. Pergunte de novo.";

let liveCameraGetter: (() => CameraState | null) | null = null;

export function registerLiveCameraGetter(getter: (() => CameraState | null) | null): void {
  liveCameraGetter = getter;
}

export function readLiveCamera(): CameraState | null {
  try {
    return liveCameraGetter ? liveCameraGetter() : null;
  } catch {
    return null;
  }
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

function sanitizeCamera(raw: unknown): CameraState | null {
  if (!isPlainObject(raw)) return null;
  const { center, zoom, bearing, pitch } = raw;
  if (!Array.isArray(center) || center.length !== 2) return null;
  const lng = Number(center[0]);
  const lat = Number(center[1]);
  const z = Number(zoom);
  const b = Number(bearing ?? 0);
  const p = Number(pitch ?? 0);
  if (
    !Number.isFinite(lng) ||
    !Number.isFinite(lat) ||
    !Number.isFinite(z) ||
    !Number.isFinite(b) ||
    !Number.isFinite(p)
  ) {
    return null;
  }
  return { center: [lng, lat], zoom: z, bearing: b, pitch: p };
}

function sanitizeMessages(rawMessages: unknown): ChatMessage[] {
  if (!Array.isArray(rawMessages)) return [];
  const out: ChatMessage[] = [];
  for (const item of rawMessages) {
    if (!isPlainObject(item)) continue;
    const role = item.role === "user" || item.role === "assistant" ? item.role : null;
    if (!role || typeof item.id !== "string" || typeof item.text !== "string") continue;
    const msg = { ...item } as unknown as ChatMessage;
    if (msg.pending === true) {
      msg.pending = false;
      msg.interrupted = true;
      msg.text = INTERRUPTED_ANSWER_TEXT;
    }
    out.push(msg);
  }
  return out;
}

function sanitizeWindows(rawWindows: unknown): WorkspaceWindow[] | null {
  if (!Array.isArray(rawWindows)) return null;
  const out: WorkspaceWindow[] = [];
  for (const rawWin of rawWindows) {
    if (!isPlainObject(rawWin)) continue;
    const type = rawWin.type;
    if (type !== "chat" && type !== "note" && type !== "dashboard") continue;
    if (typeof rawWin.id !== "string" || typeof rawWin.title !== "string") continue;
    const rect = rawWin.freeRect;
    if (
      !isPlainObject(rect) ||
      !Number.isFinite(Number(rect.x)) ||
      !Number.isFinite(Number(rect.y)) ||
      !Number.isFinite(Number(rect.width)) ||
      !Number.isFinite(Number(rect.height))
    ) {
      continue;
    }
    const win: WorkspaceWindow = {
      id: rawWin.id,
      type,
      title: rawWin.title,
      freeRect: {
        x: Number(rect.x),
        y: Number(rect.y),
        width: Number(rect.width),
        height: Number(rect.height),
      },
      gridOrder: Number.isFinite(Number(rawWin.gridOrder)) ? Number(rawWin.gridOrder) : out.length,
      zIndex: Number.isFinite(Number(rawWin.zIndex)) ? Number(rawWin.zIndex) : 11 + out.length,
      pinned: Boolean(rawWin.pinned),
      minimized: Boolean(rawWin.minimized),
    };
    if (type === "chat" && isPlainObject(rawWin.chat)) {
      win.chat = {
        messages: sanitizeMessages(rawWin.chat.messages),
        draft: typeof rawWin.chat.draft === "string" ? rawWin.chat.draft : "",
        ...(typeof rawWin.chat.territoryCode === "string"
          ? { territoryCode: rawWin.chat.territoryCode }
          : {}),
      };
    } else if (type === "note" && isPlainObject(rawWin.note)) {
      win.note = {
        content: typeof rawWin.note.content === "string" ? rawWin.note.content : "",
        findings: Array.isArray(rawWin.note.findings) ? (rawWin.note.findings as never[]) : [],
      };
    } else if (type === "dashboard" && isPlainObject(rawWin.dashboard)) {
      const tab = rawWin.dashboard.activeTab;
      win.dashboard = {
        activeTab: tab === "table" || tab === "pipeline" ? tab : "chart",
      };
    }
    out.push(win);
  }
  return out;
}

export function sanitizeSession(raw: unknown): PersistedSession | undefined {
  if (!isPlainObject(raw)) return undefined;
  const camera = sanitizeCamera(raw.camera);
  const windows = sanitizeWindows(raw.windows);
  if (!camera || !windows) return undefined;

  const layoutMode = raw.layoutMode === "grid" ? "grid" : "free";
  return {
    windows,
    camera,
    territorySelection: isPlainObject(raw.territorySelection)
      ? (raw.territorySelection as unknown as PersistedSession["territorySelection"])
      : null,
    activeMeasurement: isPlainObject(raw.activeMeasurement)
      ? (raw.activeMeasurement as unknown as PersistedSession["activeMeasurement"])
      : null,
    highlightCodes: Array.isArray(raw.highlightCodes)
      ? raw.highlightCodes.map((c) => String(c))
      : [],
    pipelineConfig: isPlainObject(raw.pipelineConfig)
      ? (raw.pipelineConfig as PersistedSession["pipelineConfig"])
      : undefined,
    activeMobileModuleId:
      typeof raw.activeMobileModuleId === "string" ? raw.activeMobileModuleId : null,
    layoutMode,
    latestPipelineEvidence: isPlainObject(raw.latestPipelineEvidence)
      ? (raw.latestPipelineEvidence as unknown as PersistedSession["latestPipelineEvidence"])
      : null,
    savedAt: typeof raw.savedAt === "string" ? raw.savedAt : new Date().toISOString(),
  };
}

function compactTables(tables: PipelineTable[] | undefined): PipelineTable[] | undefined {
  if (!Array.isArray(tables)) return tables;
  return tables.map((t) => ({
    ...t,
    rows: Array.isArray(t.rows) ? t.rows.slice(0, 40) : [],
  }));
}

function compactSession(session: PersistedSession): PersistedSession {
  return {
    ...session,
    windows: session.windows.map((w) =>
      w.chat
        ? {
            ...w,
            chat: {
              ...w.chat,
              messages: w.chat.messages.map((m) => ({
                ...m,
                tables: compactTables(m.tables),
                dashboard: m.dashboard
                  ? {
                      title: m.dashboard.title,
                      widgets: m.dashboard.widgets,
                      tables: compactTables(m.dashboard.tables),
                    }
                  : m.dashboard,
              })),
            },
          }
        : w,
    ),
    latestPipelineEvidence: session.latestPipelineEvidence
      ? {
          ...session.latestPipelineEvidence,
          tables: compactTables(session.latestPipelineEvidence.tables) ?? [],
          dashboard: session.latestPipelineEvidence.dashboard
            ? {
                title: session.latestPipelineEvidence.dashboard.title,
                widgets: session.latestPipelineEvidence.dashboard.widgets,
                tables: compactTables(session.latestPipelineEvidence.dashboard.tables),
              }
            : null,
        }
      : null,
  };
}

export function loadPersistedStorage(): PersistedStorage {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedStorage>;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.investigations)) {
        return {
          version: 1,
          // Os exemplos de fábrica (dados de demonstração) não aparecem mais para o usuário.
          investigations: parsed.investigations.filter((inv) => !SEEDED_IDS.has(inv.id)),
          recents: {
            territories: Array.isArray(parsed.recents?.territories)
              ? parsed.recents.territories
              : [],
            queries: Array.isArray(parsed.recents?.queries)
              ? parsed.recents.queries.filter((q) => q.id !== "rq-seed-1")
              : [],
          },
          session: sanitizeSession(parsed.session),
        };
      }
    }
  } catch {
    // Fallback to clean seeded storage if localStorage is unavailable or corrupted.
  }

  return {
    version: 1,
    investigations: [],
    recents: { territories: [], queries: [] },
  };
}

export function savePersistedStorage(data: PersistedStorage): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    return;
  } catch {
    // Quota excedida ou localStorage indisponível; tenta compactar a sessão preservando investigações/recentes.
  }

  if (data.session) {
    try {
      const compacted: PersistedStorage = {
        ...data,
        session: compactSession(data.session),
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(compacted));
      return;
    } catch {
      // Ainda acima do limite: descarta apenas o espelho da sessão atual.
    }
  }

  try {
    const minimal: PersistedStorage = {
      version: 1,
      investigations: data.investigations,
      recents: data.recents,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(minimal));
  } catch {
    // Ignore storage quota errors in private browsing.
  }
}
