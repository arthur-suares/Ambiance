import React, { useEffect, useState } from "react";
import {
  ChevronDown,
  CircleHelp,
  Crosshair,
  Flame,
  Globe2,
  GripHorizontal,
  Layers,
  Map as MapIcon,
  Minus,
  Plus,
  Route,
  ShieldAlert,
  X,
} from "lucide-react";
import { fetchSatelliteComparison } from "../api/ambianceClient";
import { formatCompactHa, formatHa, getMeasurementColor } from "../data/analytics";
import { MAPBIOMAS_QUICK_CLASSES } from "../data/mapbiomasClasses";
import { useDraggable } from "../hooks/useDraggable";
import { useWorkspace } from "../state/useWorkspaceStore";
import type { SatelliteComparisonResponse } from "../types";
import { HelpButton } from "./HelpButton";

export const MapControls: React.FC = () => {
  const {
    territorySelection,
    evolution,
    windows,
    layoutMode,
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

  const [legendCollapsed, setLegendCollapsed] = useState(false);
  const isDesktop = typeof window === "undefined" || window.innerWidth > 768;
  const vh = typeof window !== "undefined" ? window.innerHeight : 900;
  const stageW = typeof window !== "undefined" ? window.innerWidth - 84 : 1356;
  const hasLeftBottomWindow =
    isDesktop &&
    layoutMode === "free" &&
    windows.some((w) => !w.minimized && !w.maximized && w.freeRect.x < 340 && w.freeRect.y + w.freeRect.height > vh - 240);
  const hasRightBottomWindow =
    isDesktop &&
    layoutMode === "free" &&
    windows.some(
      (w) =>
        !w.minimized &&
        !w.maximized &&
        w.freeRect.x + w.freeRect.width > stageW - 380 &&
        w.freeRect.y + w.freeRect.height > vh - 240,
    );
  const hasLeftWindow = hasLeftBottomWindow && !hasRightBottomWindow;
  const legendDrag = useDraggable<HTMLElement>(hasLeftWindow ? "right" : "left");
  const satDrag = useDraggable<HTMLDivElement>(selectedAlert?.view_date);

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

  const { choropleth, flows, deter, recentFires, facilities } = pipelineLayers;
  const scope = (code?: string, uf?: string | null, bioma?: string | null) =>
    code ? (territorySelection?.code === code ? territorySelection.name : `Município IBGE ${code}`)
      : [uf, bioma].filter(Boolean).join(" · ") || "Brasil";
  const temporalFrame = evolution?.visible ? evolution.temporal.frames[evolution.index] : null;
  const isLandCoverTemporal = evolution?.visible && evolution.temporal.metric === "land_cover";
  const rasterYear =
    (isLandCoverTemporal && temporalFrame && /^\d{4}$/.test(temporalFrame.period)
      ? Number(temporalFrame.period)
      : undefined) ??
    layers.mapbiomasRasterYear ??
    activeMeasurement?.selectedYear ??
    2025;
  const rasterActive = layers.mapbiomasRaster && (!temporalFrame || isLandCoverTemporal);
  const activeRasterClasses =
    isLandCoverTemporal && evolution?.temporal.classes?.length
      ? evolution.temporal.classes
      : layers.mapbiomasRasterClasses?.length
        ? layers.mapbiomasRasterClasses
        : layers.mapbiomasRasterMode === "soy"
          ? [39]
          : [];
  const rasterSwatches = activeRasterClasses.length
    ? MAPBIOMAS_QUICK_CLASSES.filter((c) => activeRasterClasses.includes(c.id))
    : MAPBIOMAS_QUICK_CLASSES;
  const pendingLayers = [
    { ...choropleth, label: choropleth.data?.meta.label ?? "Indicador por município", count: choropleth.data?.count, scope: scope(choropleth.code, choropleth.uf, choropleth.bioma), period: choropleth.year },
    { ...deter, label: "Alertas de desmatamento", count: deter.data?.returned, scope: scope(deter.code, deter.uf, deter.bioma), period: deter.year },
    { ...flows, label: `Rotas · ${flows.product === "soja" ? "Soja" : "Carne bovina"}`, count: flows.data?.arcs.length, scope: scope(flows.origin, flows.uf, flows.bioma), period: flows.year },
    { ...recentFires, label: "Focos de fogo", count: recentFires.data?.returned, scope: scope(recentFires.code, recentFires.uf), period: `Últimas ${recentFires.hours} h` },
    { ...facilities, label: facilities.chain === "soja" ? "Silos de soja" : "Frigoríficos", count: facilities.data?.returned, scope: scope(facilities.code, facilities.uf, facilities.bioma), period: null },
  ].filter((layer) => layer.enabled && (layer.loading || layer.error || layer.count === 0));

  const hasAnyLegendBlock = Boolean(
    (territorySelection && layers.municipalitySelection) || rasterActive || pendingLayers.length ||
      (activeMeasurement && layers.measurementChoropleth) ||
      (choropleth.enabled && choropleth.data?.count) ||
      (flows.enabled && flows.data?.arcs.length) ||
      (deter.enabled && deter.data?.returned) ||
      (recentFires.enabled && recentFires.data?.returned) ||
      (facilities.enabled && facilities.data?.returned),
  );

  const evolutionWindowOpen = Boolean(
    evolution && windows.some((w) => w.id === evolution.windowId && !w.minimized),
  );
  const showTemporalLegend = Boolean(
    evolution && temporalFrame && (!evolutionWindowOpen || rasterActive),
  );

  return (
    <>
      {showTemporalLegend && evolution && temporalFrame && (
        <aside
          ref={legendDrag.containerRef}
          className={`map-legend ${hasLeftWindow ? "map-legend--avoid-left" : ""} ${legendDrag.isDragging ? "is-dragging" : ""} ${legendCollapsed ? "is-collapsed" : ""}`}
          style={{ transform: `translate3d(${legendDrag.offset.x}px, ${legendDrag.offset.y}px, 0)` }}
          aria-label="Legenda da evolução"
        >
          {legendCollapsed ? (
            <button
              type="button"
              className="collapsed-orb-btn drag-handle-bar"
              onPointerDown={legendDrag.createOrbPointerDown(() => setLegendCollapsed(false))}
              onClick={(e) => {
                if (e.detail === 0) setLegendCollapsed(false);
              }}
              aria-label="Expandir legenda do mapa"
              title="Expandir legenda do mapa (arraste para mover)"
            >
              <Layers size={19} aria-hidden="true" />
            </button>
          ) : (
            <>
              <div
                className="legend-drag-head drag-handle-bar"
                title="Arraste para mover a legenda"
                {...legendDrag.dragHandleProps}
              >
                <span className="legend-drag-title">
                  <GripHorizontal size={13} className="drag-grip-icon" aria-hidden="true" />
                  <span>{evolutionWindowOpen && rasterActive ? "Uso da terra · MapBiomas" : "Legenda"}</span>
                </span>
                <button
                  type="button"
                  className="card-action-btn"
                  onClick={() => setLegendCollapsed(true)}
                  aria-label="Recolher legenda"
                  title="Recolher para ícone"
                >
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
              </div>
              {!evolutionWindowOpen && (
                <div className="legend-block">
                  <strong>{evolution.temporal.label}</strong>
                  <span>{evolution.temporal.scope} · {temporalFrame.period}</span>
                  <div className="legend-value">
                    {temporalFrame.value === null
                      ? <span className="legend-gap">Sem dados neste período</span>
                      : <strong>{formatHa(temporalFrame.value, true, evolution.temporal.unit)}</strong>}
                  </div>
                  <div className="legend-meta">Fonte: {evolution.temporal.source}</div>
                  {evolution.temporal.mode !== "arcs" && temporalFrame.value !== null && (
                    <div className="legend-meta">Tons mais escuros representam valores maiores na mesma escala do período completo.</div>
                  )}
                </div>
              )}
              {rasterActive && (
                <div className={evolutionWindowOpen ? "legend-block" : "legend-subblock"}>
                  <div className="legend-sub-title">
                    <strong>Uso da terra · MapBiomas 30 m</strong>
                    <span>{rasterYear}</span>
                  </div>
                  {rasterSwatches.length > 0 && (
                    <div className="legend-swatches-grid">
                      {rasterSwatches.map((cls) => (
                        <span key={cls.id} className="legend-swatch-item">
                          <span className="mapbiomas-dot" style={{ backgroundColor: cls.color }} aria-hidden="true" />
                          <span>{cls.label}</span>
                        </span>
                      ))}
                    </div>
                  )}
                  {rasterStatus.loading && <div className="legend-status" role="status">Carregando imagens…</div>}
                  {rasterStatus.error && <div className="legend-status legend-status--warn" role="status">{rasterStatus.error}</div>}
                </div>
              )}
            </>
          )}
        </aside>
      )}
      {hasAnyLegendBlock && !temporalFrame && (
        <aside
          ref={legendDrag.containerRef}
          className={`map-legend ${hasLeftWindow ? "map-legend--avoid-left" : ""} ${legendDrag.isDragging ? "is-dragging" : ""} ${legendCollapsed ? "is-collapsed" : ""}`}
          style={{ transform: `translate3d(${legendDrag.offset.x}px, ${legendDrag.offset.y}px, 0)` }}
          aria-label="Legenda do mapa"
        >
          {legendCollapsed ? (
            <button
              type="button"
              className="collapsed-orb-btn drag-handle-bar"
              onPointerDown={legendDrag.createOrbPointerDown(() => setLegendCollapsed(false))}
              onClick={(e) => {
                if (e.detail === 0) setLegendCollapsed(false);
              }}
              aria-label="Expandir legenda do mapa"
              title="Expandir legenda do mapa (arraste para mover)"
            >
              <Layers size={19} aria-hidden="true" />
            </button>
          ) : (
            <>
          <div
            className="legend-drag-head drag-handle-bar"
            title="Arraste para mover a legenda"
            {...legendDrag.dragHandleProps}
          >
            <span className="legend-drag-title">
              <GripHorizontal size={13} className="drag-grip-icon" aria-hidden="true" />
              <span>Legenda</span>
            </span>
            <button
              type="button"
              className="card-action-btn"
              onClick={() => setLegendCollapsed(true)}
              aria-label="Recolher legenda"
              title="Recolher para ícone"
            >
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          </div>
          {activeMeasurement && layers.measurementChoropleth ? (
            <div className="legend-block">
              <div className="legend-header">
                <span className="legend-badge legend-badge--measure">
                  Resultado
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
              <div className="legend-meta">
                <span
                  className="legend-swatch"
                  style={{ backgroundColor: getMeasurementColor(currentValue, activeMeasurement.unit) }}
                  aria-hidden="true"
                />
                {currentValue === null ? "Território sem valor neste ano" : "Território consultado"}
              </div>
              <div className="legend-meta">Fonte: {activeMeasurement.source}</div>

            </div>
          ) : territorySelection && layers.municipalitySelection ? (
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

          {choropleth.enabled && choropleth.data && choropleth.data.count > 0 && (
            <div className="legend-subblock">
              <div className="legend-sub-title">
                <strong>{choropleth.data.meta.label}</strong>
                <span>{choropleth.data.year}</span>
              </div>
              <div className="legend-meta">
                {scope(choropleth.code, choropleth.data.uf, choropleth.data.bioma)} ·{" "}
                {choropleth.data.count} municípios
              </div>
              <div className="legend-meta">
                Tons mais escuros indicam valores maiores. Maior valor no recorte:{" "}
                {formatHa(choropleth.data.max, true, choropleth.data.meta.unit)}.
              </div>
              {choropleth.data.meta.source && <div className="legend-meta">Fonte: {choropleth.data.meta.source}</div>}
            </div>
          )}

          {flows.enabled && flows.data && flows.data.arcs.length > 0 && (
            <div className="legend-subblock">
              <div className="legend-sub-title">
                <strong><Route size={13} className="inline-icon" /> Rotas · {flows.product === "soja" ? "Soja" : "Carne bovina"}</strong>
                <span>{flows.data.year}</span>
              </div>
              <div className="legend-meta">
                {scope(flows.origin, flows.uf, flows.bioma)} · {flows.data.count} fluxos · {formatCompactHa(flows.data.total)} t
              </div>
              <div className="legend-meta">Cada arco liga origem e destino. A largura indica o volume.</div>
              <div className="legend-meta">Fonte: Trase</div>
            </div>
          )}

          {deter.enabled && deter.data && deter.data.returned > 0 && (
            <div className="legend-subblock">
              <div className="legend-sub-title">
                <strong><ShieldAlert size={13} className="inline-icon" /> Alertas DETER</strong>
                <span>{deter.data.year}</span>
              </div>
              <div className="legend-meta">
                {scope(deter.code, deter.uf, deter.bioma)} ·{" "}
                {deter.data.total_alerts} alertas no recorte · {formatHa(deter.data.area_total_km2, true, "km²")}
              </div>
              {deter.data.returned < deter.data.total_alerts && (
                <div className="legend-meta">{deter.data.returned} alertas representados no mapa.</div>
              )}
              <div className="legend-meta">
                {deter.mode === "hex"
                  ? "Cada hexágono agrupa alertas próximos. Em 3D, a altura indica a quantidade."
                  : "Cada ponto é um alerta. Toque ou clique para comparar imagens."}
              </div>
              <div className="legend-meta">Fonte: INPE TerraBrasilis DETER</div>
            </div>
          )}

          {recentFires.enabled && recentFires.data && recentFires.data.returned > 0 && (
            <div className="legend-subblock">
              <div className="legend-sub-title">
                <strong><Flame size={13} className="inline-icon" /> Focos de fogo</strong>
                <span>Últimas {recentFires.data.hours} h</span>
              </div>
              <div className="legend-meta">{scope(recentFires.code, recentFires.uf)} · {recentFires.data.total} detecções no recorte</div>
              <div className="legend-meta">Cada ponto indica uma detecção por satélite.</div>
              <div className="legend-meta">Fonte: {recentFires.data.source}</div>
            </div>
          )}

          {facilities.enabled && facilities.data && facilities.data.returned > 0 && (
            <div className="legend-subblock">
              <div className="legend-sub-title">
                <strong>{facilities.chain === "soja" ? "Silos de soja" : "Frigoríficos"}</strong>
                <span>{scope(facilities.code, facilities.uf, facilities.bioma)}</span>
              </div>
              <div className="legend-meta">
                Cada ponto é uma instalação cadastrada. {facilities.data.returned} de {facilities.data.total} no mapa.
              </div>
            </div>
          )}
          {rasterActive && (
            <div className="legend-subblock">
              <div className="legend-sub-title">
                <strong>Uso da terra · MapBiomas</strong>
                <span>{rasterYear}</span>
              </div>
              <div className="legend-meta">
                {activeRasterClasses.length === 1 && activeRasterClasses[0] === 39
                  ? "Área de soja"
                  : activeRasterClasses.length > 0
                    ? "Classes selecionadas"
                    : "Todas as classes de cobertura do solo"} · Resolução de 30 m
              </div>
              {rasterSwatches.length > 0 && (
                <div className="legend-swatches-grid">
                  {rasterSwatches.map((cls) => (
                    <span key={cls.id} className="legend-swatch-item">
                      <span className="mapbiomas-dot" style={{ backgroundColor: cls.color }} aria-hidden="true" />
                      <span>{cls.label}</span>
                    </span>
                  ))}
                </div>
              )}
              {rasterStatus.loading && <div className="legend-status" role="status">Carregando imagens…</div>}
              {rasterStatus.error && <div className="legend-status legend-status--warn" role="status">{rasterStatus.error}</div>}
            </div>
          )}

          {pendingLayers.map((layer) => (
            <div className="legend-subblock" role="status" key={layer.label}>
              <div className="legend-sub-title"><strong>{layer.label}</strong><span>{layer.period}</span></div>
              <div className="legend-meta">{layer.scope}</div>
                <div className={`legend-status${layer.error ? " legend-status--warn" : ""}`}>
                  {layer.loading ? "Carregando dados…"
                    : layer.error ? `Dados indisponíveis. ${layer.error}`
                    : "Sem registros neste recorte."}
                </div>
              </div>
            ))}
            </>
          )}
        </aside>
      )}

      {/* Sentinel-2 Before/After comparison card for clicked DETER alert */}
      {selectedAlert && (
        <div
          ref={satDrag.containerRef}
          className={`satellite-compare-card ${satDrag.isDragging ? "is-dragging" : ""}`}
          style={{ transform: `translate3d(${satDrag.offset.x}px, ${satDrag.offset.y}px, 0)` }}
          role="dialog"
          aria-label="Comparação Sentinel-2"
        >
          <header
            className="sat-card-head drag-handle-bar"
            title="Arraste para mover"
            {...satDrag.dragHandleProps}
          >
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
        <HelpButton placement="left"
          type="button"
          className="map-nav-btn"
          onClick={() => stepZoom(1.1)}
          aria-label="Aproximar mapa"
          help="Mostra mais detalhes do lugar no centro do mapa."
        >
          <Plus size={18} strokeWidth={2.2} />
        </HelpButton>
        <HelpButton placement="left"
          type="button"
          className="map-nav-btn"
          onClick={() => stepZoom(-1.1)}
          aria-label="Afastar mapa"
          help="Mostra uma área maior ao redor do centro do mapa."
        >
          <Minus size={18} strokeWidth={2.2} />
        </HelpButton>
        <HelpButton placement="left"
          type="button"
          className={`map-nav-btn map-nav-btn--text ${camera.pitch > 5 ? "is-active" : ""}`}
          onClick={toggle3D}
          aria-pressed={camera.pitch > 5}
          aria-label={camera.pitch > 5 ? "Voltar ao mapa 2D" : "Ver em 3D"}
          help={camera.pitch > 5 ? "Mostra o mapa de cima." : "Inclina o mapa para destacar o relevo e as colunas."}
        >
          {camera.pitch > 5 ? "2D" : "3D"}
        </HelpButton>
        {territorySelection && (
          <HelpButton placement="left"
            type="button"
            className="map-nav-btn"
            onClick={focusSelection}
            aria-label={`Voltar para ${territorySelection.name}`}
            help={`Centraliza o mapa em ${territorySelection.name}.`}
          >
            <Crosshair size={18} strokeWidth={2} />
          </HelpButton>
        )}
        <HelpButton placement="left"
          type="button"
          className="map-nav-btn"
          onClick={flyToGlobeHome}
          aria-label="Voltar para visão do planeta"
          help="Afasta a câmera para mostrar o planeta inteiro."
        >
          <Globe2 size={18} strokeWidth={2} />
        </HelpButton>
        <details className="map-touch-help">
          <summary className="map-nav-btn" aria-label="Ajuda dos controles do mapa">
            <CircleHelp size={18} aria-hidden="true" />
          </summary>
          <div className="map-touch-help-content">
            <strong>Controles do mapa</strong>
            <ul>
              <li><b>+ / −</b> aproxima ou afasta a visão.</li>
              <li><b>3D / 2D</b> inclina o mapa ou mostra a vista de cima.</li>
              {territorySelection && <li><b>Mira</b> centraliza em {territorySelection.name}.</li>}
              <li><b>Globo</b> volta à visão do planeta.</li>
            </ul>
          </div>
        </details>
        <HelpButton
          placement="left"
          type="button"
          className={`map-nav-btn ${mapProjection === "mercator" ? "is-active" : ""}`}
          onClick={toggleMapProjection}
          aria-pressed={mapProjection === "mercator"}
          aria-label={mapProjection === "mercator" ? "Voltar para visão de globo" : "Alternar para mapa plano"}
          help={mapProjection === "mercator" ? "Volta à projeção de globo." : "Mostra o mapa em projeção plana."}
        >
          <MapIcon size={18} strokeWidth={2} />
        </HelpButton>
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
