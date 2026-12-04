import React from "react";
import { BarChart3, Map as MapIcon, MessageSquare, StickyNote, X } from "lucide-react";
import { useWorkspace } from "../../state/useWorkspaceStore";
import { ChatModule } from "../modules/ChatModule";
import { DashboardModule } from "../modules/DashboardModule";
import { NoteModule } from "../modules/NoteModule";

const ICONS = {
  chat: MessageSquare,
  note: StickyNote,
  dashboard: BarChart3,
};

export const MobileModuleBar: React.FC = () => {
  const {
    windows,
    activeMobileModuleId,
    setActiveMobileModuleId,
    closeWindow,
  } = useWorkspace();

  if (windows.length === 0) return null;

  const activeWin = windows.find((w) => w.id === activeMobileModuleId) ?? null;

  return (
    <div className="mobile-modules-layer">
      <div className="mobile-module-switcher" role="tablist" aria-label="Módulos abertos">
        <button
          type="button"
          role="tab"
          aria-selected={activeWin === null}
          className={`mobile-mod-pill ${activeWin === null ? "is-active" : ""}`}
          onClick={() => setActiveMobileModuleId(null)}
        >
          <MapIcon size={15} aria-hidden="true" />
          <span>Mapa</span>
        </button>

        {windows.map((w) => {
          const Icon = ICONS[w.type];
          const selected = activeWin?.id === w.id;
          return (
            <button
              key={w.id}
              type="button"
              role="tab"
              aria-selected={selected}
              className={`mobile-mod-pill ${selected ? "is-active" : ""}`}
              onClick={() => setActiveMobileModuleId(w.id)}
            >
              <Icon size={15} aria-hidden="true" />
              <span>{w.title}</span>
            </button>
          );
        })}
      </div>

      {activeWin && (
        <section className="mobile-module-sheet" aria-label={activeWin.title}>
          <header className="card-header">
            <div className="card-title-group">
              <h3 className="card-title">{activeWin.title}</h3>
            </div>
            <div className="card-actions">
              <button
                type="button"
                className="card-action-btn"
                onClick={() => setActiveMobileModuleId(null)}
                aria-label="Voltar para o mapa"
              >
                <MapIcon size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="card-action-btn"
                onClick={() => closeWindow(activeWin.id)}
                aria-label={`Fechar ${activeWin.title}`}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
          </header>
          <div className="card-body">
            {activeWin.type === "chat" && <ChatModule win={activeWin} />}
            {activeWin.type === "note" && <NoteModule win={activeWin} />}
            {activeWin.type === "dashboard" && <DashboardModule win={activeWin} />}
          </div>
        </section>
      )}
    </div>
  );
};
