import React, { useEffect, useState } from "react";
import { Clock3, BarChart3, StickyNote, X } from "lucide-react";
import { useWorkspace } from "../../state/useWorkspaceStore";
import { BobMiniIcon, FrogMascot, deriveBobState } from "../ui/ai-agent-mascot";
import { markRestoreOrigin } from "./genie";

const ICONS = {
  note: StickyNote,
  dashboard: BarChart3,
  evolution: Clock3,
};

export const MinimizedTray: React.FC = () => {
  const { windows, toggleMinimize, closeWindow } = useWorkspace();
  const minimized = windows.filter((w) => w.minimized && !w.historyOnly);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasRecentCompletion = minimized.some(
    (w) =>
      w.type === "chat" &&
      !w.chat?.hasUnreadReply &&
      w.chat?.lastCompletedAt &&
      nowMs - w.chat.lastCompletedAt < 7200,
  );

  useEffect(() => {
    if (!hasRecentCompletion) return;
    const timer = window.setTimeout(() => setNowMs(Date.now()), 7200);
    return () => window.clearTimeout(timer);
  }, [hasRecentCompletion, minimized]);

  // Guarda de onde a janela sai, para a animação de restaurar partir do item clicado.
  const restore = (id: string, e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    markRestoreOrigin(id, { left: r.left, top: r.top, width: r.width, height: r.height });
    toggleMinimize(id);
  };

  if (minimized.length === 0) return null;

  return (
    <div className="minimized-tray" role="region" aria-label="Módulos minimizados">
      {minimized.map((w) => {
        if (w.type === "chat") {
          const bobState = deriveBobState(w, nowMs);
          const isUnread = Boolean(w.chat?.hasUnreadReply);
          const statusTitle =
            bobState === "thinking"
              ? `${w.title} — Bob está pensando…`
              : bobState === "working"
                ? `${w.title} — Bob está trabalhando…`
                : isUnread || bobState === "done"
                  ? `${w.title} — Bob terminou! Clique para abrir`
                  : bobState === "limit"
                    ? `${w.title} — Verifique a resposta do Bob`
                    : `Restaurar ${w.title}`;

          return (
            <div key={w.id} className={`bob-tray-item ${isUnread ? "is-unread" : ""}`} data-tray-id={w.id}>
              <button
                type="button"
                className="bob-tray-btn"
                onClick={(e) => restore(w.id, e)}
                title={statusTitle}
                aria-label={statusTitle}
              >
                <FrogMascot
                  name="Bob"
                  state={bobState}
                  size={96}
                  followPointer
                  showTag
                  statusLabels={{
                    idle: null,
                    thinking: "Pensando…",
                    working: "Consultando…",
                    done: isUnread ? "Pronto!" : "Concluído!",
                    limit: "Atenção",
                  }}
                />
                {isUnread && (
                  <span className="bob-tray-unread-dot" aria-hidden="true" title="Nova resposta pronta" />
                )}
              </button>
              <button
                type="button"
                className="bob-tray-close"
                onClick={() => closeWindow(w.id)}
                aria-label={`Fechar ${w.title}`}
                title={`Fechar ${w.title}`}
              >
                <X size={11} aria-hidden="true" />
              </button>
            </div>
          );
        }

        const Icon = ICONS[w.type] ?? BobMiniIcon;
        return (
          <div key={w.id} className="tray-orb" data-tray-id={w.id}>
            <button
              type="button"
              className="tray-orb-btn"
              onClick={(e) => restore(w.id, e)}
              title={`Restaurar ${w.title}`}
              aria-label={`Restaurar ${w.title}`}
            >
              <Icon size={19} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="tray-orb-close"
              onClick={() => closeWindow(w.id)}
              aria-label={`Fechar ${w.title}`}
              title={`Fechar ${w.title}`}
            >
              <X size={11} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
