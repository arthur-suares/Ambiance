import React from "react";
import { Clock3, FolderKanban, History, Map as MapIcon, PlayCircle } from "lucide-react";
import { useWorkspace } from "../state/useWorkspaceStore";
import type { DrawerTab } from "../types";

const ITEMS: Array<{ id: Exclude<DrawerTab, null>; label: string; Icon: React.FC<{ size?: number }> }> = [
  { id: "map", label: "Mapa", Icon: MapIcon },
  { id: "investigations", label: "Meus mapas", Icon: FolderKanban },
  { id: "history", label: "Histórico", Icon: History },
  { id: "recents", label: "Recentes", Icon: Clock3 },
];

export const LeftRail: React.FC = () => {
  const { activeDrawer, setActiveDrawer, openTutorials, tutorialsOpen } = useWorkspace();

  return (
    <nav className="left-rail" aria-label="Navegação principal">
      <button
        type="button"
        className="rail-brand"
        onClick={() => window.location.assign("/")}
        title="Ambiance · Voltar à página inicial"
        aria-label="Ambiance · Voltar à página inicial"
      >
        <img className="brand-logo" src="/logo.png" alt="" aria-hidden="true" />
      </button>

      <div className="rail-items" role="tablist" aria-orientation="vertical">
        {ITEMS.map(({ id, label, Icon }) => {
          const active = activeDrawer === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              aria-expanded={active}
              className={`rail-btn ${active ? "is-active" : ""}`}
              onClick={() => setActiveDrawer(id)}
            >
              <span className="rail-icon" aria-hidden="true">
                <Icon size={20} />
              </span>
              <span className="rail-label">{label}</span>
            </button>
          );
        })}
      </div>

      <div className="rail-footer">
        <button
          type="button"
          className={`rail-btn ${tutorialsOpen ? "is-active" : ""}`}
          onClick={openTutorials}
          title="Tutoriais animados em vídeo"
        >
          <span className="rail-icon" aria-hidden="true">
            <PlayCircle size={20} />
          </span>
          <span className="rail-label">Tutoriais</span>
        </button>
      </div>
    </nav>
  );
};
