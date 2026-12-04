import { createSeededInvestigations } from "../data/demoDatasets";
import type { PersistedStorage } from "../types";

export const STORAGE_KEY = "ambiance_front_v2_state_v1";

export function loadPersistedStorage(): PersistedStorage {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedStorage>;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.investigations)) {
        return {
          version: 1,
          investigations:
            parsed.investigations.length > 0
              ? parsed.investigations
              : createSeededInvestigations(),
          recents: {
            territories: Array.isArray(parsed.recents?.territories)
              ? parsed.recents.territories
              : [],
            queries: Array.isArray(parsed.recents?.queries)
              ? parsed.recents.queries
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
    investigations: createSeededInvestigations(),
    recents: {
      territories: [
        {
          code: "5107925",
          name: "Sorriso",
          uf: "MT",
          viewedAt: "2026-12-01T14:30:00-03:00",
        },
      ],
      queries: [
        {
          id: "rq-seed-1",
          question: "Quanto a soja avançou em Sorriso desde 2000?",
          territoryCode: "5107925",
          territoryLabel: "Sorriso, MT",
          askedAt: "2026-12-01T14:25:00-03:00",
          isDemo: true,
        },
      ],
    },
  };
}

export function savePersistedStorage(data: PersistedStorage): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors in private browsing.
  }
}
