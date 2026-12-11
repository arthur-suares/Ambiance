import React from "react";
import { BookmarkPlus, Trash2 } from "lucide-react";
import { formatHa } from "../../data/analytics";
import { useWorkspace } from "../../state/useWorkspaceStore";
import type { WorkspaceWindow } from "../../types";

interface NoteModuleProps {
  win: WorkspaceWindow;
}

export const NoteModule: React.FC<NoteModuleProps> = ({ win }) => {
  const {
    setNoteContent,
    removeNoteFinding,
    addFindingToNotes,
    activeMeasurement,
  } = useWorkspace();

  const note = win.note ?? { content: "", findings: [] };

  const selectedPoint = activeMeasurement
    ? activeMeasurement.series.find((p) => p.year === activeMeasurement.selectedYear)
    : undefined;

  return (
    <div className="module-note">
      {activeMeasurement && (
        <div className="note-quick-bar">
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() =>
              addFindingToNotes({
                territory: activeMeasurement.uf
                  ? `${activeMeasurement.territoryName} (${activeMeasurement.uf})`
                  : activeMeasurement.territoryName,
                year: activeMeasurement.selectedYear,
                valueHa: selectedPoint?.value ?? null,
                periodLabel: `${activeMeasurement.requestedStartYear}–2025`,
                source: activeMeasurement.source,
                isDemo: activeMeasurement.isDemo,
              })
            }
          >
            <BookmarkPlus size={14} aria-hidden="true" />
            <span>
              Registrar {activeMeasurement.territoryName} ({activeMeasurement.selectedYear})
            </span>
          </button>
        </div>
      )}

      {note.findings.length > 0 && (
        <div className="note-findings" aria-label="Achados registrados">
          <div className="note-section-label">Achados registrados</div>
          {note.findings.map((f) => (
            <div key={f.id} className="finding-card">
              <div className="finding-main">
                <div className="finding-top">
                  <strong>{f.territory}</strong>
                  {f.year !== null && <span className="finding-year">Ano {f.year}</span>}
                  {f.isDemo && <span className="demo-pill">Dados de demonstração</span>}
                </div>
                <div className="finding-val">
                  {f.valueHa !== null ? formatHa(f.valueHa) : "Sem observação"}
                </div>
                <small className="finding-src">
                  Período {f.periodLabel} · {f.source}
                </small>
              </div>
              <button
                type="button"
                className="icon-btn-sm"
                onClick={() => removeNoteFinding(win.id, f.id)}
                aria-label="Remover achado"
                title="Remover achado"
              >
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}

      <label className="note-editor-label" htmlFor={`note-text-${win.id}`}>
        Anotações do mapa
      </label>
      <textarea
        id={`note-text-${win.id}`}
        className="note-textarea"
        value={note.content}
        onChange={(e) => setNoteContent(win.id, e.target.value)}
        placeholder="Escreva suas observações…"
      />
    </div>
  );
};
