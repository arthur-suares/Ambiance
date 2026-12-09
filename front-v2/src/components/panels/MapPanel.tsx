import React, { useState } from "react";
import {
  Activity,
  Building2,
  CircleHelp,
  Eye,
  Flame,
  Layers,
  MapPin,
  Route,
  ShieldAlert,
} from "lucide-react";
import { fetchLlmTracker, fetchMethodology } from "../../api/ambianceClient";
import { MAPBIOMAS_QUICK_CLASSES } from "../../data/mapbiomasClasses";
import { HelpButton } from "../HelpButton";
import { useWorkspace } from "../../state/useWorkspaceStore";
import type { LlmTrackerResponse, MethodologyResponse } from "../../types";
import { DeterColumnScaleSlider } from "../MapControls";

function LayerHelp({ name, help }: { name: string; help: string }) {
  return (
    <HelpButton
      type="button"
      className="layer-help-button"
      aria-label={`Sobre a camada ${name}`}
      help={help}
      showOnPress
    >
      <CircleHelp size={16} aria-hidden="true" />
    </HelpButton>
  );
}

function LayerStatus({
  layer,
  visibleCount,
  emptyMessage,
}: {
  layer: { loading: boolean; error: string | null };
  visibleCount?: number;
  emptyMessage: string;
}) {
  return (
    <div className="layer-status" role="status">
      {layer.loading ? (
        <small className="panel-status">Carregando dados…</small>
      ) : layer.error ? (
        <small className="panel-status panel-status--warn">Dados indisponíveis. {layer.error}</small>
      ) : visibleCount === 0 ? (
        <small className="panel-status">{emptyMessage}</small>
      ) : null}
    </div>
  );
}

