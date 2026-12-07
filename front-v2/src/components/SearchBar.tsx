import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  Building2,
  Clock3,
  FileText,
  Flame,
  FolderKanban,
  Layers,
  LayoutGrid,
  MapPin,
  MessageSquare,
  MousePointerClick,
  PlayCircle,
  Route,
  Search,
  ShieldAlert,
  StickyNote,
  Wind,
  X,
} from "lucide-react";
import { searchMunicipalitiesApi } from "../api/ambianceClient";
import { normalizeText } from "../data/analytics";
import { TERRITORIES } from "../data/demoDatasets";
import { useWorkspace } from "../state/useWorkspaceStore";
import type { MunicipalitySearchHit } from "../types";

const BRAZIL_STATES: Array<{ uf: string; name: string; region: string }> = [
  { uf: "AC", name: "Acre", region: "Norte" },
  { uf: "AL", name: "Alagoas", region: "Nordeste" },
  { uf: "AM", name: "Amazonas", region: "Norte" },
  { uf: "AP", name: "Amapá", region: "Norte" },
  { uf: "BA", name: "Bahia", region: "Nordeste" },
  { uf: "CE", name: "Ceará", region: "Nordeste" },
  { uf: "DF", name: "Distrito Federal", region: "Centro-Oeste" },
  { uf: "ES", name: "Espírito Santo", region: "Sudeste" },
  { uf: "GO", name: "Goiás", region: "Centro-Oeste" },
  { uf: "MA", name: "Maranhão", region: "Nordeste" },
  { uf: "MG", name: "Minas Gerais", region: "Sudeste" },
  { uf: "MS", name: "Mato Grosso do Sul", region: "Centro-Oeste" },
  { uf: "MT", name: "Mato Grosso", region: "Centro-Oeste" },
  { uf: "PA", name: "Pará", region: "Norte" },
  { uf: "PB", name: "Paraíba", region: "Nordeste" },
  { uf: "PE", name: "Pernambuco", region: "Nordeste" },
  { uf: "PI", name: "Piauí", region: "Nordeste" },
  { uf: "PR", name: "Paraná", region: "Sul" },
  { uf: "RJ", name: "Rio de Janeiro", region: "Sudeste" },
  { uf: "RN", name: "Rio Grande do Norte", region: "Nordeste" },
  { uf: "RO", name: "Rondônia", region: "Norte" },
  { uf: "RR", name: "Roraima", region: "Norte" },
  { uf: "RS", name: "Rio Grande do Sul", region: "Sul" },
  { uf: "SC", name: "Santa Catarina", region: "Sul" },
  { uf: "SE", name: "Sergipe", region: "Nordeste" },
  { uf: "SP", name: "São Paulo", region: "Sudeste" },
  { uf: "TO", name: "Tocantins", region: "Norte" },
];

type CommandGroup = "territory" | "tool" | "layer" | "investigation";

interface CommandEntry {
  id: string;
  group: CommandGroup;
  title: string;
  subtitle: string;
  badge: string;
  keywords: string;
  Icon: React.FC<{ size?: number; "aria-hidden"?: boolean | "true" | "false" }>;
  run: () => void;
}

