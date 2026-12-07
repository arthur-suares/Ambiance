import type { HistoryItem } from "../types";

export const HISTORY_DB_NAME = "ambiance_historico";
export const HISTORY_DB_VERSION = 1;
export const HISTORY_STORE_NAME = "items";
export const HISTORY_MAX_ITEMS = 500;
export const HISTORY_SHORTCUT_DAYS = 30;
export const HISTORY_EXPORT_FORMAT = "ambiance-historico";
export const HISTORY_EXPORT_VERSION = 1;
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;

export interface HistoryExportFile {
  format: typeof HISTORY_EXPORT_FORMAT;
  version: typeof HISTORY_EXPORT_VERSION;
  exportedAt: string;
  items: HistoryItem[];
}

export function normalizeQuestion(text: string): string {
  return (text || "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[ ?!.;:]+$/, "");
}

export function sortHistoryItemsDesc(items: HistoryItem[]): HistoryItem[] {
  return [...items].sort((a, b) => {
    const ta = Date.parse(a.askedAt);
    const tb = Date.parse(b.askedAt);
    if (Number.isFinite(ta) && Number.isFinite(tb) && tb !== ta) {
      return tb - ta;
    }
    return String(b.askedAt).localeCompare(String(a.askedAt));
  });
}

function openHistoryDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    let factory: IDBFactory | undefined;
    try {
      factory = window.indexedDB;
    } catch {
      resolve(null);
      return;
    }
    if (!factory || typeof factory.open !== "function") {
      resolve(null);
      return;
    }

    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      resolve(db);
    };

    try {
      const req = factory.open(HISTORY_DB_NAME, HISTORY_DB_VERSION);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          const store = db.objectStoreNames.contains(HISTORY_STORE_NAME)
            ? req.transaction?.objectStore(HISTORY_STORE_NAME)
            : db.createObjectStore(HISTORY_STORE_NAME, { keyPath: "id" });
          if (store) {
            if (!store.indexNames.contains("by_askedAt")) {
              store.createIndex("by_askedAt", "askedAt", { unique: false });
            }
            if (!store.indexNames.contains("by_normalized")) {
              store.createIndex("by_normalized", "normalizedQuestion", { unique: false });
            }
          }
        } catch {
          // Schema creation failed gracefully
        }
      };
      req.onsuccess = () => {
        finish(req.result);
      };
      req.onerror = () => {
        finish(null);
      };
      req.onblocked = () => {
        finish(null);
      };
    } catch {
      finish(null);
    }
  });
}

function pruneOverflowInStore(store: IDBObjectStore, maxItems = HISTORY_MAX_ITEMS): void {
  const countReq = store.count();
  countReq.onsuccess = () => {
    let toDelete = countReq.result - maxItems;
    if (toDelete <= 0) return;

    const index = store.indexNames.contains("by_askedAt")
      ? store.index("by_askedAt")
      : store;
    const cursorReq = index.openCursor(null, "next");
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor || toDelete <= 0) return;
      cursor.delete();
      toDelete -= 1;
      if (toDelete > 0) {
        cursor.continue();
      }
    };
  };
}

export async function listHistoryItems(): Promise<HistoryItem[]> {
  const db = await openHistoryDb();
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(HISTORY_STORE_NAME, "readonly");
      const store = tx.objectStore(HISTORY_STORE_NAME);
      const req = store.getAll();
      let result: HistoryItem[] = [];
      req.onsuccess = () => {
        const raw = Array.isArray(req.result) ? (req.result as HistoryItem[]) : [];
        result = sortHistoryItemsDesc(raw).slice(0, HISTORY_MAX_ITEMS);
      };
      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };
      tx.onerror = () => {
        db.close();
        resolve([]);
      };
      tx.onabort = () => {
        db.close();
        resolve([]);
      };
    } catch {
      try {
        db.close();
      } catch {
        // Ignore
      }
      resolve([]);
    }
  });
}

export async function addHistoryItem(item: HistoryItem): Promise<boolean> {
  const db = await openHistoryDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(HISTORY_STORE_NAME, "readwrite");
      const store = tx.objectStore(HISTORY_STORE_NAME);
      const putReq = store.put(item);
      putReq.onsuccess = () => {
        pruneOverflowInStore(store, HISTORY_MAX_ITEMS);
      };
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      try {
        db.close();
      } catch {
        // Ignore
      }
      resolve(false);
    }
  });
}

