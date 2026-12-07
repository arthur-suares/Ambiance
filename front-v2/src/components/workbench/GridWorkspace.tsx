import React, { useRef } from "react";
import {
  Clock3,
  ArrowDown,
  ArrowUp,
  BarChart3,
  ChevronsUpDown,
  LayoutGrid,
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
    toggleMaximize,
    setLayoutMode,
    focusWindow,
    closeWindow,
  } = useWorkspace();

  const draggingSplitRef = useRef(false);

  const visible = [...windows]
    .filter((w) => !w.minimized)
    .sort((a, b) => a.gridOrder - b.gridOrder);
  const hasMaximized = visible.some((w) => w.maximized);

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
        className={`grid-panel ${dashboardExpanded ? "is-dash-expanded" : ""} ${hasMaximized ? "has-maximized" : ""}`}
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
              const bobState = win.type === "chat" ? deriveBobState(win) : null;
              const bobBusy = bobState === "thinking" || bobState === "working" || bobState === "done";
              return (
                <section
                  key={win.id}
                  className={`grid-card ${isDash && dashboardExpanded ? "is-expanded" : ""} ${
                    win.maximized ? "is-maximized" : ""
                  }`}
                  aria-label={win.title}
                >
                  <header className="card-header">
                    <div className="card-title-group">
                      <span
                        className={`card-type-badge ${win.type === "chat" ? "is-bob-badge" : ""} ${
                          bobBusy ? "is-bob-active" : ""
                        }`}
                        aria-hidden="true"
                      >
                        {win.type === "chat" && bobState ? (
                          <BobMiniIcon state={bobState} size={20} />
                        ) : (
                          <Icon size={15} />
                        )}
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
                          aria-label={dashboardExpanded ? "Restaurar altura do dashboard" : "Expandir altura na grade"}
                          title={dashboardExpanded ? "Restaurar altura na grade" : "Expandir altura na grade"}
                        >
                          <ChevronsUpDown size={14} aria-hidden="true" />
                        </button>
                      )}

                      <button
                        type="button"
                        className="card-action-btn is-active-pin"
                        onClick={() => {
                          setLayoutMode("free");
                          focusWindow(win.id);
                        }}
                        aria-pressed={true}
                        aria-label={`Soltar ${win.title} para modo livre`}
                        title="Na grade (clique para voltar ao modo livre)"
                      >
                        <LayoutGrid size={14} aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        className={`card-action-btn ${win.maximized ? "is-active-pin" : ""}`}
                        onClick={() => toggleMaximize(win.id)}
                        aria-pressed={Boolean(win.maximized)}
                        aria-label={win.maximized ? `Restaurar ${win.title}` : `Expandir ${win.title} para tela toda`}
                        title={win.maximized ? "Restaurar na grade" : "Expandir para tela toda"}
                      >
                        {win.maximized ? (
                          <Minimize2 size={14} aria-hidden="true" />
                        ) : (
                          <Maximize2 size={14} aria-hidden="true" />
                        )}
                      </button>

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
                    {win.type === "evolution" && <EvolutionModule win={win} />}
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
