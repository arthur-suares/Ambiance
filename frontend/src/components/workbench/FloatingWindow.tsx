import React, { useLayoutEffect, useRef, useState } from "react";
import {
  Clock3,
  BarChart3,
  GripVertical,
  LayoutGrid,
  Maximize2,
  MessageSquare,
  Minimize2,
  Minus,
  Move,
  Pencil,
  Pin,
  PinOff,
  StickyNote,
  X,
} from "lucide-react";
import { clampRectToViewport, useWorkspace } from "../../state/useWorkspaceStore";
import type { WindowRect, WorkspaceWindow } from "../../types";
import { ChatModule } from "../modules/ChatModule";
import { EvolutionModule } from "../modules/EvolutionModule";
import { DashboardModule } from "../modules/DashboardModule";
import { NoteModule } from "../modules/NoteModule";
import { BobMiniIcon, deriveBobState } from "../ui/ai-agent-mascot";
import { genieMinimize, genieRestore, prewarmSnapshot } from "./genie";

interface FloatingWindowProps {
  win: WorkspaceWindow;
}

type ResizeDir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const TYPE_ICON = {
  chat: MessageSquare,
  note: StickyNote,
  dashboard: BarChart3,
  evolution: Clock3,
};

export const FloatingWindow: React.FC<FloatingWindowProps> = ({ win }) => {
  const {
    focusWindow,
    closeWindow,
    togglePin,
    toggleMinimize,
    toggleMaximize,
    sendWindowToGrid,
    updateFreeRect,
    renameWindow,
  } = useWorkspace();

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(win.title);
  const [kbdMenuOpen, setKbdMenuOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const dragStateRef = useRef<{
    mode: "drag" | ResizeDir;
    startX: number;
    startY: number;
    startRect: WindowRect;
  } | null>(null);

  // Efeito gênio: ao minimizar a janela é sugada até a bandeja; ao restaurar sai dela.
  const cardRef = useRef<HTMLElement | null>(null);
  const minimizingRef = useRef(false);

  useLayoutEffect(() => {
    const el = cardRef.current;
    const stop = el ? genieRestore(win.id, el) : null;
    return () => stop?.();
    // Só na montagem: é quando a janela volta da bandeja.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const minimizeWithGenie = () => {
    const el = cardRef.current;
    if (minimizingRef.current) return;
    if (!el) {
      toggleMinimize(win.id);
      return;
    }
    minimizingRef.current = true;
    void genieMinimize(win.id, el, win.type === "chat" ? "chat" : "orb", () => toggleMinimize(win.id));
  };

  // A foto da janela começa quando o mouse chega no botão, para o clique já ter ela pronta.
  const prewarmGenie = () => {
    if (cardRef.current) prewarmSnapshot(win.id, cardRef.current);
  };

  const Icon = TYPE_ICON[win.type];
  const bobState = win.type === "chat" ? deriveBobState(win) : null;
  const bobBusy = bobState === "thinking" || bobState === "working" || bobState === "done";

  const startPointerAction = (
    e: React.PointerEvent,
    mode: "drag" | ResizeDir,
  ) => {
    focusWindow(win.id);
    if (win.pinned || win.maximized) return;
    if ((e.target as HTMLElement).closest("button, input")) return;

    e.preventDefault();
    e.stopPropagation();
    const startRect = { ...win.freeRect };
    dragStateRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      startRect,
    };
    if (mode === "drag") setIsDragging(true);

    const onMove = (ev: PointerEvent) => {
      const ds = dragStateRef.current;
      if (!ds) return;
      const dx = ev.clientX - ds.startX;
      const dy = ev.clientY - ds.startY;
      const r = { ...ds.startRect };

      if (ds.mode === "drag") {
        updateFreeRect(win.id, clampRectToViewport({ ...r, x: r.x + dx, y: r.y + dy }));
        return;
      }

      const minW = 280;
      const minH = 220;
      if (ds.mode.includes("e")) r.width = Math.max(minW, ds.startRect.width + dx);
      if (ds.mode.includes("s")) r.height = Math.max(minH, ds.startRect.height + dy);
      if (ds.mode.includes("w")) {
        const nextW = Math.max(minW, ds.startRect.width - dx);
        r.x = ds.startRect.x + (ds.startRect.width - nextW);
        r.width = nextW;
      }
      if (ds.mode.includes("n")) {
        const nextH = Math.max(minH, ds.startRect.height - dy);
        r.y = ds.startRect.y + (ds.startRect.height - nextH);
        r.height = nextH;
      }
      updateFreeRect(win.id, clampRectToViewport(r));
    };

    const onUp = () => {
      dragStateRef.current = null;
      setIsDragging(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const nudgeRect = (dx: number, dy: number, dw = 0, dh = 0) => {
    if (win.pinned || win.maximized) return;
    updateFreeRect(
      win.id,
      clampRectToViewport({
        x: win.freeRect.x + dx,
        y: win.freeRect.y + dy,
        width: win.freeRect.width + dw,
        height: win.freeRect.height + dh,
      }),
    );
  };

  const onHeaderKeyDown = (e: React.KeyboardEvent) => {
    if (win.pinned || win.maximized) return;
    const step = 28;
    if (e.altKey && e.shiftKey) {
      if (e.key === "ArrowRight") {
        e.preventDefault();
        nudgeRect(0, 0, step, 0);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        nudgeRect(0, 0, -step, 0);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        nudgeRect(0, 0, 0, step);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        nudgeRect(0, 0, 0, -step);
      }
    } else if (e.altKey) {
      if (e.key === "ArrowRight") {
        e.preventDefault();
        nudgeRect(step, 0);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        nudgeRect(-step, 0);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        nudgeRect(0, step);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        nudgeRect(0, -step);
      }
    }
  };

  const commitTitle = () => {
    if (titleDraft.trim()) {
      renameWindow(win.id, titleDraft.trim());
    }
    setEditingTitle(false);
  };

  return (
    <section
      ref={cardRef}
      className={`floating-card ${win.pinned ? "is-pinned" : ""} ${win.maximized ? "is-maximized" : ""} ${isDragging ? "is-dragging" : ""}`}
      style={
        win.maximized
          ? undefined
          : {
              left: `${win.freeRect.x}px`,
              top: `${win.freeRect.y}px`,
              width: `${win.freeRect.width}px`,
              height: `${win.freeRect.height}px`,
              zIndex: win.zIndex,
            }
      }
      onPointerDown={() => focusWindow(win.id)}
      aria-label={win.title}
      data-window-id={win.id}
      data-window-type={win.type}
    >
      <header
        className={`card-header ${win.pinned ? "is-pinned" : ""}`}
        tabIndex={0}
        onPointerDown={(e) => startPointerAction(e, "drag")}
        onKeyDown={onHeaderKeyDown}
        title={
          win.maximized
            ? "Modo tela cheia"
            : win.pinned
              ? "Cartão fixado (posição travada; conteúdo editável)"
              : "Arraste para mover ou use Alt+Setas pelo teclado"
        }
      >
        <div className="card-title-group">
          {!win.pinned && !win.maximized && (
            <GripVertical size={14} className="drag-grip-icon" aria-hidden="true" />
          )}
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
          {editingTitle ? (
            <input
              type="text"
              className="card-title-input"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitTitle();
                if (e.key === "Escape") setEditingTitle(false);
              }}
              autoFocus
              aria-label="Editar título do cartão"
            />
          ) : (
            <h3
              className="card-title"
              onDoubleClick={() => {
                setTitleDraft(win.title);
                setEditingTitle(true);
              }}
            >
              {win.title}
            </h3>
          )}
        </div>

        <div className="card-actions">
          <button
            type="button"
            className="card-action-btn"
            onClick={() => {
              setTitleDraft(win.title);
              setEditingTitle((v) => !v);
            }}
            aria-label="Renomear cartão"
            title="Renomear cartão"
          >
            <Pencil size={14} aria-hidden="true" />
          </button>

          <button
            type="button"
            className="card-action-btn"
            onClick={() => setKbdMenuOpen((v) => !v)}
            aria-label="Organizar posição pelo teclado"
            aria-expanded={kbdMenuOpen}
            title="Organizar posição"
            disabled={win.pinned}
          >
            <Move size={14} aria-hidden="true" />
          </button>

          <button
            type="button"
            className={`card-action-btn ${win.pinned ? "is-active-pin" : ""}`}
            onClick={() => togglePin(win.id)}
            aria-pressed={win.pinned}
            aria-label={win.pinned ? "Desafixar cartão" : "Fixar cartão"}
            title={win.pinned ? "Fixado (clique para desafixar)" : "Fixar posição"}
          >
            {win.pinned ? <Pin size={14} aria-hidden="true" /> : <PinOff size={14} aria-hidden="true" />}
          </button>

          <button
            type="button"
            className="card-action-btn"
            onClick={() => sendWindowToGrid(win.id)}
            aria-label={`Adicionar ${win.title} à grade`}
            title="Adicionar automaticamente à grade"
          >
            <LayoutGrid size={14} aria-hidden="true" />
          </button>

          <button
            type="button"
            className={`card-action-btn ${win.maximized ? "is-active-pin" : ""}`}
            onClick={() => toggleMaximize(win.id)}
            aria-pressed={Boolean(win.maximized)}
            aria-label={win.maximized ? `Restaurar ${win.title}` : `Expandir ${win.title} para tela toda`}
            title={win.maximized ? "Restaurar janela" : "Expandir para tela toda"}
          >
            {win.maximized ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
          </button>

          <button
            type="button"
            className="card-action-btn"
            onClick={minimizeWithGenie}
            onPointerEnter={prewarmGenie}
            onFocus={prewarmGenie}
            aria-label={`Minimizar ${win.title}`}
            title="Minimizar para bandeja"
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

        {kbdMenuOpen && !win.pinned && (
          <div className="kbd-arrange-menu" role="menu" aria-label="Mover ou ajustar janela">
            <button type="button" onClick={() => nudgeRect(-40, 0)}>
              Mover esquerda
            </button>
            <button type="button" onClick={() => nudgeRect(40, 0)}>
              Mover direita
            </button>
            <button type="button" onClick={() => nudgeRect(0, -40)}>
              Mover acima
            </button>
            <button type="button" onClick={() => nudgeRect(0, 40)}>
              Mover abaixo
            </button>
            <button type="button" onClick={() => nudgeRect(0, 0, 48, 36)}>
              Ampliar tamanho
            </button>
            <button type="button" onClick={() => nudgeRect(0, 0, -48, -36)}>
              Reduzir tamanho
            </button>
          </div>
        )}
      </header>

      <div className="card-body">
        {win.type === "chat" && <ChatModule win={win} />}
        {win.type === "note" && <NoteModule win={win} />}
        {win.type === "dashboard" && <DashboardModule win={win} />}
        {win.type === "evolution" && <EvolutionModule win={win} />}
      </div>

      {/* 8-directional resize handles (disabled when pinned or maximized) */}
      {!win.pinned && !win.maximized && (
        <>
          {(["n", "s", "e", "w", "ne", "nw", "se", "sw"] as ResizeDir[]).map((dir) => (
            <div
              key={dir}
              className={`resize-handle resize-handle--${dir}`}
              onPointerDown={(e) => startPointerAction(e, dir)}
              aria-hidden="true"
            />
          ))}
        </>
      )}
    </section>
  );
};
