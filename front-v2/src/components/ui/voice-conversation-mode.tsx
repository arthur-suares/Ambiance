"use client";

import React, { useEffect, useRef } from "react";
import { Brain, Mic, Repeat, Square, VolumeX, X } from "lucide-react";
import type { ChatMessage } from "../../types";
import { FrogMascot, type FrogMascotState } from "./ai-agent-mascot";
import { AudioReactiveOrb, type VoiceOrbMode } from "./audio-reactive-orb";
import type { SpeechProvider } from "../../utils/voiceEngine";

export interface VoiceConversationModeProps {
  messages: ChatMessage[];
  voiceState: "idle" | "recording" | "transcribing";
  isLoading: boolean;
  isSpeaking: boolean;
  isMaximized: boolean;
  recordSeconds: number;
  interimTranscript: string;
  voiceProvider: SpeechProvider | null;
  backendVoiceActive: boolean;
  audioLevelRef: React.RefObject<number>;
  audioBandsRef: React.RefObject<Float32Array>;
  reactiveBobLevel: number;
  continuousMode: boolean;
  onToggleContinuous: () => void;
  thinkingEnabled: boolean;
  onToggleThinking: () => void;
  onPrimaryAction: () => void;
  onCancelRecording: () => void;
  onStopGeneration: () => void;
  onClose: () => void;
}

function formatVoiceProviderBadge(provider: SpeechProvider | null): string {
  if (provider === "gemini") return "Gemini";
  if (provider === "openrouter") return "OpenRouter";
  if (provider === "browser") return "Navegador";
  if (provider === "edge" || provider === "neural") return "Voz Neural";
  return "";
}

/**
 * ChatGPT-inspired Live Voice Mode pairing a Retina audio-reactive fluid orb
 * with live 3D Bob reactions and neural TTS/STT audio metering.
 */