export const SearchBar: React.FC = () => {
  const {
    selectTerritory,
    loadChoroplethLayer,
    loadDeterLayer,
    loadRecentFiresLayer,
    loadFlowsLayer,
    loadFacilitiesLayer,
    setMapbiomasConfig,
    setLayerSetting,
    openChat,
    openDashboard,
    openEvolution,
    openNote,
    openSelectionStudio,
    openTutorials,
    toggleSelectionTool,
    setLayoutMode,
    layoutMode,
    investigations,
    openInvestigation,
    pipelineHealth,
  } = useWorkspace();

  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const [liveHits, setLiveHits] = useState<MunicipalitySearchHit[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(true);
        setHighlighted(0);
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    const onFocusSearch = () => {
      setOpen(true);
      setHighlighted(0);
      window.setTimeout(() => {
        inputRef.current?.focus();
      }, 30);
    };
    window.addEventListener("keydown", onGlobalKey);
    window.addEventListener("ambiance:focus-search", onFocusSearch);
    return () => {
      window.removeEventListener("keydown", onGlobalKey);
      window.removeEventListener("ambiance:focus-search", onFocusSearch);
    };
  }, []);

  // Debounced live municipality search across all 5,570 IBGE municipalities
  useEffect(() => {
    const trimmed = query.trim();
    if (!pipelineHealth.online || !pipelineHealth.agroPostgres || trimmed.length < 2) {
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
    }, 150);
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [query, pipelineHealth.online, pipelineHealth.agroPostgres]);

  const { groups, flat } = useMemo(() => {
    const norm = normalizeText(query);

    const territoryEntries: CommandEntry[] = [];
    if (norm) {
      const seenCodes = new Set<string>();
      for (const hit of liveHits) {
        if (seenCodes.has(hit.code)) continue;
        seenCodes.add(hit.code);
        territoryEntries.push({
          id: `geo-live-${hit.code}`,
          group: "territory",
          title: `${hit.municipio}, ${hit.uf}`,
          subtitle: hit.bioma ? `Município IBGE ${hit.code} · ${hit.bioma}` : `Município IBGE ${hit.code}`,
          badge: "Município",
          keywords: `${hit.municipio} ${hit.uf} ${hit.code} ${hit.bioma ?? ""}`,
          Icon: MapPin,
          run: () => {
            setQuery(`${hit.municipio}, ${hit.uf}`);
            selectTerritory(hit.code, {
              name: hit.municipio,
              uf: hit.uf,
              lon: hit.lon,
              lat: hit.lat,
              bioma: hit.bioma,
            });
          },
        });
      }

      for (const t of TERRITORIES) {
        if (seenCodes.has(t.code)) continue;
        const hay = normalizeText(`${t.name} ${t.uf} ${t.ufName} ${t.code}`);
        if (hay.includes(norm)) {
          seenCodes.add(t.code);
          territoryEntries.push({
            id: `geo-local-${t.code}`,
            group: "territory",
            title: `${t.name}, ${t.uf}`,
            subtitle: t.biomes.join(" / "),
            badge: "Município",
            keywords: `${t.name} ${t.uf} ${t.ufName} ${t.code}`,
            Icon: MapPin,
            run: () => {
              setQuery(`${t.name}, ${t.uf}`);
              selectTerritory(t.code, {
                name: t.name,
                uf: t.uf,
                lon: t.centroid[0],
                lat: t.centroid[1],
                bioma: t.biomes.join(" / "),
              });
            },
          });
        }
      }

      for (const st of BRAZIL_STATES) {
        const hay = normalizeText(`${st.name} ${st.uf} ${st.region}`);
        if (hay.includes(norm)) {
          territoryEntries.push({
            id: `uf-${st.uf}`,
            group: "territory",
            title: `${st.name} (${st.uf})`,
            subtitle: `Estado · Região ${st.region}`,
            badge: "Estado",
            keywords: `${st.name} ${st.uf} estado uf`,
            Icon: MapPin,
            run: () => {
              setQuery(`${st.name} (${st.uf})`);
              void loadChoroplethLayer({ enabled: true, uf: st.uf, code: "" });
            },
          });
        }
      }
    }

    const toolCatalog: CommandEntry[] = [
      {
        id: "tool-chat",
        group: "tool",
        title: "Abrir Chat IA",
        subtitle: "Conversa analítica, @plugins, Thinking e Voz",
        badge: "Módulo",
        keywords: "chat ia conversar pergunta @plugins thinking voz",
        Icon: MessageSquare,
        run: () => openChat(),
      },
      {
        id: "tool-dashboard",
        group: "tool",
        title: "Criar Dashboard analítico",
        subtitle: "Gráficos comparativos, KPIs e tabelas",
        badge: "Módulo",
        keywords: "dashboard graficos kpis tabelas painel",
        Icon: BarChart3,
        run: () => openDashboard(),
      },
      {
        id: "tool-evolution",
        group: "tool",
        title: "Evolução temporal (Player)",
        subtitle: "Animação ano a ano no globo e linha do tempo",
        badge: "Módulo",
        keywords: "evolucao player animacao historico serie temporal",
        Icon: Clock3,
        run: () => openEvolution(),
      },
      {
        id: "tool-report",
        group: "tool",
        title: "Gerar Relatório MD / PDF",
        subtitle: "Estúdio editável em Markdown pronto para exportar",
        badge: "Estúdio",
        keywords: "relatorio pdf markdown exportar documento",
        Icon: FileText,
        run: () => openSelectionStudio("report"),
      },
      {
        id: "tool-selection",
        group: "tool",
        title: "Selecionar território no mapa",
        subtitle: "Marque municípios ou estados com Shift/Ctrl",
        badge: "Ferramenta",
        keywords: "selecionar territorio municipio estado divisa poligono",
        Icon: MousePointerClick,
        run: () => toggleSelectionTool(true),
      },
      {
        id: "tool-tutorials",
        group: "tool",
        title: "Tutoriais em vídeo e motion",
        subtitle: "Guias animados passo a passo para conhecer o aplicativo",
        badge: "Ajuda",
        keywords: "tutorial video ajuda aprender como usar motion guia",
        Icon: PlayCircle,
        run: () => openTutorials(),
      },
      {
        id: "tool-note",
        group: "tool",
        title: "Nova nota de pesquisa",
        subtitle: "Bloco para registrar achados e evidências",
        badge: "Módulo",
        keywords: "nota bloco anotacao pesquisa",
        Icon: StickyNote,
        run: () => openNote(),
      },
      {
        id: "tool-layout",
        group: "tool",
        title: layoutMode === "grid" ? "Mudar para modo Livre" : "Organizar janelas em Grade",
        subtitle: "Alterna entre janelas flutuantes e coluna fixa",
        badge: "Layout",
        keywords: "grade layout livre janelas organizar",
        Icon: LayoutGrid,
        run: () => setLayoutMode(layoutMode === "grid" ? "free" : "grid"),
      },
    ];

    const layerCatalog: CommandEntry[] = [
      {
        id: "layer-seeg-mut",
        group: "layer",
        title: "Emissões GEE · Uso da Terra (SEEG)",
        subtitle: "Mapa municipal de emissões brutas em tCO2e (2024)",
        badge: "Camada",
        keywords: "emissoes gee gases efeito estufa carbono poluicao seeg mut",
        Icon: Wind,
        run: () => void loadChoroplethLayer({ enabled: true, metric: "seeg_emissao_mut_tco2e", year: 2024 }),
      },
      {
        id: "layer-seeg-agro",
        group: "layer",
        title: "Emissões GEE · Agropecuária (SEEG)",
        subtitle: "Fermentação entérica, solos e manejo em tCO2e (2024)",
        badge: "Camada",
        keywords: "emissoes agropecuaria pecuaria metano gee seeg",
        Icon: Wind,
        run: () => void loadChoroplethLayer({ enabled: true, metric: "seeg_emissao_agro_tco2e", year: 2024 }),
      },
      {
        id: "layer-mapbiomas",
        group: "layer",
        title: "Uso da terra · MapBiomas 30 m",
        subtitle: "Cobertura do solo anual em alta resolução",
        badge: "Camada",
        keywords: "uso da terra cobertura solo mapbiomas floresta pastagem",
        Icon: Layers,
        run: () => setMapbiomasConfig({ enabled: true, mode: "all" }),
      },
      {
        id: "layer-deter",
        group: "layer",
        title: "Alertas de desmatamento (INPE)",
        subtitle: "Agrupados em hexágonos no globo 3D/2D",
        badge: "Camada",
        keywords: "desmatamento alertas deter inpe hexagonos",
        Icon: ShieldAlert,
        run: () => void loadDeterLayer({ enabled: true, mode: "hex" }),
      },
      {
        id: "layer-fires",
        group: "layer",
        title: "Focos de fogo recentes",
        subtitle: "Detecções ativas de queimadas por satélite",
        badge: "Camada",
        keywords: "focos fogo queimadas incendio satelite",
        Icon: Flame,
        run: () => void loadRecentFiresLayer({ enabled: true }),
      },
      {
        id: "layer-flows",
        group: "layer",
        title: "Rotas de exportação (Trase)",
        subtitle: "Fluxos municipais de soja e carne para exportação",
        badge: "Camada",
        keywords: "rotas exportacao trase fluxos comercio",
        Icon: Route,
        run: () => void loadFlowsLayer({ enabled: true }),
      },
      {
        id: "layer-facilities",
        group: "layer",
        title: "Frigoríficos e silos",
        subtitle: "Infraestrutura cadastrada das cadeias de carne e soja",
        badge: "Camada",
        keywords: "frigorificos silos armazens infraestrutura instalacoes",
        Icon: Building2,
        run: () => void loadFacilitiesLayer({ enabled: true }),
      },
      {
        id: "layer-muni-borders",
        group: "layer",
        title: "Divisas dos municípios (IBGE)",
        subtitle: "Contornos municipais sobre o mapa",
        badge: "Camada",
        keywords: "divisas municipios limites fronteiras ibge",
        Icon: Layers,
        run: () => setLayerSetting("municipalityBorders", true),
      },
    ];

    const invCatalog: CommandEntry[] = investigations.map((inv) => ({
      id: `inv-${inv.id}`,
      group: "investigation",
      title: inv.title,
      subtitle: `${inv.territoryLabel} · ${inv.periodLabel}`,
      badge: "Investigação",
      keywords: `${inv.title} ${inv.territoryLabel} ${inv.periodLabel}`,
      Icon: FolderKanban,
      run: () => openInvestigation(inv.id),
    }));

    const matches = (entry: CommandEntry) =>
      !norm ||
      normalizeText(entry.title).includes(norm) ||
      normalizeText(entry.subtitle).includes(norm) ||
      normalizeText(entry.keywords).includes(norm);

    const territoriesFiltered = territoryEntries.slice(0, 6);
    const toolsFiltered = toolCatalog.filter(matches).slice(0, norm ? 6 : 4);
    const layersFiltered = layerCatalog.filter(matches).slice(0, norm ? 6 : 3);
    const invFiltered = invCatalog.filter(matches).slice(0, norm ? 4 : 2);

    const grouped: Array<{ key: CommandGroup; label: string; items: CommandEntry[] }> = [
      { key: "territory", label: "Territórios", items: territoriesFiltered },
      { key: "tool", label: "Ferramentas do aplicativo", items: toolsFiltered },
      { key: "layer", label: "Camadas e dados", items: layersFiltered },
      { key: "investigation", label: "Investigações salvas", items: invFiltered },
    ].filter((g) => g.items.length > 0) as Array<{
      key: CommandGroup;
      label: string;
      items: CommandEntry[];
    }>;

    return {
      groups: grouped,
      flat: grouped.flatMap((g) => g.items),
    };
  }, [
    investigations,
    layoutMode,
    liveHits,
    loadChoroplethLayer,
    loadDeterLayer,
    loadFacilitiesLayer,
    loadFlowsLayer,
    loadRecentFiresLayer,
    openChat,
    openDashboard,
    openEvolution,
    openInvestigation,
    openNote,
    openSelectionStudio,
    openTutorials,
    query,
    selectTerritory,
    setLayerSetting,
    setLayoutMode,
    setMapbiomasConfig,
    toggleSelectionTool,
  ]);

  const executeItem = (item: CommandEntry) => {
    setOpen(false);
    item.run();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (flat[highlighted]) {
      executeItem(flat[highlighted]);
      return;
    }
    if (flat[0]) {
      executeItem(flat[0]);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      setOpen(true);
      return;
    }
    if (!open) return;
    const total = flat.length;
    if (total === 0) {
      if (e.key === "Escape") setOpen(false);
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlighted((prev) => (prev + 1) % total);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlighted((prev) => (prev - 1 + total) % total);
    } else if (e.key === "Escape") {
      setOpen(false);
      inputRef.current?.blur();
    }
  };

  let runningIdx = 0;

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
        <Search size={17} className="search-icon" aria-hidden="true" />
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
          placeholder="Buscar territórios, camadas, ferramentas ou investigações…"
          aria-label="Buscar dentro do aplicativo"
          aria-expanded={open}
          aria-controls="search-autocomplete"
          autoComplete="off"
        />
        {query ? (
          <button
            type="button"
            className="search-clear"
            onClick={() => {
              setQuery("");
              setOpen(true);
              setHighlighted(0);
              inputRef.current?.focus();
            }}
            aria-label="Limpar busca"
          >
            <X size={16} />
          </button>
        ) : (
          <kbd className="search-kbd" aria-hidden="true">
            ⌘K
          </kbd>
        )}
      </form>

      {open && (
        <div
          id="search-autocomplete"
          className="search-dropdown search-dropdown--cmdk"
          role="listbox"
          aria-label="Busca rápida no aplicativo"
        >
          {flat.length === 0 ? (
            <div className="search-empty-cmd">
              Nenhum município, camada ou ferramenta encontrada para “{query}”.
            </div>
          ) : (
            groups.map((grp) => (
              <div key={grp.key} className="search-group">
                <div className="search-group-heading">{grp.label}</div>
                {grp.items.map((item) => {
                  const idx = runningIdx++;
                  const { Icon } = item;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={highlighted === idx}
                      className={`search-option ${highlighted === idx ? "is-highlighted" : ""}`}
                      onMouseEnter={() => setHighlighted(idx)}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => executeItem(item)}
                    >
                      <span
                        className={`search-opt-icon ${
                          item.group === "territory"
                            ? "search-opt-icon--geo"
                            : "search-opt-icon--app"
                        }`}
                        aria-hidden="true"
                      >
                        <Icon size={15} />
                      </span>
                      <span className="search-opt-body">
                        <strong>{item.title}</strong>
                        <small>{item.subtitle}</small>
                      </span>
                      <span className="search-item-badge">{item.badge}</span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
