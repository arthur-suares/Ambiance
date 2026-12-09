import React from "react";
import { Clock3, BarChart3, Map as MapIcon, MessageSquare, Minimize2, StickyNote, X } from "lucide-react";
import { useWorkspace } from "../../state/useWorkspaceStore";
import { ChatModule } from "../modules/ChatModule";
import { EvolutionModule } from "../modules/EvolutionModule";
import { DashboardModule } from "../modules/DashboardModule";
import { NoteModule } from "../modules/NoteModule";
import { BobMiniIcon, deriveBobState } from "../ui/ai-agent-mascot";

const ICONS = {
  chat: MessageSquare,
  note: StickyNote,
  dashboard: BarChart3,
  evolution: Clock3,
};

export const MobileModuleBar: React.FC = () => {
  const {
    windows,
    activeMobileModuleId,
    setActiveMobileModuleId,
    closeWindow,
    toggleMaximize,
  } = useWorkspace();

  const availableWindows = windows.filter((w) => !w.historyOnly);
  if (availableWindows.length === 0) return null;

  const activeWin = availableWindows.find((w) => w.id === activeMobileModuleId) ?? null;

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

        {availableWindows.map((w) => {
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
              {w.type === "chat" ? (
                <BobMiniIcon state={deriveBobState(w)} size={17} />
              ) : (
                <Icon size={15} aria-hidden="true" />
              )}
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
              {activeWin.type === "chat" && activeWin.maximized && (
                <button
                  type="button"
                  className="card-action-btn"
                  onClick={() => toggleMaximize(activeWin.id)}
                  aria-label="Restaurar janela da conversa"
                >
                  <Minimize2 size={15} aria-hidden="true" />
                </button>
              )}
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
            {activeWin.type === "chat" && <ChatModule key={activeWin.id} win={activeWin} />}
            {activeWin.type === "note" && <NoteModule win={activeWin} />}
            {activeWin.type === "dashboard" && <DashboardModule win={activeWin} />}
            {activeWin.type === "evolution" && <EvolutionModule win={activeWin} />}
          </div>
        </section>
      )}
    </div>
  );
};
