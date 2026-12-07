import React, { useEffect, useRef, useState } from "react";
import {
  BarChart3,
  BookOpen,
  ExternalLink,
  Layers,
  RefreshCw,
  Send,
  Sparkles,
  StickyNote,
  Volume2,
} from "lucide-react";
import { generateFullDashboard, speakText } from "../../api/ambianceClient";
import { formatHa, formatPct, formatSignedHa } from "../../data/analytics";
import { useWorkspace } from "../../state/useWorkspaceStore";
import type { WorkspaceWindow } from "../../types";

interface ChatModuleProps {
  win: WorkspaceWindow;
}

// Resposta da IA vem em markdown simples: **negrito**, listas com "-" e parágrafos. Antes os
// asteriscos apareciam no texto. Montado com elementos React (sem HTML cru).
function inline(text: string): React.ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
      <strong key={i}>{part.slice(2, -2)}</strong>
    ) : (
      <React.Fragment key={i}>{part.replace(/^#{1,4}\s+/, "")}</React.Fragment>
    ),
  );
}

const FormattedText: React.FC<{ text: string }> = ({ text }) => {
  const blocks: React.ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (!list.length) return;
    blocks.push(
      <ul key={`ul-${blocks.length}`} className="chat-list">
        {list.map((item, i) => (
          <li key={i}>{inline(item)}</li>
        ))}
      </ul>,
    );
    list = [];
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const bullet = line.match(/^[-*•]\s+(.*)$/) ?? line.match(/^\d+[.)]\s+(.*)$/);
    if (bullet) {
      list.push(bullet[1]);
      continue;
    }
    flush();
    if (line) blocks.push(<p key={`p-${blocks.length}`}>{inline(line)}</p>);
  }
  flush();
  return <>{blocks}</>;
};

