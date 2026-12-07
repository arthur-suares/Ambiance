import React, { useMemo, useState } from "react";
import { Clock3, MapPin, Search, Trash2 } from "lucide-react";
import { normalizeText } from "../../data/analytics";
import { useWorkspace } from "../../state/useWorkspaceStore";
import type { HistoryItem } from "../../types";

const timeFormatter = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit",
  minute: "2-digit",
});

const dateFormatter = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

function formatDayGroupLabel(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "Sem data";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDay = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfDay) / 86_400_000);
  if (diffDays === 0) return "Hoje";
  if (diffDays === 1) return "Ontem";
  return dateFormatter.format(dt);
}

function formatItemTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return timeFormatter.format(dt);
}

function formatSeconds(sec: number | undefined): string {
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec <= 0) return "";
  return sec >= 10 ? `${Math.round(sec)}s` : `${sec.toFixed(1).replace(".", ",")}s`;
}

export const HistoryPanel: React.FC = () => {
  const { historyItems, openHistoryItem, clearAllHistory } = useWorkspace();
  const [filter, setFilter] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  const filtered = useMemo(() => {
    const q = normalizeText(filter);
    if (!q) return historyItems;
    return historyItems.filter(
      (item) =>
        normalizeText(item.question).includes(q) ||
        normalizeText(item.territoryLabel || "").includes(q) ||
        normalizeText(item.answer).includes(q),
    );
  }, [historyItems, filter]);

  const groups = useMemo(() => {
    const map = new Map<string, HistoryItem[]>();
    for (const item of filtered) {
      const label = formatDayGroupLabel(item.askedAt);
      const list = map.get(label);
      if (list) list.push(item);
      else map.set(label, [item]);
    }
    return Array.from(map.entries());
  }, [filtered]);

  return (
    <div className="panel-stack history-panel">
      <div className="panel-search">
        <Search size={15} className="panel-search-icon" aria-hidden="true" />
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Buscar no histórico"
          aria-label="Buscar no histórico"
        />
      </div>

      {groups.length === 0 ? (
        <p className="panel-hint">
          {filter ? "Nenhum resultado encontrado." : "Nenhuma pergunta salva ainda."}
        </p>
      ) : (
        <div className="history-groups">
          {groups.map(([dateLabel, items]) => (
            <section key={dateLabel} className="history-group">
              <h3 className="history-date-label">{dateLabel}</h3>
              <div className="history-list" role="list">
                {items.map((item) => {
                  const timeStr = formatItemTime(item.askedAt);
                  const secStr = formatSeconds(item.seconds);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="listitem"
                      className="history-item"
                      title={item.question}
                      onClick={() => openHistoryItem(item)}
                    >
                      <span className="history-item-q">{item.question}</span>
                      <span className="history-item-meta">
                        {item.territoryLabel && (
                          <span className="history-meta-place">
                            <MapPin size={12} aria-hidden="true" />
                            <span>{item.territoryLabel}</span>
                          </span>
                        )}
                        <span className="history-meta-right">
                          {timeStr && (
                            <span className="history-meta-time">
                              <Clock3 size={11} aria-hidden="true" />
                              <span>{timeStr}</span>
                            </span>
                          )}
                          {secStr && <span className="history-meta-sec">{secStr}</span>}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {historyItems.length > 0 && (
        <div className="history-footer">
          {confirmClear ? (
            <div className="history-confirm-box" role="region" aria-label="Confirmar exclusão do histórico">
              <p className="history-confirm-text">
                Apagar {historyItems.length === 1 ? "a pergunta salva" : `todas as ${historyItems.length} perguntas`}?
              </p>
              <div className="history-confirm-actions">
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => setConfirmClear(false)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn-danger btn-sm"
                  onClick={() => {
                    setConfirmClear(false);
                    void clearAllHistory();
                  }}
                >
                  Apagar
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="btn-ghost btn-sm history-clear-btn"
              onClick={() => setConfirmClear(true)}
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>Apagar meu histórico</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
