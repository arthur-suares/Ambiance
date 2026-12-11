import React, { useEffect, useState } from "react";
import {
  BarChart3,
  ChevronUp,
  Clock3,
  FileText,
  GripHorizontal,
  Layers,
  MapPin,
  MessageSquarePlus,
  MousePointerClick,
  Trash2,
  X,
} from "lucide-react";
import { useDraggable } from "../hooks/useDraggable";
import { useWorkspace } from "../state/useWorkspaceStore";

export const SelectionToolbar: React.FC = () => {
  const {
    selectionTool,
    selectedTerritories,
    municipalityGeoLoading,
    toggleSelectionTool,
    setSelectionGranularity,
    toggleSelectionMultiMode,
    removeSelectedTerritory,
    clearSelectedTerritories,
    attachSelectionToChat,
    openSelectionStudio,
    openEvolutionForSelection,
    setSelectionToolbarReserve,
  } = useWorkspace();

  const [collapsed, setCollapsed] = useState(false);
  const { containerRef, offset, isDragging, dragHandleProps, createOrbPointerDown } =
    useDraggable<HTMLElement>();

  const isVisible = selectionTool.active || selectedTerritories.length > 0;

  useEffect(() => {
    const isDesktop = typeof window !== "undefined" && window.innerWidth > 768;
    const el = containerRef.current;
    if (!isVisible || collapsed || !isDesktop || !el || offset.x < -120 || Math.abs(offset.y) >= 120) {
      setSelectionToolbarReserve(0);
      return;
    }

    const report = () => {
      if (!containerRef.current || collapsed || window.innerWidth <= 768) {
        setSelectionToolbarReserve(0);
        return;
      }
      const bottom = Math.ceil(containerRef.current.offsetTop + containerRef.current.offsetHeight);
      setSelectionToolbarReserve(bottom);
    };

    report();
    if (typeof ResizeObserver === "undefined") {
      return () => setSelectionToolbarReserve(0);
    }
    const ro = new ResizeObserver(report);
    ro.observe(el);
    window.addEventListener("resize", report);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", report);
      setSelectionToolbarReserve(0);
    };
  }, [isVisible, collapsed, offset.x, offset.y, selectedTerritories.length, selectionTool.active, setSelectionToolbarReserve, containerRef]);

  if (!isVisible) return null;

  const hasSelection = selectedTerritories.length > 0;
  const canOpenEvolution = selectedTerritories.length === 1;

  return (
    <aside
      ref={containerRef}
      className={`selection-toolbar ${isDragging ? "is-dragging" : ""} ${collapsed ? "is-collapsed" : ""}`}
      style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
      role="region"
      aria-label="Ferramenta de seleção territorial"
    >
      {collapsed ? (
        <button
          type="button"
          className="collapsed-orb-btn drag-handle-bar"
          onPointerDown={createOrbPointerDown(() => setCollapsed(false))}
          onClick={(e) => {
            if (e.detail === 0) setCollapsed(false);
          }}
          aria-label={
            hasSelection
              ? `Expandir seleção territorial (${selectedTerritories.length} selecionado(s))`
              : "Expandir seleção territorial"
          }
          title={
            hasSelection
              ? `Seleção territorial · ${selectedTerritories.length} selecionado(s) (arraste para mover)`
              : "Seleção territorial (arraste para mover)"
          }
        >
          <MousePointerClick size={20} aria-hidden="true" />
          {hasSelection && <span className="collapsed-orb-badge">{selectedTerritories.length}</span>}
        </button>
      ) : (
        <>
          <div
            className="selection-toolbar-top drag-handle-bar"
            title="Arraste para mover a barra"
            {...dragHandleProps}
          >
            <div className="selection-toolbar-title">
              <GripHorizontal size={14} className="drag-grip-icon" aria-hidden="true" />
              <MousePointerClick size={15} aria-hidden="true" />
              <strong>Seleção territorial</strong>
              {hasSelection && (
                <span className="selection-live-badge">{selectedTerritories.length} selecionado(s)</span>
              )}
              {!hasSelection && selectionTool.active && (
                <span className="selection-live-badge">Ativa</span>
              )}
            </div>

            <div className="selection-toolbar-head-actions">
              <button
                type="button"
                className="card-action-btn"
                onClick={() => setCollapsed(true)}
                aria-label="Recolher barra de seleção"
                title="Recolher para ícone"
              >
                <ChevronUp size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="card-action-btn"
                onClick={() => toggleSelectionTool(false)}
                aria-label={selectionTool.active ? "Pausar ferramenta de seleção" : "Fechar barra de seleção"}
                title={selectionTool.active ? "Sair do modo de seleção no mapa" : "Fechar"}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="selection-mode-group" role="group" aria-label="Granularidade da seleção">
            <button
              type="button"
              className={`selection-pill-btn ${selectionTool.granularity === "municipality" ? "is-active" : ""}`}
              onClick={() => {
                setSelectionGranularity("municipality");
                if (!selectionTool.active) toggleSelectionTool(true);
              }}
              aria-pressed={selectionTool.granularity === "municipality"}
            >
              Municípios
            </button>
            <button
              type="button"
              className={`selection-pill-btn ${selectionTool.granularity === "state" ? "is-active" : ""}`}
              onClick={() => {
                setSelectionGranularity("state");
                if (!selectionTool.active) toggleSelectionTool(true);
              }}
              aria-pressed={selectionTool.granularity === "state"}
            >
              Estados
            </button>
            <button
              type="button"
              className={`selection-pill-btn ${selectionTool.multiMode ? "is-active" : ""}`}
              onClick={toggleSelectionMultiMode}
              aria-pressed={selectionTool.multiMode}
              title="Ativa seleção múltipla sem precisar segurar Shift ou Ctrl"
            >
              <Layers size={13} aria-hidden="true" />
              <span>Multi-seleção</span>
            </button>
            {selectionTool.active && selectionTool.granularity === "municipality" && municipalityGeoLoading && (
              <span className="selection-live-badge">Carregando divisas…</span>
            )}
          </div>

          {!hasSelection && (
            <p className="selection-toolbar-hint">
              {selectionTool.active
                ? `Clique no mapa para marcar ${selectionTool.granularity === "state" ? "estados" : "municípios"} (Shift/Ctrl para vários).`
                : "Reative a seleção para marcar territórios no mapa."}
            </p>
          )}

          {hasSelection && (
            <div className="selection-chips-wrap" aria-label="Territórios selecionados">
              {selectedTerritories.map((item) => (
                <span key={`${item.kind}-${item.code}`} className="selection-chip">
                  <MapPin size={12} aria-hidden="true" />
                  <span>
                    {item.kind === "state" ? `${item.name} (${item.code})` : `${item.name}, ${item.uf}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeSelectedTerritory(item.kind, item.code)}
                    aria-label={`Remover ${item.name}`}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </span>
              ))}
              <button
                type="button"
                className="selection-clear-btn"
                onClick={clearSelectedTerritories}
                title="Limpar todos os territórios selecionados"
              >
                <Trash2 size={12} aria-hidden="true" />
                <span>Limpar</span>
              </button>
            </div>
          )}

          <div className="selection-toolbar-actions">
            {!selectionTool.active && (
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => toggleSelectionTool(true)}
              >
                <MousePointerClick size={14} aria-hidden="true" />
                <span>Selecionar no mapa</span>
              </button>
            )}
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={!hasSelection}
              onClick={attachSelectionToChat}
            >
              <MessageSquarePlus size={14} aria-hidden="true" />
              <span>Adicionar ao chat IA</span>
            </button>
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={!hasSelection}
              onClick={() => openSelectionStudio("dashboard")}
            >
              <BarChart3 size={14} aria-hidden="true" />
              <span>Dashboard</span>
            </button>
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={!hasSelection}
              onClick={() => openSelectionStudio("report")}
            >
              <FileText size={14} aria-hidden="true" />
              <span>Relatório MD / PDF</span>
            </button>
            {canOpenEvolution && (
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => void openEvolutionForSelection()}
              >
                <Clock3 size={14} aria-hidden="true" />
                <span>Evolução</span>
              </button>
            )}
          </div>
        </>
      )}
    </aside>
  );
};