function formatDayMonth(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  const dd = String(dt.getDate()).padStart(2, "0");
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}`;
}

export const ChatModule: React.FC<ChatModuleProps> = ({ win }) => {
  const {
    runAnalyticalQuestion,
    refreshChatMessage,
    setChatDraft,
    openDashboard,
    addFindingToNotes,
    toggleMapbiomasRaster,
    layers,
    activeMeasurement,
    pipelineHealth,
    showToast,
  } = useWorkspace();

  const inputRef = useRef<HTMLInputElement | null>(null);
  const [expandedSourcesId, setExpandedSourcesId] = useState<string | null>(null);
  const [generatingUrl, setGeneratingUrl] = useState<Record<string, string>>({});
  const [generatingLoadingId, setGeneratingLoadingId] = useState<string | null>(null);
  const chat = win.chat ?? { messages: [], draft: "" };

  // Pergunta nova: rola até ela, para a resposta aparecer do começo (antes o chat ficava no topo
  // e a resposta nova ficava escondida embaixo).
  const threadRef = useRef<HTMLDivElement | null>(null);
  const lastUserId = [...chat.messages].reverse().find((m) => m.role === "user")?.id;
  const lastPending = chat.messages[chat.messages.length - 1]?.pending;
  useEffect(() => {
    const thread = threadRef.current;
    if (!thread || !lastUserId) return;
    const el = thread.querySelector<HTMLElement>(`[data-msg-id="${lastUserId}"]`);
    if (!el) return;
    const top = el.getBoundingClientRect().top - thread.getBoundingClientRect().top + thread.scrollTop - 8;
    thread.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  }, [lastUserId, lastPending]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chat.draft.trim()) return;
    runAnalyticalQuestion(chat.draft, win.id);
  };

  const handleGenerateFullDashboard = async (msgId: string, questionText: string) => {
    setGeneratingLoadingId(msgId);
    try {
      const res = await generateFullDashboard(questionText);
      setGeneratingUrl((prev) => ({ ...prev, [msgId]: res.url }));
      window.open(res.url, "_blank", "noopener");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Erro ao gerar painel completo.");
    } finally {
      setGeneratingLoadingId(null);
    }
  };

  const handleSpeak = async (text: string) => {
    try {
      const blob = await speakText(text);
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      void audio.play();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "TTS indisponível.");
    }
  };

  return (
    <div className="module-chat">
      <div className="chat-thread" ref={threadRef}>
        {chat.messages.length === 0 ? (
          <div className="chat-empty">
            <p className="chat-empty-title">Pronto para analisar território e leis</p>
            <p className="chat-empty-sub">
              {pipelineHealth.online
                ? "Pergunte sobre produção, exportações, desmatamento, emissões e leis ambientais."
                : "Modo local de exemplo ativo (respostas simuladas usam o selo Recorte de exemplo)."}
            </p>
            <div className="chat-starters">
              <button
                type="button"
                className="starter-chip"
                onClick={() =>
                  runAnalyticalQuestion(
                    "Quanto a soja avançou em Sorriso desde 2000?",
                    win.id,
                  )
                }
              >
                Quanto a soja avançou em Sorriso desde 2000?
              </button>
              {pipelineHealth.online && (
                <button
                  type="button"
                  className="starter-chip"
                  onClick={() =>
                    runAnalyticalQuestion("Qual o ranking de abate bovino por estado?", win.id)
                  }
                >
                  Qual o ranking de abate bovino por estado?
                </button>
              )}
              <button
                type="button"
                className="starter-chip"
                onClick={() =>
                  runAnalyticalQuestion(
                    "Quanto a soja avançou em Altamira desde 2000?",
                    win.id,
                  )
                }
              >
                Quanto a soja avançou em Altamira desde 2000?
              </button>
            </div>
          </div>
        ) : (
          chat.messages.map((msg, idx) => {
            let prevUserMsg = msg.text;
            for (let j = idx - 1; j >= 0; j--) {
              if (chat.messages[j]?.role === "user") {
                prevUserMsg = chat.messages[j].text;
                break;
              }
            }
            const savedDate = msg.savedFromHistoryAt ? formatDayMonth(msg.savedFromHistoryAt) : "";
            const hasEvidence = Boolean(
              msg.summary ||
                msg.dashboard ||
                (msg.tables && msg.tables.length > 0),
            );
            return (
              <div
                key={msg.id}
                data-msg-id={msg.id}
                className={`chat-bubble ${
                  msg.role === "user" ? "chat-bubble--user" : "chat-bubble--assistant"
                }`}
              >
                {msg.role === "assistant" && (
                  <div className="chat-assistant-head">
                    <span className={`assistant-badge${msg.interrupted ? " is-interrupted" : ""}`}>
                      {msg.pending
                        ? "Consultando os dados…"
                        : msg.interrupted
                          ? "Interrompida"
                          : msg.isLive
                            ? `Dados ao vivo${msg.seconds ? ` · ${msg.seconds}s` : ""}`
                            : "Síntese analítica"}
                    </span>
                    {msg.isDemo && <span className="demo-pill">Recorte de exemplo</span>}
                    {msg.isLive && msg.domain && (
                      <span className="live-domain-pill">{msg.domain}</span>
                    )}
                    {savedDate && !msg.pending && !msg.interrupted && (
                      <div className="chat-saved-notice">
                        <span className="saved-history-badge">
                          Resposta salva em {savedDate}
                        </span>
                        <button
                          type="button"
                          className="chat-refresh-btn"
                          disabled={!pipelineHealth.online}
                          onClick={() => refreshChatMessage(win.id, msg.id, prevUserMsg)}
                          title="Perguntar de novo"
                        >
                          <RefreshCw size={12} aria-hidden="true" />
                          <span>Atualizar</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div className={`chat-text ${msg.pending ? "is-pending" : ""}`}>
                  <FormattedText text={msg.text} />
                </div>

                {msg.summary && (
                  <div className="chat-summary-card">
                    <div className="summary-meta-grid">
                      <div>
                        <span className="meta-label">Município</span>
                        <strong>{msg.summary.territoryLabel}</strong>
                      </div>
                      <div>
                        <span className="meta-label">Período · Último ano</span>
                        <strong>
                          {msg.summary.periodLabel} · obs. até {msg.summary.lastObservedYear}
                        </strong>
                      </div>
                      <div className="meta-span-2">
                        <span className="meta-label">Fonte</span>
                        <strong>{msg.summary.source}</strong>
                      </div>
                    </div>

                    <div className="summary-kpis">
                      <div className="kpi-box">
                        <span>Área inicial ({msg.summary.firstObservedYear})</span>
                        <strong>{formatHa(msg.summary.firstObservedValue)}</strong>
                      </div>
                      <div className="kpi-box">
                        <span>Área final ({msg.summary.lastObservedYear})</span>
                        <strong>{formatHa(msg.summary.lastObservedValue)}</strong>
                      </div>
                      <div className="kpi-box kpi-box--accent">
                        <span>
                          Variação ({msg.summary.firstObservedYear}–{msg.summary.lastObservedYear})
                        </span>
                        <strong>
                          {formatSignedHa(msg.summary.deltaHa)} ({formatPct(msg.summary.deltaPct)})
                        </strong>
                      </div>
                    </div>

                    <div className="summary-actions">
                      <button
                        type="button"
                        className="btn-primary btn-sm"
                        onClick={() => openDashboard("chart")}
                      >
                        <BarChart3 size={14} aria-hidden="true" />
                        <span>Ver evolução</span>
                      </button>

                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() =>
                          addFindingToNotes({
                            territory: msg.summary!.territoryLabel,
                            year: msg.summary!.lastObservedYear,
                            valueHa: msg.summary!.lastObservedValue,
                            periodLabel: msg.summary!.periodLabel,
                            source: msg.summary!.source,
                            isDemo: msg.summary!.isDemo,
                          })
                        }
                      >
                        <StickyNote size={14} aria-hidden="true" />
                        <span>Adicionar às notas</span>
                      </button>

                      {activeMeasurement?.territoryCode === msg.summary.territoryCode && (
                        <button
                          type="button"
                          className={`btn-ghost btn-sm ${layers.mapbiomasRaster ? "is-toggled" : ""}`}
                          onClick={() => toggleMapbiomasRaster("soy")}
                          aria-pressed={layers.mapbiomasRaster}
                        >
                          <Layers size={14} aria-hidden="true" />
                          <span>
                            {layers.mapbiomasRaster
                              ? "Ocultar MapBiomas"
                              : "Uso da terra (MapBiomas)"}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Live pipeline actions when no MapBiomas soy summary card was shown OR extra studio dashboard */}
                {msg.role === "assistant" && !msg.pending && !msg.interrupted && (
                  <div className="chat-live-extras">
                    {!msg.summary && hasEvidence && (
                      <div className="summary-actions">
                        <button
                          type="button"
                          className="btn-primary btn-sm"
                          onClick={() => openDashboard("pipeline")}
                        >
                          <BarChart3 size={14} aria-hidden="true" />
                          <span>Abrir evidências e gráficos</span>
                        </button>
                      </div>
                    )}

                    {msg.toolCalls && msg.toolCalls.length > 0 && (
                      <div className="chat-tools-pill">
                        <Sparkles size={12} aria-hidden="true" />
                        <span>
                          {msg.toolCalls.length} consulta(s) executada(s):{" "}
                          {msg.toolCalls.map((t) => t.label || t.name).join(" · ")}
                        </span>
                      </div>
                    )}

                    {msg.sources && msg.sources.length > 0 && (
                      <div className="chat-sources-box">
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          onClick={() =>
                            setExpandedSourcesId((cur) => (cur === msg.id ? null : msg.id))
                          }
                        >
                          <BookOpen size={14} aria-hidden="true" />
                          <span>Fontes jurídicas ({msg.sources.length})</span>
                        </button>

                        {expandedSourcesId === msg.id && (
                          <ul className="law-sources-list">
                            {msg.sources.map((s, sIdx) => (
                              <li key={sIdx}>
                                <strong>
                                  {s.label ? `[${s.label}] ` : ""}
                                  {s.title}
                                  {s.artigo ? ` · Art. ${s.artigo}` : ""}
                                </strong>
                                {s.excerpt && <p>{s.excerpt}</p>}
                                {s.url && (
                                  <a href={s.url} target="_blank" rel="noopener noreferrer">
                                    Texto oficial <ExternalLink size={11} />
                                  </a>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    {msg.isLive && pipelineHealth.online && (
                      <div className="chat-live-footer">
                        {pipelineHealth.analytics && (
                          <button
                            type="button"
                            className="btn-ghost btn-sm"
                            disabled={generatingLoadingId === msg.id}
                            onClick={() =>
                              void handleGenerateFullDashboard(msg.id, prevUserMsg || msg.text)
                            }
                          >
                            <ExternalLink size={13} aria-hidden="true" />
                            <span>
                              {generatingLoadingId === msg.id
                                ? "Gerando painel…"
                                : generatingUrl[msg.id]
                                  ? "Reabrir painel HTML"
                                  : "Gerar painel completo"}
                            </span>
                          </button>
                        )}
                        {pipelineHealth.tts && (
                          <button
                            type="button"
                            className="btn-ghost btn-sm"
                            onClick={() => void handleSpeak(msg.text)}
                          >
                            <Volume2 size={13} aria-hidden="true" />
                            <span>Ouvir</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <form className="chat-composer" onSubmit={handleSubmit}>
        <input
          ref={inputRef}
          type="text"
          value={chat.draft}
          onChange={(e) => setChatDraft(win.id, e.target.value)}
          placeholder="Faça uma pergunta territorial ou jurídica…"
          aria-label={`Mensagem em ${win.title}`}
        />
        <button
          type="submit"
          className="btn-primary btn-icon-send"
          aria-label="Enviar pergunta"
          disabled={!chat.draft.trim()}
        >
          <Send size={16} aria-hidden="true" />
        </button>
      </form>
    </div>
  );
};
