import React from "react";
import { MapPin, Sparkles } from "lucide-react";
import { useWorkspace } from "../../state/useWorkspaceStore";

export const RecentsPanel: React.FC = () => {
  const { recents, selectTerritory, runAnalyticalQuestion, setActiveDrawer } = useWorkspace();

  return (
    <div className="panel-stack">
      <section className="panel-section">
        <h3 className="panel-section-title">Perguntas recentes</h3>
        {recents.queries.length === 0 ? (
          <p className="panel-hint">Nenhuma pergunta enviada nesta sessão ainda.</p>
        ) : (
          <div className="recent-list">
            {recents.queries.map((q) => (
              <button
                key={q.id}
                type="button"
                className="recent-item"
                onClick={() => {
                  setActiveDrawer(null);
                  runAnalyticalQuestion(q.question);
                }}
              >
                <Sparkles size={15} className="recent-icon" aria-hidden="true" />
                <span className="recent-body">
                  <strong>{q.question}</strong>
                  {q.territoryLabel && q.territoryLabel !== "Pipeline Ambiance" && (
                    <small>{q.territoryLabel}</small>
                  )}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="panel-section">
        <h3 className="panel-section-title">Territórios visitados</h3>
        {recents.territories.length === 0 ? (
          <p className="panel-hint">Busque um município na barra superior para vê-lo aqui.</p>
        ) : (
          <div className="recent-list">
            {recents.territories.map((t) => (
              <button
                key={t.code}
                type="button"
                className="recent-item"
                onClick={() => {
                  setActiveDrawer(null);
                  selectTerritory(t.code);
                }}
              >
                <MapPin size={15} className="recent-icon" aria-hidden="true" />
                <span className="recent-body">
                  <strong>
                    {t.name}, {t.uf}
                  </strong>
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
