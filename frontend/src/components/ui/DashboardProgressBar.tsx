import { useEffect, useRef } from "react";
import type { DashboardProgress } from "../../api/ambianceClient";

/** Etapa da geração do painel completo: barra fina + "3 de 5 · Montando o visual…". */
export function DashboardProgressBar({ progress }: { progress: DashboardProgress | null }) {
  const ref = useRef<HTMLDivElement | null>(null);
  // A barra nasce embaixo da última mensagem, que pode estar fora da tela: traz para a vista.
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);
  const step = progress?.step ?? 0;
  const total = progress?.total ?? 5;
  const pct = progress ? Math.min(100, Math.round((step / total) * 100)) : 4;
  const label = progress ? `${step} de ${total} · ${progress.text}…` : "Iniciando o painel…";
  return (
    <div ref={ref} className="dash-progress" role="status" aria-live="polite">
      <div
        className="dash-progress-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={step}
        aria-label="Progresso do painel completo"
      >
        <div className="dash-progress-fill" style={{ width: `${pct}%` }} />
      </div>
      <span className="dash-progress-label">{label}</span>
    </div>
  );
}
