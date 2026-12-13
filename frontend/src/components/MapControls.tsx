import React, { useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  CircleHelp,
  Crosshair,
  Flame,
  Focus,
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
import {
  binDeterHexagons,
  DETER_COLUMN_SCALE_MAX,
  DETER_COLUMN_SCALE_MIN,
  DETER_COLUMN_SCALE_STEP,
  deterSingleUf,
  hexColor,
} from "./deterHex";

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
    toggleFocusMode,
    focusMode,
    focusPlace,
    toggleMapProjection,
    mapProjection,
    camera,
    flyToGlobeHome,
    setLayerSetting,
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
  // Escala dos cilindros do DETER: a mesma grade e as mesmas cores do mapa (deterHex).
  const deterHexScale = useMemo(() => {
    if (deter.mode !== "hex" || !deter.data?.points?.length) return null;
    const { maxCount, radiusKm } = binDeterHexagons(deter.data.points, layers.deterColumnScale ?? 1);
    if (maxCount <= 0) return null;
    // A cor vem da raiz da fração: o meio da barra é 1/4 do máximo.
    const stops = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const [r, g, b] = hexColor(t);
      return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}) ${t * 100}%`;
    });
    return {
      maxCount,
      midCount: Math.max(1, Math.round(maxCount / 4)),
      radiusKm,
      gradient: `linear-gradient(90deg, ${stops.join(", ")})`,
      uf: deterSingleUf(deter.uf, deter.data.points),
    };
  }, [deter.mode, deter.uf, deter.data, layers.deterColumnScale]);
  // Resumo do lugar em foco (modo foco): o que as camadas abertas dizem sobre ele.
  const focusSummary = useMemo(() => {
    if (!focusMode || !focusPlace) return null;
    const isMun = focusPlace.kind === "municipality";
    const inPlace = (code: string) => (isMun ? code === focusPlace.code : code.startsWith(focusPlace.ufCode));
    const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    const lines: { label: string; value: string; note?: string }[] = [];
    const pct = (x: number) =>
      x > 0 && x < 0.1 ? "menos de 0,1%" : `${x.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

    const ch = choropleth.enabled ? choropleth.data : null;
    if (ch && ch.count > 0) {
      const unit = ch.meta.unit;
      const label = ch.meta.label.replace(/\s*\(.*\)\s*$/, "");
      const entries = Object.entries(ch.values).filter(([, v]) => typeof v === "number");
      const total = entries.reduce((acc, [, v]) => acc + v, 0);
      if (isMun) {
        const v = ch.values[focusPlace.code];
        if (typeof v === "number") {
          const rank = entries.filter(([, other]) => other > v).length + 1;
          const share = total > 0 ? (v / total) * 100 : 0;
          lines.push({
            label,
            value: formatHa(v, true, unit),
            note: `${rank}º de ${entries.length.toLocaleString("pt-BR")} municípios do recorte · ${pct(share)} do total`,
          });
        } else {
          lines.push({ label, value: "Sem dado", note: `Sem valor em ${ch.year}` });
        }
      } else {
        const own = entries.filter(([code]) => inPlace(code));
        const sum = own.reduce((acc, [, v]) => acc + v, 0);
        const share = total > 0 ? (sum / total) * 100 : 0;
        const best = (ch.top ?? []).find((t) => t.uf === focusPlace.uf);
        lines.push({
          label,
          value: formatHa(sum, true, unit),
          note:
            `${own.length.toLocaleString("pt-BR")} municípios com dado · ${pct(share)} do total` +
            (best ? ` · maior: ${best.name} (${formatHa(best.value, true, unit)})` : ""),
        });
      }
    }

    const dt = deter.enabled ? deter.data : null;
    if (dt && dt.points.length) {
      const pts = dt.points.filter((pt) =>
        isMun
          ? String(pt.code) === focusPlace.code ||
            (norm(pt.municipio ?? "") === norm(focusPlace.name) && pt.uf === focusPlace.uf)
          : pt.uf === focusPlace.uf || String(pt.code).startsWith(focusPlace.ufCode),
      );
      const area = pts.reduce((acc, pt) => acc + (pt.area_km2 || 0), 0);
      lines.push({
        label: "Alertas DETER",
        value: pts.length.toLocaleString("pt-BR"),
        note: pts.length ? `${formatHa(area, true, "km²")} desmatados` : "Nenhum alerta no lugar em foco",
      });
    }

    const fl = flows.enabled ? flows.data : null;
    if (fl && fl.arcs.length) {
      const arcs = fl.arcs.filter((a) => (isMun ? a.origin_code === focusPlace.code : a.origin_uf === focusPlace.uf));
      const volume = arcs.reduce((acc, a) => acc + (a.volume_t || 0), 0);
      lines.push({
        label: "Rotas de exportação",
        value: arcs.length.toLocaleString("pt-BR"),
        note: arcs.length ? `${formatCompactHa(volume)} t saindo daqui` : "Nenhuma rota sai daqui",
      });
    }
    return { place: focusPlace, lines };
  }, [focusMode, focusPlace, choropleth, deter, flows]);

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
    focusSummary ||
    (territorySelection && layers.municipalitySelection) || rasterActive || pendingLayers.length ||
      (activeMeasurement && layers.measurementChoropleth) ||
      (choropleth.enabled && choropleth.data?.count) ||
      (flows.enabled && flows.data?.arcs.length) ||
      (deter.enabled && deter.data?.returned) ||
      (recentFires.enabled && recentFires.data?.returned) ||
      (facilities.enabled && facilities.data?.returned),
  );

  // Enquanto o Bob pensa, a visualização anterior fica escondida no mapa (MapCanvas); a legenda dela também.
  const answerPending = windows.some((w) => w.chat?.messages[w.chat.messages.length - 1]?.pending);

  const evolutionWindowOpen = Boolean(
    evolution && windows.some((w) => w.id === evolution.windowId && !w.minimized),
  );
  const showTemporalLegend = Boolean(
    evolution && temporalFrame && (!evolutionWindowOpen || rasterActive),
  );

  return (
    <>
      {!answerPending && showTemporalLegend && evolution && temporalFrame && (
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
      {!answerPending && hasAnyLegendBlock && !temporalFrame && (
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
          {focusSummary ? (
            <div className="legend-block legend-focus">
              <div className="legend-header">
                <span className="legend-badge legend-badge--select">
                  {focusSummary.place.kind === "municipality" ? "Município em foco" : "Estado em foco"}
                </span>
              </div>
              <div className="legend-place">
                <strong>
                  {focusSummary.place.name}
                  {focusSummary.place.kind === "municipality" ? `, ${focusSummary.place.uf}` : ""}
                </strong>
              </div>
              {focusSummary.lines.length ? (
                focusSummary.lines.map((line) => (
                  <div key={line.label} className="legend-focus-row">
                    <span className="legend-focus-label">{line.label}</span>
                    <span className="legend-focus-value">{line.value}</span>
                    {line.note && <span className="legend-focus-note">{line.note}</span>}
                  </div>
                ))
              ) : (
                <div className="legend-meta">Nenhuma camada com dados por município aberta.</div>
              )}
            </div>
          ) : activeMeasurement && layers.measurementChoropleth ? (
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
              {deter.mode === "hex" && deterHexScale ? (
                <div className="legend-scale" aria-label="Escala de alertas por cilindro">
                  <div className="legend-scale-bar" style={{ background: deterHexScale.gradient }} aria-hidden="true" />
                  <div className="legend-scale-ticks">
                    <span>1</span>
                    {deterHexScale.midCount > 1 && deterHexScale.midCount < deterHexScale.maxCount && (
                      <span>{deterHexScale.midCount.toLocaleString("pt-BR")}</span>
                    )}
                    <span>{deterHexScale.maxCount.toLocaleString("pt-BR")}</span>
                  </div>
                  <div className="legend-scale-caption">alertas por cilindro</div>
                  <div className="legend-meta">
                    <span>
                      {`Cada cilindro agrupa os alertas num raio de ~${deterHexScale.radiusKm.toLocaleString("pt-BR", { maximumFractionDigits: 0 })} km. ` +
                        `Cor mais escura indica mais alertas; em 3D, a altura é proporcional à quantidade ` +
                        `(o mais alto tem ${deterHexScale.maxCount.toLocaleString("pt-BR")}).`}
                    </span>
                  </div>
                  <DeterColumnScaleSlider
                    value={layers.deterColumnScale ?? 1}
                    onChange={(v) => setLayerSetting("deterColumnScale", v)}
                  />
                  {deterHexScale.uf && (
                    <div className="legend-meta">Linhas finas: divisas dos municípios de {deterHexScale.uf}.</div>
                  )}
                </div>
              ) : (
                <div className="legend-meta">Cada ponto é um alerta. Toque ou clique para comparar imagens.</div>
              )}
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
        <HelpButton placement="left"
          type="button"
          className={`map-nav-btn ${focusMode ? "is-active" : ""}`}
          onClick={() => toggleFocusMode()}
          aria-pressed={focusMode}
          aria-label={focusMode ? "Sair do modo foco" : "Modo foco: focar num estado ou município"}
          help={
            focusMode
              ? "Desligue para voltar à visão da resposta."
              : "Com o botão pressionado, clique num estado para focar nele; depois, num município."
          }
        >
          <Focus size={18} strokeWidth={2} />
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
              <li><b>Foco</b> (pressionado): clique num estado e depois num município para focar só nele. Desligue para voltar à resposta.</li>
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

/** Controle da grossura dos cilindros do DETER: botões − / + e barra deslizante, com "auto". */
export const DeterColumnScaleSlider: React.FC<{ value: number; onChange: (value: number) => void }> = ({
  value,
  onChange,
}) => {
  const clamp = (v: number) =>
    Math.min(
      DETER_COLUMN_SCALE_MAX,
      Math.max(DETER_COLUMN_SCALE_MIN, Number((Math.round(v / DETER_COLUMN_SCALE_STEP) * DETER_COLUMN_SCALE_STEP).toFixed(2))),
    );
  // Botões: passos menores abaixo do tamanho automático, onde cada décimo muda bastante.
  const stepDown = value > 1 ? 0.25 : 0.1;
  const stepUp = value >= 1 ? 0.25 : 0.1;
  const label = value === 1 ? "automática" : `${value.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}×`;
  return (
    <div className="column-scale-control">
      <div className="column-scale-head">
        <span>Grossura dos cilindros</span>
        <span className="column-scale-value">{label}</span>
        {value !== 1 && (
          <button type="button" className="column-scale-reset" onClick={() => onChange(1)} title="Voltar ao tamanho automático">
            Auto
          </button>
        )}
      </div>
      <div className="column-scale-row">
        <button
          type="button"
          className="column-scale-btn"
          onClick={() => onChange(clamp(value - stepDown))}
          disabled={value <= DETER_COLUMN_SCALE_MIN}
          aria-label="Afinar cilindros"
          title="Afinar"
        >
          <Minus size={12} aria-hidden="true" />
        </button>
        <input
          type="range"
          min={DETER_COLUMN_SCALE_MIN}
          max={DETER_COLUMN_SCALE_MAX}
          step={DETER_COLUMN_SCALE_STEP}
          value={value}
          onChange={(e) => onChange(clamp(Number(e.target.value)))}
          aria-label="Grossura dos cilindros"
          aria-valuetext={label}
        />
        <button
          type="button"
          className="column-scale-btn"
          onClick={() => onChange(clamp(value + stepUp))}
          disabled={value >= DETER_COLUMN_SCALE_MAX}
          aria-label="Engrossar cilindros"
          title="Engrossar"
        >
          <Plus size={12} aria-hidden="true" />
        </button>
      </div>
      <div className="legend-meta">
        <span>Cilindros mais grossos juntam alertas de uma área maior.</span>
      </div>
    </div>
  );
};
