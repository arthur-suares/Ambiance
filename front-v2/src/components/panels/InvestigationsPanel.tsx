import React, { useMemo, useState } from "react";
import { BookmarkCheck, Copy, FolderOpen, Pencil, Plus, Search } from "lucide-react";
import { normalizeText } from "../../data/analytics";
import { useWorkspace } from "../../state/useWorkspaceStore";

const dateFormatter = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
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
    windows,
    activeMeasurement,
    territorySelection,
  } = useWorkspace();

  const [filter, setFilter] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");

  const filtered = useMemo(() => {
    const q = normalizeText(filter);
    if (!q) return investigations;
    return investigations.filter(
      (inv) =>
        normalizeText(inv.title).includes(q) ||
        normalizeText(inv.territoryLabel).includes(q),
    );
  }, [investigations, filter]);

  const canSaveWorkspace = Boolean(
    activeInvestigationId || windows.length > 0 || activeMeasurement || territorySelection,
  );

  const commitRename = (id: string) => {
    if (draftTitle.trim()) {
      renameInvestigation(id, draftTitle.trim());
    }
    setEditingId(null);
  };

  return (
    <div className="panel-stack">
      <div className="inv-actions-top">
        <button
          type="button"
          className="btn-primary"
          onClick={createNewInvestigation}
        >
          <Plus size={16} aria-hidden="true" />
          <span>Nova investigação</span>
        </button>

        {canSaveWorkspace && (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => saveCurrentInvestigation()}
          >
            <BookmarkCheck size={16} aria-hidden="true" />
            <span>{isDirty ? "Salvar atual" : "Atualizar salva"}</span>
          </button>
        )}
      </div>

      <div className="panel-search">
        <Search size={15} className="panel-search-icon" aria-hidden="true" />
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Buscar investigação por nome"
          aria-label="Buscar investigação por nome"
        />
      </div>

      <div className="inv-list" role="list">
        {filtered.length === 0 ? (
          <p className="panel-hint">
            {filter
              ? `Nenhuma investigação encontrada para “${filter}”.`
              : "Nenhuma investigação salva. Faça uma pergunta e use “Salvar” para guardar o que está na tela."}
          </p>
        ) : (
          filtered.map((inv) => {
            const isActive = inv.id === activeInvestigationId;
            const isEditing = editingId === inv.id;
            return (
              <article
                key={inv.id}
                role="listitem"
                className={`inv-card ${isActive ? "is-active" : ""}`}
              >
                <div className="inv-card-top">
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
                        autoFocus
                        aria-label="Novo nome da investigação"
                      />
                    </form>
                  ) : (
                    <h3 className="inv-title">{inv.title}</h3>
                  )}

                  {inv.isDemo && <span className="demo-pill">Dados de demonstração</span>}
                </div>

                <dl className="inv-meta">
                  <div>
                    <dt>Território</dt>
                    <dd>{inv.territoryLabel}</dd>
                  </div>
                  <div>
                    <dt>Período</dt>
                    <dd>{inv.periodLabel}</dd>
                  </div>
                  <div>
                    <dt>Última edição</dt>
                    <dd>{dateFormatter.format(new Date(inv.updatedAt))}</dd>
                  </div>
                </dl>

                <div className="inv-card-actions">
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    onClick={() => openInvestigation(inv.id)}
                  >
                    <FolderOpen size={14} aria-hidden="true" />
                    <span>Abrir</span>
                  </button>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => {
                      setEditingId(inv.id);
                      setDraftTitle(inv.title);
                    }}
                  >
                    <Pencil size={14} aria-hidden="true" />
                    <span>Renomear</span>
                  </button>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => duplicateInvestigation(inv.id)}
                  >
                    <Copy size={14} aria-hidden="true" />
                    <span>Duplicar</span>
                  </button>
                </div>
              </article>
            );
          })
        )}
      </div>
    </div>
  );
};
