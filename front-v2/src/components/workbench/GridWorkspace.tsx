import React, { useRef } from "react";
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Maximize2,
  MessageSquare,
  Minimize2,
  Minus,
  Pin,
  PinOff,
  StickyNote,
  X,
} from "lucide-react";
import { useWorkspace } from "../../state/useWorkspaceStore";
import { ChatModule } from "../modules/ChatModule";
import { DashboardModule } from "../modules/DashboardModule";
import { NoteModule } from "../modules/NoteModule";

const ICONS = {
  chat: MessageSquare,
  note: StickyNote,
  dashboard: BarChart3,
};

export const GridWorkspace: React.FC = () => {
  const {
    windows,
    gridSplitWidth,
    setGridSplitWidth,
    dashboardExpanded,
    toggleDashboardExpanded,
    reorderGridWindow,
    togglePin,
    toggleMinimize,
    closeWindow,
  } = useWorkspace();

  const draggingSplitRef = useRef(false);

  const visible = [...windows]
    .filter((w) => !w.minimized)
    .sort((a, b) => a.gridOrder - b.gridOrder);

  const onSplitterPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    draggingSplitRef.current = true;
    const startX = e.clientX;
    const startWidth = gridSplitWidth;

    const onMove = (ev: PointerEvent) => {
      if (!draggingSplitRef.current) return;
      const dx = startX - ev.clientX;
      setGridSplitWidth(startWidth + dx);
    };

    const onUp = () => {
      draggingSplitRef.current = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Ajustar largura do painel de módulos"
        aria-valuenow={gridSplitWidth}
        tabIndex={0}
        className="grid-splitter"
        onPointerDown={onSplitterPointerDown}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            setGridSplitWidth(gridSplitWidth + 32);
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            setGridSplitWidth(gridSplitWidth - 32);
          }
        }}
      >
        <span className="splitter-grip" aria-hidden="true" />
      </div>

      <aside
        className={`grid-panel ${dashboardExpanded ? "is-dash-expanded" : ""}`}
        style={{ width: `${gridSplitWidth}px` }}
        aria-label="Módulos em modo grade"
      >
        {visible.length === 0 ? (
          <div className="grid-empty">
            <p>Nenhum módulo aberto.</p>
            <small>Use o botão verde “+” no mapa para abrir Chat, Nota ou Dashboard.</small>
          </div>
        ) : (
          <div className="grid-cards-list">
            {visible.map((win, idx) => {
              const Icon = ICONS[win.type];
              const isDash = win.type === "dashboard";
              return (
                <section
                  key={win.id}
                  className={`grid-card ${isDash && dashboardExpanded ? "is-expanded" : ""}`}
                  aria-label={win.title}
                >
                  <header className="card-header">
                    <div className="card-title-group">
                      <span className="card-type-badge" aria-hidden="true">
                        <Icon size={15} />
                      </span>
                      <h3 className="card-title">{win.title}</h3>
                    </div>

                    <div className="card-actions">
                      <button
                        type="button"
                        className="card-action-btn"
                        onClick={() => reorderGridWindow(win.id, "up")}
                        disabled={idx === 0}
                        aria-label={`Mover ${win.title} para cima`}
                        title="Mover para cima"
                      >
                        <ArrowUp size={14} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="card-action-btn"
                        onClick={() => reorderGridWindow(win.id, "down")}
                        disabled={idx === visible.length - 1}
                        aria-label={`Mover ${win.title} para baixo`}
                        title="Mover para baixo"
                      >
                        <ArrowDown size={14} aria-hidden="true" />
                      </button>

                      {isDash && (
                        <button
                          type="button"
                          className={`card-action-btn ${dashboardExpanded ? "is-active-pin" : ""}`}
                          onClick={toggleDashboardExpanded}
                          aria-pressed={dashboardExpanded}
                          aria-label={dashboardExpanded ? "Restaurar altura do dashboard" : "Ampliar dashboard"}
                          title={dashboardExpanded ? "Restaurar altura" : "Ampliar dashboard"}
                        >
                          {dashboardExpanded ? (
                            <Minimize2 size={14} aria-hidden="true" />
                          ) : (
                            <Maximize2 size={14} aria-hidden="true" />
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        className={`card-action-btn ${win.pinned ? "is-active-pin" : ""}`}
                        onClick={() => togglePin(win.id)}
                        aria-pressed={win.pinned}
                        aria-label={win.pinned ? "Desafixar" : "Fixar"}
                        title={win.pinned ? "Fixado" : "Fixar"}
                      >
                        {win.pinned ? (
                          <Pin size={14} aria-hidden="true" />
                        ) : (
                          <PinOff size={14} aria-hidden="true" />
                        )}
                      </button>

                      <button
                        type="button"
                        className="card-action-btn"
                        onClick={() => toggleMinimize(win.id)}
                        aria-label={`Minimizar ${win.title}`}
                        title="Minimizar"
                      >
                        <Minus size={14} aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        className="card-action-btn"
                        onClick={() => closeWindow(win.id)}
                        aria-label={`Fechar ${win.title}`}
                        title="Fechar"
                      >
                        <X size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </header>

                  <div className="card-body">
                    {win.type === "chat" && <ChatModule win={win} />}
                    {win.type === "note" && <NoteModule win={win} />}
                    {win.type === "dashboard" && <DashboardModule win={win} />}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </aside>
    </>
  );
};
