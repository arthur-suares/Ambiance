import React, { useEffect, useRef, useState } from "react";
import { BarChart3, Layers, MessageSquarePlus, Plus, StickyNote } from "lucide-react";
import { useWorkspace } from "../state/useWorkspaceStore";

export const ToolDock: React.FC = () => {
  const { openChat, openNote, openDashboard, setActiveDrawer, activeDrawer } = useWorkspace();
  const [open, setOpen] = useState(false);
  const dockRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!dockRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const actions = [
    {
      id: "new-chat",
      label: "Novo chat",
      Icon: MessageSquarePlus,
      onClick: () => {
        openChat();
        setOpen(false);
      },
    },
    {
      id: "new-note",
      label: "Nova nota",
      Icon: StickyNote,
      onClick: () => {
        openNote();
        setOpen(false);
      },
    },
    {
      id: "open-dashboard",
      label: "Dashboard",
      Icon: BarChart3,
      onClick: () => {
        openDashboard();
        setOpen(false);
      },
    },
    {
      id: "open-layers",
      label: "Camadas",
      Icon: Layers,
      onClick: () => {
        if (activeDrawer !== "map") {
          setActiveDrawer("map");
        }
        setOpen(false);
      },
    },
  ];

  return (
    <div ref={dockRef} className="tool-dock">
      {open && (
        <div className="tool-palette" role="menu" aria-label="Ferramentas da mesa de trabalho">
          {actions.map(({ id, label, Icon, onClick }) => (
            <button
              key={id}
              type="button"
              role="menuitem"
              className="tool-palette-item"
              onClick={onClick}
            >
              <Icon size={17} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      )}

      <button
        type="button"
        className={`tool-fab ${open ? "is-open" : ""}`}
        onClick={() => setOpen((prev) => !prev)}
        aria-label="Adicionar ferramenta"
        aria-expanded={open}
        aria-haspopup="menu"
        title="Adicionar ferramenta"
      >
        <Plus size={24} strokeWidth={2.4} />
      </button>
    </div>
  );
};
