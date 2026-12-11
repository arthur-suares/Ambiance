import React, { useMemo, useState } from "react";
import { BookmarkCheck, Check, Copy, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { normalizeText } from "../../data/analytics";
import { useWorkspace } from "../../state/useWorkspaceStore";

const shortDateFmt = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export const InvestigationsPanel: React.FC = () => {
  const {
    investigations,
    activeInvestigationId,
    isDirty,
    openInvestigation,
    createNewInvestigation,
    saveCurrentInvestigation,
    renameInvestigation,
    duplicateInvestigation,
    deleteInvestigation,
    windows,
    activeMeasurement,
    territorySelection,
    selectedTerritories,
  } = useWorkspace();

  const [filter, setFilter] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = normalizeText(filter);
    if (!q) return investigations;
    return investigations.filter(
      (inv) =>
        normalizeText(inv.title).includes(q) ||
        normalizeText(inv.territoryLabel).includes(q) ||
        normalizeText(inv.periodLabel).includes(q),
    );
  }, [investigations, filter]);

  const canSaveWorkspace = Boolean(
    activeInvestigationId ||
      windows.length > 0 ||
      activeMeasurement ||
      territorySelection ||
      selectedTerritories.length > 0,
  );

  const commitRename = (id: string) => {
    if (draftTitle.trim()) {
      renameInvestigation(id, draftTitle.trim());
    }
    setEditingId(null);
  };

  return (
    <div className="panel-stack inv-panel">
      <div className="inv-toolbar">
        <div className="inv-search-box">
          <Search size={14} className="inv-search-icon" aria-hidden="true" />
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Buscar nos meus mapas…"
            aria-label="Buscar nos meus mapas por nome ou território"
          />
        </div>

        <button
          type="button"
          className="inv-new-btn"
          onClick={createNewInvestigation}
          title="Começar um novo mapa em branco"
        >
          <Plus size={14} aria-hidden="true" />
          <span>Novo</span>
        </button>
      </div>

      {canSaveWorkspace && (
        <div className={`inv-save-banner ${isDirty ? "is-dirty" : ""}`}>
          <span className="inv-save-status">
            {isDirty ? "Alterações não salvas na sessão atual" : "Sessão atual sincronizada"}
          </span>
          <button
            type="button"
            className="inv-save-btn"
            onClick={() => saveCurrentInvestigation()}
          >
            <BookmarkCheck size={13} aria-hidden="true" />
            <span>{isDirty ? "Salvar" : "Atualizar"}</span>
          </button>
        </div>
      )}

      <div className="inv-list-header">
        <span>Salvos ({filtered.length})</span>
      </div>

      <div className="inv-list" role="list">
        {filtered.length === 0 ? (
          <div className="inv-empty">
            <p>
              {filter
                ? `Nenhum resultado para “${filter}”.`
                : "Você ainda não salvou nenhum mapa."}
            </p>
            <small>
              Explore o mapa ou abra janelas de análise e salve para retomar depois.
            </small>
          </div>
        ) : (
          filtered.map((inv) => {
            const isActive = inv.id === activeInvestigationId;
            const isEditing = editingId === inv.id;
            const isConfirmingDelete = confirmDeleteId === inv.id;

            return (
              <article
                key={inv.id}
                role="listitem"
                className={`inv-row ${isActive ? "is-active" : ""} ${
                  isConfirmingDelete ? "is-confirming-delete" : ""
                }`}
              >
                {isEditing ? (
                  <form
                    className="inv-rename-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      commitRename(inv.id);
                    }}
                  >
                    <input
                      type="text"
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      onBlur={() => commitRename(inv.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setEditingId(null);
                      }}
                      autoFocus
                      aria-label="Novo nome do mapa"
                    />
                  </form>
                ) : (
                  <button
                    type="button"
                    className="inv-row-main"
                    onClick={() => openInvestigation(inv.id)}
                    title={`Abrir ${inv.title}`}
                  >
                    <span className="inv-row-head">
                      <span
                        className={`inv-status-dot ${isActive ? "is-active" : ""}`}
                        aria-hidden="true"
                      />
                      <span className="inv-row-title">{inv.title}</span>
                      {inv.isDemo && <span className="inv-demo-badge">Demo</span>}
                    </span>
                    <span className="inv-row-meta">
                      {inv.territoryLabel} · {inv.periodLabel} ·{" "}
                      {shortDateFmt.format(new Date(inv.updatedAt))}
                    </span>
                  </button>
                )}

                {!isEditing && (
                  <div className="inv-row-actions">
                    {isConfirmingDelete ? (
                      <div className="inv-delete-confirm" role="group" aria-label="Confirmar exclusão">
                        <span>Excluir?</span>
                        <button
                          type="button"
                          className="inv-confirm-yes"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            deleteInvestigation(inv.id);
                          }}
                          aria-label={`Confirmar exclusão de ${inv.title}`}
                          title="Confirmar exclusão"
                        >
                          <Check size={13} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="inv-confirm-no"
                          onClick={() => setConfirmDeleteId(null)}
                          aria-label="Cancelar exclusão"
                          title="Cancelar"
                        >
                          <X size={13} aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="inv-icon-btn"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            setEditingId(inv.id);
                            setDraftTitle(inv.title);
                          }}
                          aria-label={`Renomear ${inv.title}`}
                          title="Renomear"
                        >
                          <Pencil size={13} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="inv-icon-btn"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            duplicateInvestigation(inv.id);
                          }}
                          aria-label={`Duplicar ${inv.title}`}
                          title="Duplicar"
                        >
                          <Copy size={13} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="inv-icon-btn is-danger"
                          onClick={() => setConfirmDeleteId(inv.id)}
                          aria-label={`Excluir ${inv.title}`}
                          title="Excluir mapa"
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>
    </div>
  );
};
