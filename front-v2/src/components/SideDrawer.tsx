import React from "react";
import { ChevronLeft, ChevronDown } from "lucide-react";
import { useWorkspace } from "../state/useWorkspaceStore";
import { HistoryPanel } from "./panels/HistoryPanel";
import { InvestigationsPanel } from "./panels/InvestigationsPanel";
import { MapPanel } from "./panels/MapPanel";
import { RecentsPanel } from "./panels/RecentsPanel";

const TITLES = {
  map: "Camadas do mapa",
  investigations: "Investigações",
  history: "Histórico",
  recents: "Recentes",
} as const;

export const SideDrawer: React.FC = () => {
  const { activeDrawer, setActiveDrawer } = useWorkspace();
  if (!activeDrawer) return null;

  return (
    <aside
      className="side-drawer"
      role="region"
      aria-label={TITLES[activeDrawer]}
    >
      <div className="drawer-mobile-handle" aria-hidden="true" />
      <header className="drawer-header">
        <h2>{TITLES[activeDrawer]}</h2>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setActiveDrawer(null)}
          aria-label={`Recolher ${TITLES[activeDrawer]}`}
          title="Recolher painel"
        >
          <ChevronLeft size={18} className="desktop-only-icon" aria-hidden="true" />
          <ChevronDown size={18} className="mobile-only-icon" aria-hidden="true" />
        </button>
      </header>

      <div className="drawer-body">
        {activeDrawer === "map" && <MapPanel />}
        {activeDrawer === "investigations" && <InvestigationsPanel />}
        {activeDrawer === "history" && <HistoryPanel />}
        {activeDrawer === "recents" && <RecentsPanel />}
      </div>
    </aside>
  );
};