export const MapPanel: React.FC = () => {
  const {
    layers,
    setLayerSetting,
    activeMeasurement,
    territorySelection,
    toggleMapbiomasRaster,
    setMapbiomasConfig,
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

  const { choropleth, deter, recentFires, flows, facilities } = pipelineLayers;
  const selectedMetric = agroMeta?.metrics[choropleth.metric];
  const metricEntries = Object.entries(agroMeta?.metrics ?? {});
  const ufs = agroMeta?.ufs ?? [];

  return (
    <div className="panel-stack">
      <section className="panel-section">
        <h3 className="panel-section-title">Mapa de fundo</h3>
        <div className="layer-toggle-with-help">
          <label className="toggle-row">
            <span>Terras, águas e estradas</span>
            <input
              type="checkbox"
              checked={layers.satellite}
              onChange={(e) => setLayerSetting("satellite", e.target.checked)}
            />
          </label>
          <LayerHelp name="Terras, águas e estradas" help="Exibe o mapa de referência por baixo das camadas de dados." />
        </div>
        <div className="layer-toggle-with-help">
          <label className="toggle-row">
            <span>Nomes de lugares</span>
            <input
              type="checkbox"
              checked={layers.labels}
              onChange={(e) => setLayerSetting("labels", e.target.checked)}
            />
          </label>
          <LayerHelp name="Nomes de lugares" help="Mostra os nomes de cidades e outros lugares à medida que você aproxima o mapa." />
        </div>
        <div className="layer-toggle-with-help">
          <label className="toggle-row">
            <span>Divisas dos estados</span>
            <input
              type="checkbox"
              checked={layers.ufBorders}
              onChange={(e) => setLayerSetting("ufBorders", e.target.checked)}
            />
          </label>
          <LayerHelp name="Divisas dos estados" help="Destaca o contorno das unidades da federação." />
        </div>
        <div className="layer-toggle-with-help">
          <label className="toggle-row">
            <span>Divisas dos municípios</span>
            <input
              type="checkbox"
              checked={Boolean(layers.municipalityBorders)}
              disabled={!pipelineHealth.online}
              onChange={(e) => setLayerSetting("municipalityBorders", e.target.checked)}
            />
          </label>
          <LayerHelp name="Divisas dos municípios" help="Exibe os limites de todos os municípios do IBGE no mapa (ativado automaticamente ao selecionar municípios)." />
        </div>
      </section>

      <section className="panel-section">
        <h3 className="panel-section-title">Sua seleção</h3>
        <div className="layer-toggle-with-help">
          <label className="toggle-row">
            <span>
              <MapPin size={14} className="inline-icon" aria-hidden="true" /> Município selecionado
            </span>
            <input
              type="checkbox"
              checked={layers.municipalitySelection}
              aria-describedby={!territorySelection ? "selected-municipality-help" : undefined}
              disabled={!territorySelection}
              onChange={(e) => setLayerSetting("municipalitySelection", e.target.checked)}
            />
          </label>
          <LayerHelp name="Município selecionado" help="Destaca o limite do município selecionado na busca." />
        </div>
        {!territorySelection && <p id="selected-municipality-help" className="layer-description">Busque um município para destacar seu limite.</p>}
        <div className="layer-toggle-with-help">
          <label className="toggle-row">
            <span>
              <Eye size={14} className="inline-icon" aria-hidden="true" /> Resultado da investigação
            </span>
            <input
              type="checkbox"
              checked={layers.measurementChoropleth}
              aria-describedby={"investigation-result-help"}
              disabled={!activeMeasurement}
              onChange={(e) => setLayerSetting("measurementChoropleth", e.target.checked)}
            />
          </label>
          <LayerHelp name="Resultado da investigação" help="Exibe o resultado da pergunta para o território e o ano selecionados." />
        </div>
        <p id="investigation-result-help" className="layer-description">
          {activeMeasurement ? "Mostra o valor obtido na investigação para o território e o ano selecionados."
            : "Faça uma pergunta na busca para mostrar o resultado da investigação no mapa."}
        </p>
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
              <div className="layer-toggle-with-help">
                <label className="toggle-row">
                  <span>Comparar municípios</span>
                  <input
                    type="checkbox"
                    checked={pipelineLayers.choropleth.enabled}
                    aria-describedby={"municipality-comparison-help"}
                    onChange={(e) => void loadChoroplethLayer({ enabled: e.target.checked })}
                  />
                </label>
                <LayerHelp name="Comparar municípios" help="Cada cor representa o valor do indicador no município. Consulte a fonte e o ano na legenda." />
              </div>
              <p id="municipality-comparison-help" className="layer-description">Colore os municípios pelo valor do indicador no ano e território escolhidos.</p>
              {pipelineLayers.choropleth.enabled && (
                <div className="pipeline-subcontrols">
                  <select
                    aria-label="Indicador para comparar municípios"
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
                      aria-label="Estado para comparar municípios"
                      value={pipelineLayers.choropleth.uf}
                      onChange={(e) => void loadChoroplethLayer({ uf: e.target.value, code: "" })}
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
                      aria-label="Ano para comparar municípios"
                      min={2000}
                      max={2026}
                      value={pipelineLayers.choropleth.year}
                      onChange={(e) =>
                        void loadChoroplethLayer({ year: Number(e.target.value) || 2024 })
                      }
                    />
                  </div>
                  {selectedMetric?.caveat && <small className="panel-hint">{selectedMetric.caveat}</small>}
                  <LayerStatus
                    layer={choropleth}
                    visibleCount={choropleth.data?.count}
                    emptyMessage="Sem valores para este indicador no recorte. Tente outro ano ou estado."
                  />
                </div>
              )}
            </div>

            {/* Focos recentes INPE */}
            <div className="pipeline-group">
              <div className="layer-toggle-with-help">
                <label className="toggle-row">
                  <span>
                    <Flame size={14} className="inline-icon" aria-hidden="true" /> Focos de fogo recentes
                  </span>
                  <input
                    type="checkbox"
                    checked={pipelineLayers.recentFires.enabled}
                    aria-describedby={"recent-fires-help"}
                    onChange={(e) => void loadRecentFiresLayer({ enabled: e.target.checked })}
                  />
                </label>
                <LayerHelp name="Focos de fogo recentes" help="Cada ponto é uma detecção de fogo por satélite no intervalo escolhido." />
              </div>
              <p id="recent-fires-help" className="layer-description">Mostra detecções de fogo por satélite nas últimas 1, 6 ou 24 horas.</p>
              {pipelineLayers.recentFires.enabled && (
                <div className="pipeline-subcontrols">
                  <div className="segmented-mini" role="group" aria-label="Janela de focos">
                    {([1, 6, 24] as const).map((h) => (
                      <button
                        key={h}
                        type="button"
                        aria-pressed={recentFires.hours === h}
                        className={pipelineLayers.recentFires.hours === h ? "is-active" : ""}
                        onClick={() => void loadRecentFiresLayer({ hours: h })}
                      >
                        {h}h
                      </button>
                    ))}
                  </div>
                  <LayerStatus
                    layer={recentFires}
                    visibleCount={recentFires.data?.returned}
                    emptyMessage="Nenhum foco registrado nesta janela. Tente ampliar o período."
                  />
                </div>
              )}
            </div>

            {/* Alertas DETER */}
            <div className="pipeline-group">
              <div className="layer-toggle-with-help">
                <label className="toggle-row">
                  <span>
                    <ShieldAlert size={14} className="inline-icon" aria-hidden="true" /> Alertas de desmatamento
                  </span>
                  <input
                    type="checkbox"
                    checked={pipelineLayers.deter.enabled}
                    aria-describedby={"deter-alerts-help"}
                    onChange={(e) => void loadDeterLayer({ enabled: e.target.checked })}
                  />
                </label>
                <LayerHelp name="Alertas de desmatamento" help="Pontos mostram alertas individuais. Hexágonos agrupam alertas próximos e, em 3D, a altura mostra a quantidade." />
              </div>
              <p id="deter-alerts-help" className="layer-description">Mostra alertas de alteração da vegetação do INPE, por local ou agrupados em cilindros.</p>
              {pipelineLayers.deter.enabled && (
                <div className="pipeline-subcontrols">
                  <div className="pipeline-inline-pair">
                    <select
                      aria-label="UF DETER"
                      value={pipelineLayers.deter.uf}
                      onChange={(e) => void loadDeterLayer({ uf: e.target.value, code: "" })}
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
                      aria-pressed={pipelineLayers.deter.mode !== "hex"}
                      className={pipelineLayers.deter.mode !== "hex" ? "is-active" : ""}
                      onClick={() => void loadDeterLayer({ mode: "points" })}
                    >
                      Pontos
                    </button>
                    <button
                      type="button"
                      aria-pressed={pipelineLayers.deter.mode === "hex"}
                      className={pipelineLayers.deter.mode === "hex" ? "is-active" : ""}
                      onClick={() => void loadDeterLayer({ mode: "hex" })}
                    >
                      Cilindros
                    </button>
                  </div>
                  <small className="panel-hint">
                    {pipelineLayers.deter.mode === "hex"
                      ? "No 3D cada cilindro sobe conforme a quantidade de alertas."
                      : "Cada ponto é um alerta. Toque ou clique para comparar imagens de antes e depois."}
                  </small>
                  {pipelineLayers.deter.mode === "hex" && (
                    <DeterColumnScaleSlider
                      value={layers.deterColumnScale ?? 1}
                      onChange={(v) => setLayerSetting("deterColumnScale", v)}
                    />
                  )}
                  <LayerStatus
                    layer={deter}
                    visibleCount={deter.data?.returned}
                    emptyMessage="Nenhum alerta no recorte. Tente outro ano ou estado."
                  />
                </div>
              )}
            </div>

            {/* Rotas Trase */}
            <div className="pipeline-group">
              <div className="layer-toggle-with-help">
                <label className="toggle-row">
                  <span>
                    <Route size={14} className="inline-icon" aria-hidden="true" /> Rotas de exportação
                  </span>
                  <input
                    type="checkbox"
                    checked={pipelineLayers.flows.enabled}
                    aria-describedby={"export-flows-help"}
                    onChange={(e) => void loadFlowsLayer({ enabled: e.target.checked, ...flowScope })}
                  />
                </label>
                <LayerHelp name="Rotas de exportação" help="Cada arco liga a origem ao destino registrado pela Trase. A largura indica toneladas." />
              </div>
              <p id="export-flows-help" className="layer-description">Liga a origem ao destino registrado pela Trase. Traços mais largos indicam maior volume.</p>
              {pipelineLayers.flows.enabled && (
                <div className="pipeline-subcontrols">
                  <div className="segmented-mini" role="group" aria-label="Cadeia dos fluxos">
                    <button
                      type="button"
                      aria-pressed={pipelineLayers.flows.product === "soja"}
                      className={pipelineLayers.flows.product === "soja" ? "is-active" : ""}
                      onClick={() => void loadFlowsLayer({ product: "soja", ...flowScope })}
                    >
                      Soja
                    </button>
                    <button
                      type="button"
                      aria-pressed={pipelineLayers.flows.product === "bovinos"}
                      className={pipelineLayers.flows.product === "bovinos" ? "is-active" : ""}
                      onClick={() => void loadFlowsLayer({ product: "bovinos", ...flowScope })}
                    >
                      Bovinos
                    </button>
                  </div>
                  <LayerStatus
                    layer={flows}
                    visibleCount={flows.data?.arcs.length}
                    emptyMessage="Sem rotas no recorte. Tente outro produto ou selecione outro território."
                  />
                </div>
              )}
            </div>

            {/* Instalações */}
            <div className="pipeline-group">
              <div className="layer-toggle-with-help">
                <label className="toggle-row">
                  <span>
                    <Building2 size={14} className="inline-icon" aria-hidden="true" /> Frigoríficos e silos
                  </span>
                  <input
                    type="checkbox"
                    checked={pipelineLayers.facilities.enabled}
                    aria-describedby={"facilities-help"}
                    onChange={(e) => void loadFacilitiesLayer({ enabled: e.target.checked })}
                  />
                </label>
                <LayerHelp name="Frigoríficos e silos" help="Cada marcador indica uma instalação cadastrada do tipo selecionado." />
              </div>
              <p id="facilities-help" className="layer-description">Marca a localização dos silos de soja ou frigoríficos cadastrados.</p>
              {pipelineLayers.facilities.enabled && (
                <div className="pipeline-subcontrols">
                  <div className="segmented-mini" role="group" aria-label="Cadeia das instalações">
                    <button
                      type="button"
                      aria-pressed={pipelineLayers.facilities.chain === "soja"}
                      className={pipelineLayers.facilities.chain === "soja" ? "is-active" : ""}
                      onClick={() => void loadFacilitiesLayer({ chain: "soja" })}
                    >
                      Soja / Silos
                    </button>
                    <button
                      type="button"
                      aria-pressed={pipelineLayers.facilities.chain === "bovinos"}
                      className={pipelineLayers.facilities.chain === "bovinos" ? "is-active" : ""}
                      onClick={() => void loadFacilitiesLayer({ chain: "bovinos" })}
                    >
                      Frigoríficos
                    </button>
                  </div>
                  <LayerStatus
                    layer={facilities}
                    visibleCount={facilities.data?.returned}
                    emptyMessage="Nenhuma instalação cadastrada para este tipo no recorte. Tente o outro tipo."
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Uso da terra MapBiomas 30 m independente ou integrado à investigação */}
      <section className="panel-section">
        <h3 className="panel-section-title">
          <Layers size={14} className="inline-icon" aria-hidden="true" /> Uso da terra · MapBiomas (30 m)
        </h3>
        {!pipelineHealth.online ? (
          <p className="panel-hint">
            Conecte-se ao servidor do Ambiance para carregar os mapas de cobertura do solo do MapBiomas (1985–2025).
          </p>
        ) : (
          <div className="contextual-raster-box">
            <div className="layer-toggle-with-help">
              <label className="toggle-row">
                <span>Mostrar uso da terra (MapBiomas)</span>
                <input
                  type="checkbox"
                  checked={layers.mapbiomasRaster}
                  aria-describedby={"land-use-help"}
                  onChange={() => toggleMapbiomasRaster()}
                />
              </label>
              <LayerHelp name="Uso da terra" help="Exibe o mapa de cobertura e uso da terra do MapBiomas (30 m, 1985–2025) por classe de vegetação, pastagem, lavoura e área urbana." />
            </div>
            <p id="land-use-help" className="layer-description">
              Visualize florestas, pastagens, soja e uso do solo em resolução de 30 m em qualquer recorte.
            </p>

            {layers.mapbiomasRaster && (() => {
              const effectiveYear = layers.mapbiomasRasterYear ?? activeMeasurement?.selectedYear ?? 2025;
              const activeClasses = layers.mapbiomasRasterClasses && layers.mapbiomasRasterClasses.length > 0
                ? layers.mapbiomasRasterClasses
                : layers.mapbiomasRasterMode === "soy"
                  ? [39]
                  : [];

              const toggleClass = (classId: number) => {
                const exists = activeClasses.includes(classId);
                const next = exists
                  ? activeClasses.filter((id) => id !== classId)
                  : [...activeClasses, classId];
                setMapbiomasConfig({
                  mode: next.length === 1 && next[0] === 39 ? "soy" : "all",
                  classes: next,
                });
              };

              return (
                <div className="raster-controls">
                  <div className="pipeline-inline-pair">
                    <label className="range-row">
                      <span>Ano ({effectiveYear})</span>
                      <input
                        type="range"
                        min={1985}
                        max={2025}
                        step={1}
                        value={effectiveYear}
                        onChange={(e) => setMapbiomasConfig({ year: Number(e.target.value) })}
                      />
                    </label>
                    <input
                      type="number"
                      aria-label="Ano do MapBiomas"
                      min={1985}
                      max={2025}
                      value={effectiveYear}
                      onChange={(e) => setMapbiomasConfig({ year: Number(e.target.value) || 2025 })}
                    />
                  </div>

                  <div className="segmented-mini" role="group" aria-label="Classes rápidas do MapBiomas">
                    <button
                      type="button"
                      aria-pressed={activeClasses.length === 0 && layers.mapbiomasRasterMode === "all"}
                      className={activeClasses.length === 0 && layers.mapbiomasRasterMode === "all" ? "is-active" : ""}
                      onClick={() => setMapbiomasConfig({ mode: "all", classes: [] })}
                    >
                      Todas as classes
                    </button>
                    <button
                      type="button"
                      aria-pressed={activeClasses.length === 1 && activeClasses[0] === 39}
                      className={activeClasses.length === 1 && activeClasses[0] === 39 ? "is-active" : ""}
                      onClick={() => setMapbiomasConfig({ mode: "soy", classes: [39] })}
                    >
                      Só soja
                    </button>
                  </div>

                  <div className="mapbiomas-class-chips" role="group" aria-label="Filtrar classes do MapBiomas">
                    {MAPBIOMAS_QUICK_CLASSES.map((cls) => {
                      const checked = activeClasses.includes(cls.id);
                      return (
                        <button
                          key={cls.id}
                          type="button"
                          className={`mapbiomas-class-chip ${checked ? "is-active" : ""}`}
                          aria-pressed={checked}
                          onClick={() => toggleClass(cls.id)}
                        >
                          <span className="mapbiomas-dot" style={{ backgroundColor: cls.color }} aria-hidden="true" />
                          <span>{cls.label}</span>
                        </button>
                      );
                    })}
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
              );
            })()}

            {rasterStatus.loading && (
              <p className="panel-status">Carregando as imagens do MapBiomas…</p>
            )}
            {rasterStatus.error && (
              <p className="panel-status panel-status--warn">{rasterStatus.error}</p>
            )}
          </div>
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
