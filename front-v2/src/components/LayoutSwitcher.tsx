import React from "react";
import { BookmarkCheck, Check, LayoutGrid, Move } from "lucide-react";
import { useWorkspace } from "../state/useWorkspaceStore";

export const LayoutSwitcher: React.FC = () => {
  const {
    layoutMode,
    setLayoutMode,
    saveCurrentInvestigation,
    activeInvestigationId,
    isDirty,
    windows,
    activeMeasurement,
    territorySelection,
  } = useWorkspace();

  const canSave = Boolean(
    activeInvestigationId || windows.length > 0 || activeMeasurement || territorySelection,
  );

  return (
    <div className="top-right-controls">
      {canSave && (
        <button
          type="button"
          className={`save-pill ${!isDirty && activeInvestigationId ? "is-saved" : ""}`}
          onClick={() => saveCurrentInvestigation()}
          title="Salvar estado completo da investigação no navegador"
        >
          {!isDirty && activeInvestigationId ? (
            <>
              <Check size={15} aria-hidden="true" />
              <span>Salvo</span>
            </>
          ) : (
            <>
              <BookmarkCheck size={15} aria-hidden="true" />
              <span>Salvar{isDirty ? " *" : ""}</span>
            </>
          )}
        </button>
      )}

      <div className="layout-switcher" role="group" aria-label="Modo de layout da mesa">
        <span className="layout-icon" aria-hidden="true">
          <LayoutGrid size={16} />
        </span>
        <button
          type="button"
          className={`layout-opt ${layoutMode === "free" ? "is-active" : ""}`}
          aria-pressed={layoutMode === "free"}
          onClick={() => setLayoutMode("free")}
        >
          <Move size={14} aria-hidden="true" />
          <span>Livre</span>
        </button>
        <button
          type="button"
          className={`layout-opt ${layoutMode === "grid" ? "is-active" : ""}`}
          aria-pressed={layoutMode === "grid"}
          onClick={() => setLayoutMode("grid")}
        >
          <LayoutGrid size={14} aria-hidden="true" />
          <span>Grade</span>
        </button>
      </div>
    </div>
  );
};