export async function replaceAllHistoryItems(items: HistoryItem[]): Promise<boolean> {
  const db = await openHistoryDb();
  if (!db) return false;

  const trimmed = sortHistoryItemsDesc(items).slice(0, HISTORY_MAX_ITEMS);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(HISTORY_STORE_NAME, "readwrite");
      const store = tx.objectStore(HISTORY_STORE_NAME);
      const clearReq = store.clear();
      clearReq.onsuccess = () => {
        for (const entry of trimmed) {
          store.put(entry);
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      try {
        db.close();
      } catch {
        // Ignore
      }
      resolve(false);
    }
  });
}

export async function clearHistoryStore(): Promise<boolean> {
  const db = await openHistoryDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(HISTORY_STORE_NAME, "readwrite");
      const store = tx.objectStore(HISTORY_STORE_NAME);
      store.clear();
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      try {
        db.close();
      } catch {
        // Ignore
      }
      resolve(false);
    }
  });
}

export function historyDedupeKey(question: string, askedAt: string): string {
  const ms = Date.parse(askedAt);
  const iso = Number.isFinite(ms) ? new Date(ms).toISOString() : String(askedAt).trim();
  return `${normalizeQuestion(question)}||${iso}`;
}

export function buildHistoryExport(items: HistoryItem[]): HistoryExportFile {
  return {
    format: HISTORY_EXPORT_FORMAT,
    version: HISTORY_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    items: sortHistoryItemsDesc(items),
  };
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

function sanitizeImportedItem(raw: unknown, idx: number): HistoryItem | null {
  if (!isPlainRecord(raw)) return null;
  if (typeof raw.question !== "string" || !raw.question.trim()) return null;
  if (typeof raw.answer !== "string" || !raw.answer.trim()) return null;
  if (typeof raw.askedAt !== "string" || !raw.askedAt.trim()) return null;

  const parsedMs = Date.parse(raw.askedAt);
  if (!Number.isFinite(parsedMs)) return null;

  if (raw.tables !== undefined && !Array.isArray(raw.tables)) return null;
  if (raw.sources !== undefined && !Array.isArray(raw.sources)) return null;
  if (raw.toolCalls !== undefined && !Array.isArray(raw.toolCalls)) return null;
  if (raw.mapSpec !== undefined && raw.mapSpec !== null && !isPlainRecord(raw.mapSpec)) return null;
  if (raw.temporal !== undefined && raw.temporal !== null && !isPlainRecord(raw.temporal)) return null;
  if (raw.dashboard !== undefined && raw.dashboard !== null && !isPlainRecord(raw.dashboard)) return null;
  if (raw.summary !== undefined && !isPlainRecord(raw.summary)) return null;

  const question = raw.question.trim();
  const askedAt = new Date(parsedMs).toISOString();
  const rawId = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : "";

  const sanitized: HistoryItem = {
    id: rawId || `hist-imp-${parsedMs.toString(36)}-${idx.toString(36)}`,
    question,
    normalizedQuestion: normalizeQuestion(question),
    askedAt,
    answer: raw.answer,
  };

  if (typeof raw.territoryCode === "string" && raw.territoryCode.trim()) {
    sanitized.territoryCode = raw.territoryCode.trim();
  }
  if (typeof raw.territoryLabel === "string" && raw.territoryLabel.trim()) {
    sanitized.territoryLabel = raw.territoryLabel.trim();
  }
  if (isPlainRecord(raw.territorySelection) && typeof raw.territorySelection.code === "string") {
    sanitized.territorySelection = raw.territorySelection as unknown as HistoryItem["territorySelection"];
  }
  if (
    isPlainRecord(raw.camera) &&
    Array.isArray(raw.camera.center) &&
    raw.camera.center.length === 2 &&
    Number.isFinite(Number(raw.camera.center[0])) &&
    Number.isFinite(Number(raw.camera.center[1])) &&
    Number.isFinite(Number(raw.camera.zoom))
  ) {
    sanitized.camera = {
      center: [Number(raw.camera.center[0]), Number(raw.camera.center[1])],
      zoom: Number(raw.camera.zoom),
      bearing: Number.isFinite(Number(raw.camera.bearing)) ? Number(raw.camera.bearing) : 0,
      pitch: Number.isFinite(Number(raw.camera.pitch)) ? Number(raw.camera.pitch) : 0,
    };
  }
  if (typeof raw.seconds === "number" && Number.isFinite(raw.seconds)) {
    sanitized.seconds = raw.seconds;
  }
  if (typeof raw.domain === "string") sanitized.domain = raw.domain;
  if (typeof raw.isDemo === "boolean") sanitized.isDemo = raw.isDemo;
  if (typeof raw.isLive === "boolean") sanitized.isLive = raw.isLive;
  if (typeof raw.isFollowUp === "boolean") sanitized.isFollowUp = raw.isFollowUp;
  if (Array.isArray(raw.tables)) sanitized.tables = raw.tables as HistoryItem["tables"];
  if (Array.isArray(raw.sources)) sanitized.sources = raw.sources as HistoryItem["sources"];
  if (Array.isArray(raw.toolCalls)) sanitized.toolCalls = raw.toolCalls as HistoryItem["toolCalls"];
  if (isPlainRecord(raw.mapSpec)) sanitized.mapSpec = raw.mapSpec as HistoryItem["mapSpec"];
  if (isPlainRecord(raw.temporal)) sanitized.temporal = raw.temporal as unknown as HistoryItem["temporal"];
  if (isPlainRecord(raw.dashboard)) sanitized.dashboard = raw.dashboard as unknown as HistoryItem["dashboard"];
  if (isPlainRecord(raw.summary)) sanitized.summary = raw.summary as unknown as HistoryItem["summary"];

  return sanitized;
}

export function parseHistoryExport(
  rawText: string,
): { ok: true; items: HistoryItem[] } | { ok: false; error: string } {
  if (typeof rawText !== "string" || !rawText.trim() || rawText.length > MAX_IMPORT_BYTES) {
    return { ok: false, error: "Arquivo inválido" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: "Arquivo inválido" };
  }

  if (
    !isPlainRecord(parsed) ||
    parsed.format !== HISTORY_EXPORT_FORMAT ||
    parsed.version !== HISTORY_EXPORT_VERSION ||
    !Array.isArray(parsed.items)
  ) {
    return { ok: false, error: "Arquivo inválido" };
  }

  const sanitizedItems: HistoryItem[] = [];
  for (let i = 0; i < parsed.items.length; i++) {
    const clean = sanitizeImportedItem(parsed.items[i], i);
    if (!clean) {
      return { ok: false, error: "Arquivo inválido" };
    }
    sanitizedItems.push(clean);
  }

  return { ok: true, items: sortHistoryItemsDesc(sanitizedItems) };
}

export async function mergeHistoryItems(
  incoming: HistoryItem[],
): Promise<{ items: HistoryItem[]; added: number; skipped: number }> {
  const existing = await listHistoryItems();
  const seenKeys = new Set(existing.map((it) => historyDedupeKey(it.question, it.askedAt)));
  const seenIds = new Set(existing.map((it) => it.id));

  const toAdd: HistoryItem[] = [];
  let skipped = 0;

  for (const item of incoming) {
    const key = historyDedupeKey(item.question, item.askedAt);
    if (seenKeys.has(key)) {
      skipped += 1;
      continue;
    }
    seenKeys.add(key);

    let uniqueId = item.id;
    while (seenIds.has(uniqueId)) {
      uniqueId = `${item.id}-${Math.random().toString(36).slice(2, 6)}`;
    }
    seenIds.add(uniqueId);
    toAdd.push(uniqueId === item.id ? item : { ...item, id: uniqueId });
  }

  const merged = sortHistoryItemsDesc([...existing, ...toAdd]).slice(0, HISTORY_MAX_ITEMS);
  await replaceAllHistoryItems(merged);
  return { items: merged, added: toAdd.length, skipped };
}

export function findRecentHistoryMatch(
  items: HistoryItem[],
  question: string,
  maxAgeDays = HISTORY_SHORTCUT_DAYS,
  nowMs = Date.now(),
): HistoryItem | null {
  const norm = normalizeQuestion(question);
  if (!norm) return null;
  const maxAgeMs = maxAgeDays * 86_400_000;

  let best: HistoryItem | null = null;
  let bestMs = -Infinity;

  for (const item of items) {
    if (item.isDemo || item.isFollowUp) continue;
    if (item.normalizedQuestion !== norm && normalizeQuestion(item.question) !== norm) {
      continue;
    }
    const askedMs = Date.parse(item.askedAt);
    if (!Number.isFinite(askedMs)) continue;
    const age = nowMs - askedMs;
    if (age < 0 || age > maxAgeMs) continue;
    if (askedMs > bestMs) {
      best = item;
      bestMs = askedMs;
    }
  }

  return best;
}
