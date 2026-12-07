import React, { useEffect, useMemo, useRef, useState } from "react";
import { MapPin, Search, Sparkles, X } from "lucide-react";
import { searchMunicipalitiesApi } from "../api/ambianceClient";
import { normalizeText } from "../data/analytics";
import { ANALYTICAL_SUGGESTIONS, TERRITORIES } from "../data/demoDatasets";
import { useWorkspace } from "../state/useWorkspaceStore";
import type { MunicipalitySearchHit } from "../types";

type SuggestionItem =
  | {
      kind: "territory";
      id: string;
      code: string;
      name: string;
      uf: string;
      lon?: number;
      lat?: number;
      bioma?: string;
      title: string;
      subtitle: string;
    }
  | {
      kind: "question";
      id: string;
      question: string;
      subtitle: string;
      isDemo: boolean;
    };

const PIPELINE_EXTRA_SUGGESTIONS = [
  {
    id: "q-abate-uf",
    question: "Qual o ranking de abate bovino por UF?",
    subtitle: "IBGE Abate Trimestral · Dados atualizados",
    isDemo: false,
  },
  {
    id: "q-trase-sorriso",
    question: "Para onde vai a soja exportada de Sorriso e qual a exposição ao desmatamento?",
    subtitle: "Trase Soja v2.6.1 · Rotas e exposição",
    isDemo: false,
  },
  {
    id: "q-leis-app",
    question: "O que diz o Código Florestal sobre Área de Preservação Permanente (APP)?",
    subtitle: "RAG Legislação Ambiental (29 normas)",
    isDemo: false,
  },
];

function looksLikeQuestion(raw: string): boolean {
  const n = normalizeText(raw);
  if (raw.includes("?")) return true;
  if (/^(quanto|como|qual|quais|onde|o que|evolucao|avanco|compare|por que|ranking|mostre|liste|para onde|de onde)\b/.test(n)) {
    return true;
  }
  if (/(desmatamento|soja|bovin|rebanho|exporta|codigo florestal|reserva legal|emiss|alerta|desde \d{4}|em \d{4})/.test(n)) {
    return true;
  }
  return n.split(/\s+/).length >= 6;
}