export const VoiceConversationMode: React.FC<VoiceConversationModeProps> = ({
  messages,
  voiceState,
  isLoading,
  isSpeaking,
  isMaximized,
  recordSeconds,
  interimTranscript,
  voiceProvider,
  backendVoiceActive,
  audioLevelRef,
  audioBandsRef,
  reactiveBobLevel,
  continuousMode,
  onToggleContinuous,
  thinkingEnabled,
  onToggleThinking,
  onPrimaryAction,
  onCancelRecording,
  onStopGeneration,
  onClose,
}) => {
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const recentMessages = messages.slice(-8);

  useEffect(() => {
    const el = transcriptRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [recentMessages.length, interimTranscript, isLoading]);

  const isRecording = voiceState === "recording";
  const isTranscribing = voiceState === "transcribing";

  const orbMode: VoiceOrbMode = isRecording
    ? "listening"
    : isTranscribing
      ? "transcribing"
      : isLoading
        ? "thinking"
        : isSpeaking
          ? "speaking"
          : "idle";

  const bobState: FrogMascotState = isRecording
    ? "idle"
    : isTranscribing
      ? "working"
      : isLoading
        ? thinkingEnabled
          ? "thinking"
          : "working"
        : isSpeaking
          ? "done"
          : "idle";

  const statusText = isRecording
    ? `Ouvindo você… ${Math.floor(recordSeconds / 60)}:${String(recordSeconds % 60).padStart(2, "0")}`
    : isTranscribing
      ? backendVoiceActive
        ? "Transcrevendo áudio…"
        : "Processando fala…"
      : isLoading
        ? thinkingEnabled
          ? "Bob está raciocinando em profundidade…"
          : "Bob está preparando a resposta…"
        : isSpeaking
          ? voiceProvider === "gemini"
            ? "Bob está respondendo (Gemini)…"
            : voiceProvider === "openrouter"
              ? "Bob está respondendo (OpenRouter)…"
              : voiceProvider === "edge" || voiceProvider === "neural"
                ? "Bob está falando (Voz Neural)…"
                : "Bob está falando…"
          : "Toque no microfone para conversar com o Bob";

  const primaryLabel = isRecording
    ? "Parar e enviar fala"
    : isLoading
      ? "Parar geração"
      : isSpeaking
        ? "Interromper fala"
        : isTranscribing
          ? "Transcrevendo…"
          : "Falar com Bob";

  const meterLevel = Math.max(0.08, Math.min(1, reactiveBobLevel));

  return (
    <div
      className={`voice-mode-overlay ${isMaximized ? "is-expanded" : "is-windowed"}`}
      role="dialog"
      aria-modal="false"
      aria-label="Modo conversa por voz com Bob"
    >
      {/* Minimal Top Bar */}
      <div className="voice-mode-top">
        <div className="voice-mode-pill">
          <span className={`voice-status-dot is-${orbMode}`} aria-hidden="true" />
          <span>Modo Voz</span>
          {(voiceProvider || backendVoiceActive) && (
            <span className="voice-provider-badge">
              {formatVoiceProviderBadge(voiceProvider ?? "neural")}
            </span>
          )}
        </div>

        <button
          type="button"
          className="voice-close-x"
          onClick={onClose}
          aria-label="Voltar ao chat em texto"
          title="Voltar ao chat"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      {/* Live Conversation Transcript (ChatGPT-clean) */}
      <div className="voice-transcript" ref={transcriptRef}>
        {recentMessages.length === 0 && !interimTranscript.trim() ? (
          <div className="voice-transcript-empty">
            <p>Sua conversa por voz aparece aqui em tempo real.</p>
          </div>
        ) : (
          <div className="voice-transcript-inner">
            {recentMessages.map((m) => (
              <div
                key={m.id}
                className={`voice-turn ${m.role === "user" ? "is-user" : "is-assistant"}`}
              >
                {m.pending ? (
                  <span className="voice-turn-pending">Consultando…</span>
                ) : (
                  <p>{m.text.replace(/\*\*/g, "")}</p>
                )}
              </div>
            ))}
            {isRecording && interimTranscript.trim() && (
              <div className="voice-turn is-user is-interim">
                <p>{interimTranscript}</p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Focal Stage: Reactive 3D Bob + Retina Audio-Reactive Fluid Orb */}
      <div className="voice-focal-stage">
        <div className="voice-duo-visual">
          <div className="voice-bob-stage">
            <FrogMascot
              name="Bob"
              state={bobState}
              size={isMaximized ? 132 : 98}
              followPointer
              showTag={false}
              audioLevel={reactiveBobLevel}
              isListening={isRecording}
            />
          </div>

          <div className="voice-orb-holder">
            <AudioReactiveOrb
              mode={orbMode}
              audioLevelRef={audioLevelRef}
              audioBandsRef={audioBandsRef}
              size={isMaximized ? 122 : 92}
            />
          </div>
        </div>

        <p className="voice-live-status" aria-live="polite">
          {statusText}
        </p>
      </div>

      {/* Clean ChatGPT-style Bottom Pill Dock (Zero overlapping buttons) */}
      <div className="voice-dock-wrap">
        <div className="voice-bottom-pill">
          <div className="voice-pill-left">
            <button
              type="button"
              className={`voice-pill-toggle ${continuousMode ? "is-active" : ""}`}
              onClick={onToggleContinuous}
              aria-pressed={continuousMode}
              title="Reabre o microfone automaticamente após o Bob terminar de falar"
            >
              <Repeat size={13} aria-hidden="true" />
              <span>Contínua</span>
            </button>

            <button
              type="button"
              className={`voice-pill-toggle ${thinkingEnabled ? "is-active" : ""}`}
              onClick={onToggleThinking}
              aria-pressed={thinkingEnabled}
              title="Ativa raciocínio profundo"
            >
              <Brain size={13} aria-hidden="true" />
              <span>Thinking</span>
            </button>
          </div>

          <div className="voice-pill-right">
            {(isRecording || isSpeaking) && (
              <div className="voice-live-meter" aria-hidden="true">
                {[0.55, 0.9, 1.0, 0.85, 0.5].map((w, idx) => (
                  <span
                    key={idx}
                    style={{
                      transform: `scaleY(${Math.max(0.22, Math.min(1, meterLevel * w * 1.15))})`,
                    }}
                  />
                ))}
              </div>
            )}

            <button
              type="button"
              className={`voice-dock-action ${
                isRecording
                  ? "is-recording"
                  : isSpeaking
                    ? "is-speaking"
                    : isLoading
                      ? "is-loading"
                      : "is-idle"
              }`}
              disabled={isTranscribing}
              onClick={isLoading ? onStopGeneration : onPrimaryAction}
              aria-label={primaryLabel}
              title={primaryLabel}
            >
              {isRecording || isLoading ? (
                <Square size={15} fill="currentColor" aria-hidden="true" />
              ) : isSpeaking ? (
                <VolumeX size={17} aria-hidden="true" />
              ) : (
                <Mic size={17} aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              className="voice-dock-exit"
              onClick={isRecording ? onCancelRecording : onClose}
              aria-label={isRecording ? "Cancelar gravação" : "Sair do modo voz"}
              title={isRecording ? "Cancelar gravação" : "Sair do modo voz"}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
