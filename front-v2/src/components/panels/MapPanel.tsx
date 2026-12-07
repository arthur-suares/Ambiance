import React, { useState } from "react";
import {
  Activity,
  Building2,
  Eye,
  Flame,
  Layers,
  MapPin,
  Route,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { fetchLlmTracker, fetchMethodology } from "../../api/ambianceClient";
import { useWorkspace } from "../../state/useWorkspaceStore";
import type { LlmTrackerResponse, MethodologyResponse } from "../../types";

export const MapPanel: React.FC = () => {
  const {
    layers,
    setLayerSetting,
    activeMeasurement,
    territorySelection,
    toggleMapbiomasRaster,
    rasterStatus,
    pipelineHealth,
    agroMeta,
    pipelineLayers,
    loadChoroplethLayer,
    loadFlowsLayer,
    loadDeterLayer,
    loadRecentFiresLayer,
    loadFacilitiesLayer,
    flyToGlobeHome,
  } = useWorkspace();

  // Rotas do território selecionado: sem isso a camada pedia o Brasil inteiro e a legenda mostrava
  // "180 fluxos · 72 mi t" com um município na tela.
  const selectedCode = territorySelection?.code && /^\d{7}$/.test(territorySelection.code) ? territorySelection.code : "";
  const flowScope = { origin: selectedCode, uf: territorySelection?.uf ?? "" };

  const [monitorOpen, setMonitorOpen] = useState(false);
  const [tracker, setTracker] = useState<LlmTrackerResponse | null>(null);
  const [methodology, setMethodology] = useState<MethodologyResponse | null>(null);

  const openMonitor = () => {
    const next = !monitorOpen;
    setMonitorOpen(next);
    if (next && pipelineHealth.online) {
      fetchLlmTracker(20).then(setTracker).catch(() => null);
      fetchMethodology().then(setMethodology).catch(() => null);
    }
  };

  const metricEntries = Object.entries(agroMeta?.metrics ?? {});
  const ufs = agroMeta?.ufs ?? [];

  return (
    <div className="panel-stack">
      <section className="panel-section">
        <h3 className="panel-section-title">Mapa de fundo</h3>
        <label className="toggle-row">
          <span>Terras, águas e estradas</span>
          <input
            type="checkbox"
            checked={layers.satellite}
            onChange={(e) => setLayerSetting("satellite", e.target.checked)}
          />
        </label>
        <label className="toggle-row">
          <span>Nomes de lugares</span>
          <input
            type="checkbox"
            checked={layers.labels}
            onChange={(e) => setLayerSetting("labels", e.target.checked)}
          />
        </label>
        <label className="toggle-row">
          <span>Divisas dos estados</span>
          <input
            type="checkbox"
            checked={layers.ufBorders}
            onChange={(e) => setLayerSetting("ufBorders", e.target.checked)}
          />
        </label>
      </section>

      <section className="panel-section">
        <h3 className="panel-section-title">Sua seleção</h3>
        <label className="toggle-row">
          <span>
            <MapPin size={14} className="inline-icon" aria-hidden="true" /> Município selecionado
          </span>
          <input
            type="checkbox"
            checked={layers.municipalitySelection}
            disabled={!territorySelection}
            onChange={(e) => setLayerSetting("municipalitySelection", e.target.checked)}
          />
        </label>
        <label className="toggle-row">
          <span>
            <Eye size={14} className="inline-icon" aria-hidden="true" /> Valor do município
          </span>
          <input
            type="checkbox"
            checked={layers.measurementChoropleth}
            disabled={!activeMeasurement}
            onChange={(e) => setLayerSetting("measurementChoropleth", e.target.checked)}
          />
        </label>
      </section>

      {/* Camadas ao vivo do Pipeline Ambiance */}
      <section className="panel-section">
        <div className="panel-section-head">
          <h3 className="panel-section-title">Dados no mapa</h3>
          <span className={`status-badge ${pipelineHealth.online ? "is-live" : ""}`}>
            {pipelineHealth.online ? "Conectado" : "Sem conexão"}
          </span>
        </div>

        {!pipelineHealth.online ? (
          <p className="panel-hint">
            Sem conexão com o servidor do Ambiance: os dados do mapa voltam quando ele estiver no ar.
          </p>
        ) : (
          <div className="pipeline-controls-stack">
            {/* Coroplético */}
            <div className="pipeline-group">
              <label className="toggle-row">
                <span>Indicador por município</span>
                <input
                  type="checkbox"
                  checked={pipelineLayers.choropleth.enabled}
                  onChange={(e) => void loadChoroplethLayer({ enabled: e.target.checked })}
                />
              </label>
              {pipelineLayers.choropleth.enabled && (
                <div className="pipeline-subcontrols">
                  <select
                    aria-label="Indicador coroplético"
                    value={pipelineLayers.choropleth.metric}
                    onChange={(e) => void loadChoroplethLayer({ metric: e.target.value })}
                  >
                    {metricEntries.map(([id, m]) => (
                      <option key={id} value={id}>
                        {m.label} ({m.unit})
                      </option>
                    ))}
                  </select>
                  <div className="pipeline-inline-pair">
                    <select
                      aria-label="UF do coroplético"
                      value={pipelineLayers.choropleth.uf}
                      onChange={(e) => void loadChoroplethLayer({ uf: e.target.value })}
                    >
                      <option value="">Todo o Brasil</option>
                      {ufs.map((uf) => (
                        <option key={uf} value={uf}>
                          {uf}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      aria-label="Ano do coroplético"
                      min={2000}
                      max={2026}
                      value={pipelineLayers.choropleth.year}
                      onChange={(e) =>
                        void loadChoroplethLayer({ year: Number(e.target.value) || 2024 })
                      }
                    />
                  </div>
                  {pipelineLayers.choropleth.loading && (
                    <small className="panel-status">Carregando mapa coroplético…</small>
                  )}
                  {pipelineLayers.choropleth.error && (
                    <small className="panel-status panel-status--warn">
                      {pipelineLayers.choropleth.error}
                    </small>
                  )}
                </div>
              )}
            </div>

            {/* Focos recentes INPE */}
            <div className="pipeline-group">
              <label className="toggle-row">
                <span>
                  <Flame size={14} className="inline-icon" aria-hidden="true" /> Focos de fogo recentes
                </span>
                <input
                  type="checkbox"
                  checked={pipelineLayers.recentFires.enabled}
                  onChange={(e) => void loadRecentFiresLayer({ enabled: e.target.checked })}
                />
              </label>
              {pipelineLayers.recentFires.enabled && (
                <div className="pipeline-subcontrols">
                  <div className="segmented-mini" role="group" aria-label="Janela de focos">
                    {([1, 6, 24] as const).map((h) => (
                      <button
                        key={h}
                        type="button"
                        className={pipelineLayers.recentFires.hours === h ? "is-active" : ""}
                        onClick={() => void loadRecentFiresLayer({ hours: h })}
                      >
                        {h}h
                      </button>
                    ))}
                  </div>
                  {pipelineLayers.recentFires.loading && (
                    <small className="panel-status">Consultando INPE…</small>
                  )}
                  {pipelineLayers.recentFires.error && (
                    <small className="panel-status panel-status--warn">
                      {pipelineLayers.recentFires.error}
                    </small>
                  )}
                </div>
              )}
            </div>

            {/* Alertas DETER */}
            <div className="pipeline-group">
              <label className="toggle-row">
                <span>
                  <ShieldAlert size={14} className="inline-icon" aria-hidden="true" /> Alertas de desmatamento
                </span>
                <input
                  type="checkbox"
                  checked={pipelineLayers.deter.enabled}
                  onChange={(e) => void loadDeterLayer({ enabled: e.target.checked })}
                />
              </label>
              {pipelineLayers.deter.enabled && (
                <div className="pipeline-subcontrols">
                  <div className="pipeline-inline-pair">
                    <select
                      aria-label="UF DETER"
                      value={pipelineLayers.deter.uf}
                      onChange={(e) => void loadDeterLayer({ uf: e.target.value })}
                    >
                      <option value="">Brasil</option>
                      {ufs.map((uf) => (
                        <option key={uf} value={uf}>
                          {uf}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      aria-label="Ano DETER"
                      min={2016}
                      max={2026}
                      value={pipelineLayers.deter.year}
                      onChange={(e) =>
                        void loadDeterLayer({ year: Number(e.target.value) || 2025 })
                      }
                    />
                  </div>
                  <div className="segmented-mini" role="group" aria-label="Forma dos alertas">
                    <button
                      type="button"
                      className={pipelineLayers.deter.mode !== "hex" ? "is-active" : ""}
                      onClick={() => void loadDeterLayer({ mode: "points" })}
                    >
                      Pontos
                    </button>
                    <button
                      type="button"
                      className={pipelineLayers.deter.mode === "hex" ? "is-active" : ""}
                      onClick={() => void loadDeterLayer({ mode: "hex" })}
                    >
                      Hexágonos
                    </button>
                  </div>
                  <small className="panel-hint">
                    {pipelineLayers.deter.mode === "hex"
                      ? "No 3D cada hexágono sobe conforme a quantidade de alertas."
                      : "Clique num alerta para ver as imagens de satélite de antes e depois."}
                  </small>
                </div>
              )}
            </div>

            {/* Rotas Trase */}
            <div className="pipeline-group">
              <label className="toggle-row">
                <span>
                  <Route size={14} className="inline-icon" aria-hidden="true" /> Rotas de exportação
                </span>
                <input
                  type="checkbox"
                  checked={pipelineLayers.flows.enabled}
                  onChange={(e) => void loadFlowsLayer({ enabled: e.target.checked, ...flowScope })}
                />
              </label>
              {pipelineLayers.flows.enabled && (
                <div className="pipeline-subcontrols">
                  <div className="segmented-mini" role="group" aria-label="Cadeia dos fluxos">
                    <button
                      type="button"
                      className={pipelineLayers.flows.product === "soja" ? "is-active" : ""}
                      onClick={() => void loadFlowsLayer({ product: "soja", ...flowScope })}
                    >
                      Soja
                    </button>
                    <button
                      type="button"
                      className={pipelineLayers.flows.product === "bovinos" ? "is-active" : ""}
                      onClick={() => void loadFlowsLayer({ product: "bovinos", ...flowScope })}
                    >
                      Bovinos
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Instalações */}
            <div className="pipeline-group">
              <label className="toggle-row">
                <span>
                  <Building2 size={14} className="inline-icon" aria-hidden="true" /> Frigoríficos e silos
                </span>
                <input
                  type="checkbox"
                  checked={pipelineLayers.facilities.enabled}
                  onChange={(e) => void loadFacilitiesLayer({ enabled: e.target.checked })}
                />
              </label>
              {pipelineLayers.facilities.enabled && (
                <div className="pipeline-subcontrols">
                  <div className="segmented-mini" role="group" aria-label="Cadeia das instalações">
                    <button
                      type="button"
                      className={pipelineLayers.facilities.chain === "soja" ? "is-active" : ""}
                      onClick={() => void loadFacilitiesLayer({ chain: "soja" })}
                    >
                      Soja / Silos
                    </button>
                    <button
                      type="button"
                      className={pipelineLayers.facilities.chain === "bovinos" ? "is-active" : ""}
                      onClick={() => void loadFacilitiesLayer({ chain: "bovinos" })}
                    >
                      Frigoríficos
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Uso da terra contextualizado exclusivamente à investigação ativa */}
      <section className="panel-section">
        <h3 className="panel-section-title">
          <Layers size={14} className="inline-icon" aria-hidden="true" /> Uso da terra
        </h3>
        {activeMeasurement ? (
          <div className="contextual-raster-box">
            <label className="toggle-row">
              <span>Mostrar uso da terra (MapBiomas)</span>
              <input
                type="checkbox"
                checked={layers.mapbiomasRaster}
                onChange={() => toggleMapbiomasRaster()}
              />
            </label>

            {layers.mapbiomasRaster && (
              <div className="raster-controls">
                <div className="segmented-mini" role="group" aria-label="Classes do raster">
                  <button
                    type="button"
                    className={layers.mapbiomasRasterMode === "soy" ? "is-active" : ""}
                    onClick={() => toggleMapbiomasRaster("soy")}
                  >
                    Soja (classe 39)
                  </button>
                  <button
                    type="button"
                    className={layers.mapbiomasRasterMode === "all" ? "is-active" : ""}
                    onClick={() => toggleMapbiomasRaster("all")}
                  >
                    Todas as classes
                  </button>
                </div>

                <label className="range-row">
                  <span>Opacidade ({Math.round(layers.mapbiomasOpacity * 100)}%)</span>
                  <input
                    type="range"
                    min={0.25}
                    max={0.95}
                    step={0.05}
                    value={layers.mapbiomasOpacity}
                    onChange={(e) =>
                      setLayerSetting("mapbiomasOpacity", Number(e.target.value))
                    }
                  />
                </label>
              </div>
            )}

            {rasterStatus.loading && (
              <p className="panel-status">Buscando tiles MapBiomas 30 m…</p>
            )}
            {rasterStatus.error && (
              <p className="panel-status panel-status--warn">{rasterStatus.error}</p>
            )}
          </div>
        ) : (
          <p className="panel-hint">
            <Sparkles size={14} className="inline-icon" aria-hidden="true" /> Faça uma pergunta
            sobre um município na busca para ver o uso da terra dele.
          </p>
        )}
      </section>

      {pipelineHealth.online && (
        <section className="panel-section">
          <button
            type="button"
            className="btn-ghost full-width"
            onClick={openMonitor}
            aria-expanded={monitorOpen}
          >
            <Activity size={15} aria-hidden="true" />
            <span>{monitorOpen ? "Ocultar Monitor IA & Metodologia" : "Monitor IA & Metodologia"}</span>
          </button>

          {monitorOpen && (
            <div className="monitor-box">
              {tracker && (
                <div className="monitor-stats">
                  <div>
                    <span>Traces</span>
                    <strong>{tracker.summary.total_traces ?? tracker.events.length}</strong>
                  </div>
                  <div>
                    <span>Chamadas LLM</span>
                    <strong>{tracker.summary.total_llm_calls ?? 0}</strong>
                  </div>
                  <div>
                    <span>Tokens</span>
                    <strong>{tracker.summary.total_tokens ?? 0}</strong>
                  </div>
                </div>
              )}
              {methodology && (() => {
                const entries = Array.isArray(methodology.sources)
                  ? methodology.sources.map((s) => ({
                      title: s.name || s.label || "Fonte",
                      detail: s.caveat || s.scope || "",
                    }))
                  : Object.values(methodology.metrics ?? {}).map((m) => ({
                      title: m.label || m.source || "Indicador",
                      detail: m.caveat || m.source || "",
                    }));
                if (entries.length === 0) return null;
                return (
                  <div className="methodology-mini">
                    <strong>Fontes dos dados ({entries.length})</strong>
                    <ul>
                      {entries.slice(0, 5).map((item, idx) => (
                        <li key={idx}>
                          <strong>{item.title}</strong>
                          {item.detail ? `: ${item.detail}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })()}
            </div>
          )}
        </section>
      )}

      <div className="panel-footer-action">
        <button type="button" className="btn-secondary full-width" onClick={flyToGlobeHome}>
          Enquadrar planeta Terra
        </button>
      </div>
    </div>
  );
};
