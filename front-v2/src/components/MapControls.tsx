import React, { useEffect, useState } from "react";
import { Crosshair, Flame, Globe2, Map as MapIcon, Minus, Plus, Route, ShieldAlert, X } from "lucide-react";
import { fetchSatelliteComparison } from "../api/ambianceClient";
import { formatCompactHa, formatHa } from "../data/analytics";
import { useWorkspace } from "../state/useWorkspaceStore";
import type { SatelliteComparisonResponse } from "../types";

export const MapControls: React.FC = () => {
  const {
    territorySelection,
    activeMeasurement,
    layers,
    rasterStatus,
    pipelineHealth,
    pipelineLayers,
    selectedAlert,
    setSelectedAlert,
    stepZoom,
    focusSelection,
    toggle3D,
    toggleMapProjection,
    mapProjection,
    camera,
    flyToGlobeHome,
  } = useWorkspace();

  const [satState, setSatState] = useState<{
    loading: boolean;
    data: SatelliteComparisonResponse | null;
    error: string | null;
  }>({ loading: false, data: null, error: null });

  useEffect(() => {
    if (!selectedAlert) {
      setSatState({ loading: false, data: null, error: null });
      return;
    }
    let active = true;
    setSatState({ loading: true, data: null, error: null });
    fetchSatelliteComparison(selectedAlert.lon, selectedAlert.lat, selectedAlert.view_date)
      .then((data) => {
        if (active) setSatState({ loading: false, data, error: null });
      })
      .catch((err) => {
        if (active) {
          setSatState({
            loading: false,
            data: null,
            error: err instanceof Error ? err.message : "Erro ao buscar cenas Sentinel-2.",
          });
        }
      });
    return () => {
      active = false;
    };
  }, [selectedAlert]);

  const currentPoint = activeMeasurement
    ? activeMeasurement.series.find((p) => p.year === activeMeasurement.selectedYear)
    : undefined;
  const currentValue = currentPoint?.value ?? null;

  const hasAnyLegendBlock = Boolean(
    territorySelection ||
      activeMeasurement ||
      (pipelineLayers.choropleth.enabled && pipelineLayers.choropleth.data) ||
      (pipelineLayers.flows.enabled && pipelineLayers.flows.data) ||
      (pipelineLayers.deter.enabled && pipelineLayers.deter.data) ||
      (pipelineLayers.recentFires.enabled && pipelineLayers.recentFires.data) ||
      (pipelineLayers.facilities.enabled && pipelineLayers.facilities.data),
  );

  return (
    <>
      {hasAnyLegendBlock && (
        <aside className="map-legend" aria-label="Legenda do mapa">
          {activeMeasurement && layers.measurementChoropleth ? (
            <div className="legend-block">
              <div className="legend-header">
                <span className="legend-badge legend-badge--measure">
                  {activeMeasurement.territoryCode && /^\d{7}$/.test(activeMeasurement.territoryCode) ? "Valor do município" : "Valor do território"}
                </span>
                {activeMeasurement.isDemo && (
                  <span className="demo-pill">Dados de demonstração</span>
                )}
              </div>
              <div className="legend-place">
                <strong>
                  {activeMeasurement.territoryName}
                  {activeMeasurement.uf ? `, ${activeMeasurement.uf}` : ""}
                </strong>
                <span className="legend-year-chip">Ano {activeMeasurement.selectedYear}</span>
              </div>
              <div className="legend-value">
                {currentValue !== null ? (
                  <>
                    <span className="legend-number">{formatHa(currentValue, true, activeMeasurement.unit)}</span>
                    <span className="legend-caption">
                      {(activeMeasurement.metricLabel || "").replace(/\s*\(.*\)\s*$/, "").toLowerCase()}
                    </span>
                  </>
                ) : (
                  <span className="legend-gap">
                    Sem observação para {activeMeasurement.selectedYear}
                  </span>
                )}
              </div>
              <div className="legend-scale" aria-hidden="true">
                <span className="legend-bar" />
                <div className="legend-ticks">
                  <span>0 {activeMeasurement.unit}</span>
                  <span>300 mil</span>
                  <span>600 mil+</span>
                </div>
              </div>
              <div className="legend-meta">Fonte: {activeMeasurement.source}</div>

              {layers.mapbiomasRaster && (
                <div className="legend-raster-note">
                  <span className="legend-swatch legend-swatch--raster" aria-hidden="true" />
                  <span>
                    Distribuição espacial · MapBiomas 30 m (
                    {layers.mapbiomasRasterMode === "soy" ? "Soja" : "Uso da terra"})
                  </span>
                </div>
              )}
              {rasterStatus.loading && (
                <div className="legend-status">Carregando camada raster 30 m…</div>
              )}
              {rasterStatus.error && (
                <div className="legend-status legend-status--warn">
                  {rasterStatus.error} Exibindo representação municipal agregada.
                </div>
              )}
            </div>
          ) : territorySelection ? (
            <div className="legend-block">
              <div className="legend-header">
                <span className="legend-badge legend-badge--select">Seleção territorial</span>
              </div>
              <div className="legend-place">
                <strong>
                  {territorySelection.name}
                  {territorySelection.uf ? `, ${territorySelection.uf}` : ""}
                </strong>
              </div>
              <div className="legend-meta">
                <span className="legend-swatch legend-swatch--select" aria-hidden="true" />
                Limite municipal IBGE ({territorySelection.code})
              </div>
            </div>
          ) : null}

          {pipelineLayers.choropleth.enabled && pipelineLayers.choropleth.data && (
            <div className="legend-subblock">
              <div className="legend-sub-title">
                <strong>{pipelineLayers.choropleth.data.meta.label}</strong>
                <span>{pipelineLayers.choropleth.data.year}</span>
              </div>
              <div className="legend-meta">
                {pipelineLayers.choropleth.data.count} municípios · Máx:{" "}
                {formatCompactHa(pipelineLayers.choropleth.data.max)}{" "}
                {pipelineLayers.choropleth.data.meta.unit}
              </div>
            </div>
          )}

          {pipelineLayers.flows.enabled && pipelineLayers.flows.data && (
            <div className="legend-subblock">
              <div className="legend-sub-title">
                <span>
                  <Route size={13} className="inline-icon" /> Rotas Trase (
                  {pipelineLayers.flows.product})
                </span>
                <span>{pipelineLayers.flows.data.year}</span>
              </div>
              <div className="legend-meta">
                {pipelineLayers.flows.data.count} fluxos · Total{" "}
                {formatCompactHa(pipelineLayers.flows.data.total)} t
              </div>
            </div>
          )}

          {pipelineLayers.deter.enabled && pipelineLayers.deter.data && (
            <div className="legend-subblock">
              <div className="legend-sub-title">
                <span>
                  <ShieldAlert size={13} className="inline-icon" /> Alertas DETER
                </span>
                <span>{pipelineLayers.deter.data.year}</span>
              </div>
              <div className="legend-meta">
                {pipelineLayers.deter.data.total_alerts} alertas ·{" "}
                {pipelineLayers.deter.data.area_total_km2.toFixed(1)} km²
              </div>
            </div>
          )}

          {pipelineLayers.recentFires.enabled && pipelineLayers.recentFires.data && (
            <div className="legend-subblock">
              <div className="legend-sub-title">
                <span>
                  <Flame size={13} className="inline-icon" /> Focos INPE ({pipelineLayers.recentFires.hours} h)
                </span>
                <span>{pipelineLayers.recentFires.data.total} focos</span>
              </div>
              <div className="legend-meta">{pipelineLayers.recentFires.data.source}</div>
            </div>
          )}
        </aside>
      )}

      {/* Sentinel-2 Before/After comparison card for clicked DETER alert */}
      {selectedAlert && (
        <div className="satellite-compare-card" role="dialog" aria-label="Comparação Sentinel-2">
          <header className="sat-card-head">
            <div>
              <strong>Antes e depois · {selectedAlert.municipio} ({selectedAlert.uf})</strong>
              <small>
                {selectedAlert.classname} · {selectedAlert.view_date} ·{" "}
                {selectedAlert.area_km2?.toFixed(2)} km²
              </small>
            </div>
            <button
              type="button"
              className="card-action-btn"
              onClick={() => setSelectedAlert(null)}
              aria-label="Fechar comparação Sentinel-2"
            >
              <X size={15} />
            </button>
          </header>

          {satState.loading && <p className="panel-hint">Consultando cenas Sentinel-2…</p>}
          {satState.error && <p className="panel-status panel-status--warn">{satState.error}</p>}
          {satState.data && (
            <div className="sat-scenes-grid">
              {(["before", "after"] as const).map((side) => {
                const scene = satState.data?.scenes[side];
                const label = side === "before" ? "Antes" : "Depois";
                if (!scene) {
                  return (
                    <div key={side} className="sat-scene-box">
                      <span>{label}</span>
                      <small>Sem cena óptica sem nuvens na janela de ±60 dias.</small>
                    </div>
                  );
                }
                const imgUrl = `/api/agro/satellite-image?lon=${selectedAlert.lon}&lat=${selectedAlert.lat}&date=${selectedAlert.view_date}&side=${side}&scene=${encodeURIComponent(scene.id)}`;
                return (
                  <div key={side} className="sat-scene-box">
                    <span>
                      {label} · {scene.date}
                    </span>
                    <img src={imgUrl} alt={`Cena Sentinel-2 ${label}`} loading="lazy" />
                    <small>Nuvens: {scene.cloud?.toFixed(0) ?? "—"}%</small>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Bottom-right navigation controls */}
      <div className="map-nav-controls" role="group" aria-label="Navegação geográfica">
        <button
          type="button"
          className="map-nav-btn"
          onClick={() => stepZoom(1.1)}
          aria-label="Aproximar mapa"
          title="Aproximar (+)"
        >
          <Plus size={18} strokeWidth={2.2} />
        </button>
        <button
          type="button"
          className="map-nav-btn"
          onClick={() => stepZoom(-1.1)}
          aria-label="Afastar mapa"
          title="Afastar (−)"
        >
          <Minus size={18} strokeWidth={2.2} />
        </button>
        <button
          type="button"
          className={`map-nav-btn map-nav-btn--text ${camera.pitch > 5 ? "is-active" : ""}`}
          onClick={toggle3D}
          aria-pressed={camera.pitch > 5}
          aria-label={camera.pitch > 5 ? "Voltar ao mapa 2D" : "Ver em 3D"}
          title={camera.pitch > 5 ? "Voltar ao 2D" : "Ver em 3D"}
        >
          {camera.pitch > 5 ? "2D" : "3D"}
        </button>
        {(() => {
          const isFocusedOnTerritory = Boolean(territorySelection) && camera.zoom >= 4.2;
          const canFocusTerritory = Boolean(territorySelection);
          const onToggleView = () => {
            if (canFocusTerritory && !isFocusedOnTerritory) {
              focusSelection();
            } else {
              flyToGlobeHome();
            }
          };
          const showGlobeIcon = !canFocusTerritory || isFocusedOnTerritory;
          const label = showGlobeIcon
            ? "Voltar para visão do planeta"
            : `Focar em ${territorySelection!.name}`;
          return (
            <button
              type="button"
              className={`map-nav-btn ${isFocusedOnTerritory ? "is-active" : ""}`}
              onClick={onToggleView}
              aria-pressed={isFocusedOnTerritory}
              aria-label={label}
              title={label}
            >
              {showGlobeIcon ? (
                <Globe2 size={18} strokeWidth={2} />
              ) : (
                <Crosshair size={18} strokeWidth={2} />
              )}
            </button>
          );
        })()}
        <button
          type="button"
          className={`map-nav-btn ${mapProjection === "mercator" ? "is-active" : ""}`}
          onClick={toggleMapProjection}
          aria-pressed={mapProjection === "mercator"}
          aria-label={mapProjection === "mercator" ? "Voltar para visão de globo" : "Alternar para mapa plano"}
          title={mapProjection === "mercator" ? "Voltar ao globo" : "Mapa plano"}
        >
          <MapIcon size={18} strokeWidth={2} />
        </button>
      </div>

      {/* Visible satellite, pipeline & dataset attribution */}
      <div className="map-attribution" aria-label="Atribuição cartográfica">
        <span
          className={`pipeline-dot attr-extra ${pipelineHealth.online ? "is-live" : ""}`}
          title={
            pipelineHealth.online
              ? "Conectado aos dados do Ambiance"
              : "Modo autônomo / demonstração"
          }
        >
          {pipelineHealth.online ? "● Dados ao vivo" : "○ Demonstração"}
        </span>
        <span className="attr-extra" aria-hidden="true">·</span>
        <span>Mapa · © OpenStreetMap, © CARTO</span>
        <span className="attr-extra" aria-hidden="true">·</span>
        <span className="attr-extra">IBGE · MapBiomas Col. 11</span>
      </div>
    </>
  );
};
