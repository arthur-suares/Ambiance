import React from "react";
import { BarChart3, MessageSquare, StickyNote, X } from "lucide-react";
import { useWorkspace } from "../../state/useWorkspaceStore";

const ICONS = {
  chat: MessageSquare,
  note: StickyNote,
  dashboard: BarChart3,
};

export const MinimizedTray: React.FC = () => {
  const { windows, toggleMinimize, closeWindow } = useWorkspace();
  const minimized = windows.filter((w) => w.minimized);

  if (minimized.length === 0) return null;

  return (
    <div className="minimized-tray" role="region" aria-label="Módulos minimizados">
      {minimized.map((w) => {
        const Icon = ICONS[w.type];
        return (
          <div key={w.id} className="tray-chip">
            <button
              type="button"
              className="tray-restore"
              onClick={() => toggleMinimize(w.id)}
              title={`Restaurar ${w.title}`}
            >
              <Icon size={14} aria-hidden="true" />
              <span>{w.title}</span>
            </button>
            <button
              type="button"
              className="tray-close"
              onClick={() => closeWindow(w.id)}
              aria-label={`Fechar ${w.title}`}
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