export const SearchBar: React.FC = () => {
  const { selectTerritory, runAnalyticalQuestion, pipelineHealth } = useWorkspace();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const [liveHits, setLiveHits] = useState<MunicipalitySearchHit[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  // Debounced live municipality search across all 5,570 IBGE municipalities
  useEffect(() => {
    const trimmed = query.trim();
    if (!pipelineHealth.online || !pipelineHealth.agroPostgres || trimmed.length < 2 || looksLikeQuestion(trimmed)) {
      setLiveHits([]);
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      searchMunicipalitiesApi(trimmed, ctrl.signal)
        .then((rows) => {
          if (!ctrl.signal.aborted) setLiveHits(rows.slice(0, 5));
        })
        .catch(() => {
          // Non-fatal fallback to local list
        });
    }, 160);
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [query, pipelineHealth.online, pipelineHealth.agroPostgres]);

  const suggestions = useMemo(() => {
    const norm = normalizeText(query);

    const localMatches: SuggestionItem[] = TERRITORIES.filter((t) => {
      if (!norm) return t.code === "5107925" || t.code === "5105259" || t.code === "1500602";
      return (
        normalizeText(`${t.name} ${t.uf} ${t.ufName}`).includes(norm) ||
        t.code.includes(norm)
      );
    }).map((t) => ({
      kind: "territory",
      id: `geo-${t.code}`,
      code: t.code,
      name: t.name,
      uf: t.uf,
      lon: t.centroid[0],
      lat: t.centroid[1],
      bioma: t.biomes.join(" / "),
      title: `${t.name}, ${t.uf}`,
      subtitle: t.biomes.join(" / "),
    }));

    const mergedGeoMap = new Map<string, SuggestionItem>();
    for (const item of localMatches) {
      if (item.kind === "territory") mergedGeoMap.set(item.code, item);
    }
    for (const hit of liveHits) {
      if (!mergedGeoMap.has(hit.code)) {
        mergedGeoMap.set(hit.code, {
          kind: "territory",
          id: `geo-live-${hit.code}`,
          code: hit.code,
          name: hit.municipio,
          uf: hit.uf,
          lon: hit.lon,
          lat: hit.lat,
          bioma: hit.bioma,
          title: `${hit.municipio}, ${hit.uf}`,
          subtitle: hit.bioma ?? "",
        });
      }
    }
    // Lista curta para não cobrir o mapa: com a busca vazia, só 3 perguntas prontas; digitando,
    // até 4 lugares e 2 perguntas.
    const geoMatches = norm ? Array.from(mergedGeoMap.values()).slice(0, 4) : [];

    const allQuestions = [
      ...ANALYTICAL_SUGGESTIONS,
      ...(pipelineHealth.online ? PIPELINE_EXTRA_SUGGESTIONS : []),
    ];

    const questionMatches: SuggestionItem[] = allQuestions
      .filter((s) => {
        if (!norm) return true;
        return (
          normalizeText(s.question).includes(norm) ||
          normalizeText(s.subtitle).includes(norm)
        );
      })
      .slice(0, norm ? 2 : 3)
      .map((s) => ({
        kind: "question",
        id: s.id,
        question: s.question,
        subtitle: s.subtitle,
        isDemo: s.isDemo,
      }));

    const combined: SuggestionItem[] = [...geoMatches, ...questionMatches];
    return { geoMatches, questionMatches, combined };
  }, [query, liveHits, pipelineHealth.online]);

  const executeItem = (item: SuggestionItem) => {
    setOpen(false);
    if (item.kind === "territory") {
      setQuery(item.title);
      selectTerritory(item.code, {
        name: item.name,
        uf: item.uf,
        lon: item.lon,
        lat: item.lat,
        bioma: item.bioma,
      });
    } else {
      setQuery(item.question);
      runAnalyticalQuestion(item.question);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;

    if (open && suggestions.combined[highlighted] && !looksLikeQuestion(trimmed)) {
      executeItem(suggestions.combined[highlighted]);
      return;
    }

    const norm = normalizeText(trimmed);
    const exactGeo = suggestions.geoMatches.find(
      (item) =>
        item.kind === "territory" &&
        (normalizeText(item.title) === norm || normalizeText(item.name) === norm),
    );
    if (exactGeo && !looksLikeQuestion(trimmed)) {
      executeItem(exactGeo);
      return;
    }

    if (looksLikeQuestion(trimmed)) {
      setOpen(false);
      runAnalyticalQuestion(trimmed);
      return;
    }

    if (suggestions.combined[0]) {
      executeItem(suggestions.combined[0]);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      setOpen(true);
      return;
    }
    if (!open) return;
    const total = suggestions.combined.length;
    if (total === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlighted((prev) => (prev + 1) % total);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlighted((prev) => (prev - 1 + total) % total);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div
      ref={wrapRef}
      className="search-float"
      onBlur={(e) => {
        if (!wrapRef.current?.contains(e.relatedTarget as Node | null)) {
          setOpen(false);
        }
      }}
    >
      <form className="search-form" onSubmit={handleSubmit} role="search">
        <Search size={18} className="search-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          className="search-input"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setHighlighted(0);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder="Busque um lugar ou faça uma pergunta"
          aria-label="Busque um lugar ou faça uma pergunta"
          aria-expanded={open}
          aria-controls="search-autocomplete"
          autoComplete="off"
        />
        {query && (
          <button
            type="button"
            className="search-clear"
            onClick={() => {
              setQuery("");
              setOpen(true);
              inputRef.current?.focus();
            }}
            aria-label="Limpar busca"
          >
            <X size={16} />
          </button>
        )}
      </form>

      {open && suggestions.combined.length > 0 && (
        <div
          id="search-autocomplete"
          className="search-dropdown"
          role="listbox"
          aria-label="Sugestões de lugares e perguntas analíticas"
        >
          {suggestions.geoMatches.length > 0 && (
            <div className="search-group">
              <div className="search-group-label">Lugares</div>
              {suggestions.geoMatches.map((item) => {
                if (item.kind !== "territory") return null;
                const idx = suggestions.combined.findIndex((c) => c.id === item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={highlighted === idx}
                    className={`search-option ${highlighted === idx ? "is-highlighted" : ""}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => executeItem(item)}
                  >
                    <span className="search-opt-icon search-opt-icon--geo" aria-hidden="true">
                      <MapPin size={16} />
                    </span>
                    <span className="search-opt-body">
                      <strong>{item.title}</strong>
                      <small>{item.subtitle}</small>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {suggestions.questionMatches.length > 0 && (
            <div className="search-group">
              <div className="search-group-label">Perguntas prontas</div>
              {suggestions.questionMatches.map((item) => {
                if (item.kind !== "question") return null;
                const idx = suggestions.combined.findIndex((c) => c.id === item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={highlighted === idx}
                    className={`search-option ${highlighted === idx ? "is-highlighted" : ""}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => executeItem(item)}
                  >
                    <span className="search-opt-icon search-opt-icon--ask" aria-hidden="true">
                      <Sparkles size={16} />
                    </span>
                    <span className="search-opt-body">
                      <strong>{item.question}</strong>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
