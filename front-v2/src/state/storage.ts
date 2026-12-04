import type { PersistedStorage } from "../types";

export const STORAGE_KEY = "ambiance_front_v2_state_v1";
const SEEDED_IDS = new Set(["inv-sorriso-2000", "inv-altamira-demo"]);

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
  } catch {
    // Ignore storage quota errors in private browsing.
  }
}
