import type { HistoryItem } from "../types";

export const HISTORY_DB_NAME = "ambiance_historico";
export const HISTORY_DB_VERSION = 1;
export const HISTORY_STORE_NAME = "items";
export const HISTORY_MAX_ITEMS = 500;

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
