import React from "react";
import { BookmarkCheck, Check, LayoutGrid, Move } from "lucide-react";
import { HelpButton } from "./HelpButton";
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
    selectedTerritories,
  } = useWorkspace();

  const canSave = Boolean(
    activeInvestigationId ||
      windows.length > 0 ||
      activeMeasurement ||
      territorySelection ||
      selectedTerritories.length > 0,
  );

  return (
    <div className="top-right-controls">
      {canSave && (
        <HelpButton
          type="button"
          className={`save-pill ${!isDirty && activeInvestigationId ? "is-saved" : ""}`}
          onClick={() => saveCurrentInvestigation()}
          help="Guarda o mapa, as camadas e os painéis atuais no navegador."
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
        </HelpButton>
      )}

      <div className="layout-switcher" role="group" aria-label="Modo de layout da mesa">
        <span className="layout-icon" aria-hidden="true">
          <LayoutGrid size={16} />
        </span>
        <HelpButton
          type="button"
          className={`layout-opt ${layoutMode === "free" ? "is-active" : ""}`}
          help="Permite mover os painéis livremente pela tela."
          aria-pressed={layoutMode === "free"}
          onClick={() => setLayoutMode("free")}
        >
          <Move size={14} aria-hidden="true" />
          <span>Livre</span>
        </HelpButton>
        <HelpButton
          type="button"
          className={`layout-opt ${layoutMode === "grid" ? "is-active" : ""}`}
          help="Organiza os painéis lado a lado."
          aria-pressed={layoutMode === "grid"}
          onClick={() => setLayoutMode("grid")}
        >
          <LayoutGrid size={14} aria-hidden="true" />
          <span>Grade</span>
        </HelpButton>
      </div>
    </div>
  );
};
