import React, { useRef, useState } from "react";
import {
  Clock3,
  ArrowDown,
  ArrowUp,
  BarChart3,
  FoldVertical,
  LayoutGrid,
  Maximize2,
  MessageSquare,
  Minimize2,
  Minus,
  Pin,
  PinOff,
  StickyNote,
  UnfoldVertical,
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

const MIN_CARD_HEIGHT = 220;
const DEFAULT_MULTI_CARD_HEIGHT = 420;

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
  const [cardHeights, setCardHeights] = useState<Record<string, number>>({});
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});

  const visible = [...windows]
    .filter((w) => !w.minimized)
    .sort((a, b) => a.gridOrder - b.gridOrder);
  const hasMaximized = visible.some((w) => w.maximized);

  const maxCardHeight = () => Math.max(480, Math.round((window.innerHeight || 900) - 36));

  const setCardHeight = (winId: string, nextHeight: number) => {
    const clamped = Math.max(MIN_CARD_HEIGHT, Math.min(maxCardHeight(), Math.round(nextHeight)));
    setCardHeights((prev) => ({ ...prev, [winId]: clamped }));
  };

  const toggleCardExpanded = (winId: string, isDash: boolean) => {
    if (isDash) {
      toggleDashboardExpanded();
      setCardHeights((prev) => {
        const next = { ...prev };
        delete next[winId];
        return next;
      });
      return;
    }
    setExpandedCards((prev) => ({ ...prev, [winId]: !prev[winId] }));
    setCardHeights((prev) => {
      const next = { ...prev };
      delete next[winId];
      return next;
    });
  };

  const onCardResizePointerDown = (winId: string, e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const cardEl = e.currentTarget.closest(".grid-card") as HTMLElement | null;
    const startY = e.clientY;
    const startHeight = cardEl?.getBoundingClientRect().height || cardHeights[winId] || DEFAULT_MULTI_CARD_HEIGHT;

    const onMove = (ev: PointerEvent) => {
      setCardHeight(winId, startHeight + (ev.clientY - startY));
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const onSplitterPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    draggingSplitRef.current = true;
    const startX = e.clientX;
    const startWidth = gridSplitWidth;
    let rafId = 0;
    let pendingWidth = startWidth;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const flushWidth = () => {
      rafId = 0;
      setGridSplitWidth(pendingWidth);
    };

    const onMove = (ev: PointerEvent) => {
      if (!draggingSplitRef.current) return;
      pendingWidth = startWidth + (startX - ev.clientX);
      if (!rafId) {
        rafId = requestAnimationFrame(flushWidth);
      }
    };

    const onUp = () => {
      draggingSplitRef.current = false;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      setGridSplitWidth(pendingWidth);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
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
          <div className={`grid-cards-list ${visible.length === 1 ? "is-single" : ""}`}>
            {visible.map((win, idx) => {
              const Icon = ICONS[win.type];
              const isDash = win.type === "dashboard";
              const bobState = win.type === "chat" ? deriveBobState(win) : null;
              const bobBusy = bobState === "thinking" || bobState === "working" || bobState === "done";
              const isExpanded = isDash ? dashboardExpanded : Boolean(expandedCards[win.id]);
              const customHeight = cardHeights[win.id];
              const isSingleAuto = visible.length === 1 && customHeight == null;
              const cardStyle: React.CSSProperties | undefined =
                !win.maximized && customHeight != null
                  ? { height: `${customHeight}px`, minHeight: `${MIN_CARD_HEIGHT}px`, maxHeight: "none" }
                  : undefined;
              return (
                <section
                  key={win.id}
                  className={`grid-card ${isExpanded ? "is-expanded" : ""} ${isSingleAuto ? "is-single-fill" : ""} ${
                    win.maximized ? "is-maximized" : ""
                  }`}
                  style={cardStyle}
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

                      <button
                        type="button"
                        className={`card-action-btn ${isExpanded ? "is-active-pin" : ""}`}
                        onClick={() => toggleCardExpanded(win.id, isDash)}
                        aria-pressed={isExpanded}
                        aria-label={isExpanded ? `Restaurar altura de ${win.title}` : `Ampliar altura de ${win.title}`}
                        title={isExpanded ? "Restaurar altura" : "Ampliar altura"}
                      >
                        {isExpanded ? (
                          <FoldVertical size={14} aria-hidden="true" />
                        ) : (
                          <UnfoldVertical size={14} aria-hidden="true" />
                        )}
                      </button>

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

                  {!win.maximized && (
                    <div
                      role="separator"
                      aria-orientation="horizontal"
                      aria-label={`Ajustar altura de ${win.title}`}
                      aria-valuenow={customHeight ?? DEFAULT_MULTI_CARD_HEIGHT}
                      tabIndex={0}
                      className="grid-card-resizer"
                      title="Arraste para redimensionar a altura (duplo clique para restaurar)"
                      onPointerDown={(e) => onCardResizePointerDown(win.id, e)}
                      onDoubleClick={() => {
                        setCardHeights((prev) => {
                          const next = { ...prev };
                          delete next[win.id];
                          return next;
                        });
                      }}
                      onKeyDown={(e) => {
                        const base = customHeight ?? DEFAULT_MULTI_CARD_HEIGHT;
                        if (e.key === "ArrowDown") {
                          e.preventDefault();
                          setCardHeight(win.id, base + 32);
                        } else if (e.key === "ArrowUp") {
                          e.preventDefault();
                          setCardHeight(win.id, base - 32);
                        }
                      }}
                    >
                      <span className="grid-card-resizer-grip" aria-hidden="true" />
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </aside>
    </>
  );
};
