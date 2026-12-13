import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  AudioLines,
  BarChart3,
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  Clock3,
  Compass,
  Database,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Layers,
  Lightbulb,
  LoaderCircle,
  Map as MapIcon,
  MapPin,
  Mic,
  MicOff,
  PanelLeft,
  Plus,
  Search,
  RefreshCw,
  Sparkles,
  Square,
  SquarePen,
  StickyNote,
  Target,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import {
  chatTablesContext,
  generateFullDashboard,
  transcribeVoice,
  type DashboardProgress,
} from "../../api/ambianceClient";
import { formatHa, formatPct, formatSignedHa } from "../../data/analytics";
import { useWorkspace } from "../../state/useWorkspaceStore";
import type { PipelineTable, ThinkingStep, WorkspaceWindow } from "../../types";
import { DashboardProgressBar } from "../ui/DashboardProgressBar";
import {
  createSpeechController,
  isBrowserSpeechRecognitionSupported,
  isBrowserTtsSupported,
  startBrowserRecognition,
  startMicLevelMeter,
  startWavRecording,
  type SpeechProvider,
} from "../../utils/voiceEngine";
import {
  ChainOfThought,
  ChainOfThoughtContent,
  ChainOfThoughtItem,
  ChainOfThoughtStep,
  ChainOfThoughtTrigger,
  CodeBlock,
  CodeBlockCode,
} from "../prompt-kit/ChainOfThought";
import { Loader } from "../prompt-kit/Loader";
import {
  PromptInput,
  PromptInputTextarea,
} from "../prompt-kit/PromptInput";
import {
  Source,
  SourceContent,
  SourceTrigger,
  resolveMessageSources,
} from "../prompt-kit/Source";
import { getDashboardCharts } from "./DashboardCharts";
import { Bob3DIcon, FrogMascot, deriveBobState } from "../ui/ai-agent-mascot";
import { VoiceConversationMode } from "../ui/voice-conversation-mode";

interface ChatModuleProps {
  win: WorkspaceWindow;
}

type ResponseDepth = "Rápido" | "Média" | "Profundo";

interface LocalAttachment {
  id: string;
  name: string;
  size: number;
  textContext?: string;
}

const RESPONSE_DEPTHS: {
  value: ResponseDepth;
  description: string;
  level: 1 | 2 | 3;
  thinking: boolean;
}[] = [
  {
    value: "Rápido",
    description: "Respostas curtas para consultas diretas",
    level: 1,
    thinking: false,
  },
  {
    value: "Média",
    description: "Equilíbrio entre agilidade e contexto",
    level: 2,
    thinking: false,
  },
  {
    value: "Profundo",
    description: "Ativa Thinking passo a passo e SQL detalhado",
    level: 3,
    thinking: true,
  },
];

const MAX_DRAFT_CHARS = 2000;

interface ChatPluginDef {
  id: string;
  slug: string;
  label: string;
  description: string;
  Icon: React.FC<{ size?: number; "aria-hidden"?: boolean | "true" | "false" }>;
  defaultPrompt: (scopeLabel: string) => string;
}

const CHAT_PLUGINS: ChatPluginDef[] = [
  {
    id: "mapa",
    slug: "mapa",
    label: "Mapa",
    description: "Camadas no globo, coroplético e MapBiomas 30 m",
    Icon: MapIcon,
    defaultPrompt: (scope) => `Mostre no mapa o desmatamento e o uso da terra em ${scope} em 2024`,
  },
  {
    id: "evolucao",
    slug: "evolucao",
    label: "Evolução",
    description: "Série histórica animada no player temporal",
    Icon: Clock3,
    defaultPrompt: (scope) => `Mostre a evolução anual do desmatamento em ${scope} de 2018 a 2025`,
  },
  {
    id: "dashboard",
    slug: "dashboard",
    label: "Dashboard",
    description: "Gráficos, KPIs e tabelas comparativas",
    Icon: BarChart3,
    defaultPrompt: (scope) =>
      `Compare produção de soja, rebanho bovino e desmatamento em ${scope} entre 2020 e 2024`,
  },
  {
    id: "relatorio",
    slug: "relatorio",
    label: "Relatório",
    description: "Gera relatório editável em Markdown / PDF",
    Icon: FileText,
    defaultPrompt: (scope) =>
      `Gere um relatório completo em Markdown com gráficos e tabelas para ${scope} de 2018 a 2025`,
  },
  {
    id: "sql",
    slug: "sql",
    label: "Dados SQL",
    description: "Consulta direta IBGE, MapBiomas, SEEG, DETER e Trase",
    Icon: Database,
    defaultPrompt: (scope) =>
      `Quais os 10 municípios com maior rebanho bovino em ${scope} no último ano disponível?`,
  },
  {
    id: "leis",
    slug: "leis",
    label: "Leis",
    description: "Consulta as 29 leis ambientais federais",
    Icon: BookOpen,
    defaultPrompt: () => "O que diz o Código Florestal sobre Reserva Legal e APP para imóveis rurais?",
  },
];

function foldQuery(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function detectMentionRange(
  value: string,
  cursor: number | null,
): { start: number; end: number; query: string } | null {
  const end = cursor ?? value.length;
  const before = value.slice(0, end);
  const match = before.match(/(?:^|\s)@([a-zA-Z0-9_\u00C0-\u00FF-]*)$/);
  if (!match || match.index === undefined) return null;
  const start = match.index + (match[0].startsWith("@") ? 0 : 1);
  return { start, end, query: match[1] };
}

function renderStepIcon(icon?: ThinkingStep["icon"]): React.ReactNode {
  switch (icon) {
    case "search":
      return <Search size={13} />;
    case "database":
      return <Database size={13} />;
    case "lightbulb":
      return <Lightbulb size={13} />;
    case "book":
      return <BookOpen size={13} />;
    case "map":
      return <MapIcon size={13} />;
    case "file":
      return <FileText size={13} />;
    case "target":
      return <Target size={13} />;
    default:
      return <Sparkles size={13} />;
  }
}

function formatFileSize(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isImageFile(name: string): boolean {
  return /\.(png|jpe?g|gif|webp|svg|avif|heic)$/i.test(name);
}

const LevelBars: React.FC<{ level: 1 | 2 | 3; className?: string }> = ({ level, className = "" }) => (
  <span aria-hidden="true" className={`pk-level-bars ${className}`.trim()}>
    {[1, 2, 3].map((i) => (
      <span
        key={i}
        className={`pk-level-bar is-h${i} ${i <= level ? "is-filled" : ""}`}
      />
    ))}
  </span>
);

function inline(text: string): React.ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|@[a-zA-Z0-9_-]+)/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    if (/^@[a-zA-Z0-9_-]+$/.test(part)) {
      return (
        <span key={i} className="chat-inline-mention">
          {part}
        </span>
      );
    }
    return <React.Fragment key={i}>{part.replace(/^#{1,4}\s+/, "")}</React.Fragment>;
  });
}

type TableAlign = "left" | "center" | "right" | null;

function isPipeRow(rawLine: string): boolean {
  const line = rawLine.trim();
  return line.startsWith("|") && line.endsWith("|") && line.length >= 3;
}

function parsePipeCells(rawLine: string): string[] {
  const line = rawLine.trim();
  return line
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
}

function parseSeparatorAlignments(rawLine: string, expectedCols: number): TableAlign[] | null {
  if (!isPipeRow(rawLine) || expectedCols < 2) return null;
  const cells = parsePipeCells(rawLine);
  if (cells.length !== expectedCols) return null;
  const aligns: TableAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-{2,}:?$/.test(cell)) return null;
    if (cell.startsWith(":") && cell.endsWith(":")) aligns.push("center");
    else if (cell.endsWith(":")) aligns.push("right");
    else if (cell.startsWith(":")) aligns.push("left");
    else aligns.push(null);
  }
  return aligns;
}

function isNumericCell(raw: string): boolean {
  const clean = raw
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\s*\[(?:D|T|L)\d+\]/g, "")
    .trim();
  if (!clean || clean === "-" || clean === "—") return false;
  return /^[+-]?(?:(?:R\$|US\$)\s*)?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+|\.\d+)?\s*(?:%|km²|km2|ha|t|tCO₂e|tCO2e|cabeças)?$/i.test(
    clean,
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
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const nextLine = i + 1 < lines.length ? lines[i + 1].trim() : "";
    if (isPipeRow(line)) {
      const headers = parsePipeCells(line);
      const alignments = parseSeparatorAlignments(nextLine, headers.length);
      if (alignments) {
        const bodyRows: string[][] = [];
        let j = i + 2;
        while (j < lines.length && isPipeRow(lines[j])) {
          const rowLine = lines[j].trim();
          if (!parseSeparatorAlignments(rowLine, headers.length)) {
            const cells = parsePipeCells(rowLine);
            while (cells.length < headers.length) cells.push("");
            bodyRows.push(cells.slice(0, headers.length));
          }
          j++;
        }
        if (bodyRows.length > 0) {
          flush();
          const colAlign: TableAlign[] = headers.map((header, ci) => {
            if (alignments[ci]) return alignments[ci];
            if (header.replace(/\*/g, "").trim() === "#") return "right";
            let nonEmpty = 0;
            let numeric = 0;
            for (const row of bodyRows) {
              const cell = (row[ci] ?? "").trim();
              if (!cell || cell === "—" || cell === "-") continue;
              nonEmpty++;
              if (isNumericCell(cell)) numeric++;
            }
            return nonEmpty > 0 && numeric * 2 >= nonEmpty ? "right" : null;
          });
          blocks.push(
            <div key={`tbl-${blocks.length}`} className="chat-md-table-wrap">
              <table className="chat-md-table">
                <thead>
                  <tr>
                    {headers.map((header, ci) => (
                      <th
                        key={ci}
                        className={
                          colAlign[ci] === "right"
                            ? "is-num"
                            : colAlign[ci] === "center"
                              ? "is-center"
                              : undefined
                        }
                      >
                        {inline(header)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {bodyRows.map((row, ri) => (
                    <tr key={ri}>
                      {headers.map((_, ci) => {
                        const cell = row[ci] ?? "";
                        const isNum = colAlign[ci] === "right" || (!colAlign[ci] && isNumericCell(cell));
                        const cls = isNum
                          ? "is-num"
                          : colAlign[ci] === "center"
                            ? "is-center"
                            : undefined;
                        return (
                          <td key={ci} className={cls}>
                            {inline(cell)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>,
          );
          i = j - 1;
          continue;
        }
      }
    }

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
    windows,
    savedChats,
    createNewChat,
    openChatFromHistory,
    toggleMaximize,
    deleteSavedChat,
    runAnalyticalQuestion,
    stopAnalyticalQuestion,
    showMapResult,
    refreshChatMessage,
    setChatDraft,
    openDashboard,
    openEvolutionWithResult,
    openReportStudio,
    addFindingToNotes,
    removeChatAttachedTerritory,
    clearChatAttachedTerritories,
    toggleMapbiomasRaster,
    layers,
    activeMeasurement,
    pipelineHealth,
    showToast,
  } = useWorkspace();

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const composerWrapRef = useRef<HTMLDivElement | null>(null);
  const depthPopoverRef = useRef<HTMLDivElement | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 900 : true,
  );
  const [contextExpanded, setContextExpanded] = useState(false);
  const [responseDepth, setResponseDepth] = useState<ResponseDepth>("Média");
  const [depthMenuOpen, setDepthMenuOpen] = useState(false);
  const [attachments, setAttachments] = useState<LocalAttachment[]>([]);
  const [voiceModeOpen, setVoiceModeOpen] = useState(false);
  const [continuousVoice, setContinuousVoice] = useState(true);
  const [voiceState, setVoiceState] = useState<"idle" | "recording" | "transcribing">("idle");
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [liveInterim, setLiveInterim] = useState("");
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  // Mensagem cujo áudio foi pedido e ainda não começou a tocar.
  const [speechLoadingId, setSpeechLoadingId] = useState<string | null>(null);
  const [voiceProvider, setVoiceProvider] = useState<SpeechProvider | null>(null);
  const [reactiveBobLevel, setReactiveBobLevel] = useState(0);
  const [activePlugins, setActivePlugins] = useState<string[]>([]);
  const [mentionRange, setMentionRange] = useState<{ start: number; end: number; query: string } | null>(null);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [generatingUrl, setGeneratingUrl] = useState<Record<string, string>>({});
  const [generatingLoadingId, setGeneratingLoadingId] = useState<string | null>(null);
  const [generatingProgress, setGeneratingProgress] = useState<DashboardProgress | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const audioLevelRef = useRef<number>(0);
  const audioBandsRef = useRef<Float32Array>(new Float32Array(16));
  const lastBobUiSyncRef = useRef<number>(0);

  const chat = win.chat ?? { messages: [], draft: "" };
  const currentDepth =
    RESPONSE_DEPTHS.find((d) => d.value === responseDepth) ?? RESPONSE_DEPTHS[1];
  const thinkingEnabled = currentDepth.thinking;

  const speechCtrlRef = useRef(createSpeechController());
  const activeWavRef = useRef<{ stop: () => Blob | null; cancel: () => void } | null>(null);
  const activeSttRef = useRef<{ stop: () => void; cancel: () => void } | null>(null);
  const activeMicMeterRef = useRef<{ stop: () => void } | null>(null);
  const sttTimerRef = useRef<number | null>(null);
  const continuousTimerRef = useRef<number | null>(null);
  const autoSpeakNextRef = useRef(false);
  const thinkingRef = useRef(thinkingEnabled);
  thinkingRef.current = thinkingEnabled;
  const voiceModeOpenRef = useRef(voiceModeOpen);
  voiceModeOpenRef.current = voiceModeOpen;
  const continuousVoiceRef = useRef(continuousVoice);
  continuousVoiceRef.current = continuousVoice;
  const activePluginsRef = useRef(activePlugins);
  activePluginsRef.current = activePlugins;
  const startVoiceChatRef = useRef<() => Promise<void>>(async () => {});
  const stopVoiceChatRef = useRef<() => Promise<void>>(async () => {});
  const lastSpokenMsgIdRef = useRef<string | null>(
    [...chat.messages].reverse().find((m) => m.role === "assistant" && !m.pending)?.id ?? null,
  );

  const isLoading = chat.messages.some((m) => m.role === "assistant" && m.pending);
  const canSpeak = pipelineHealth.tts || isBrowserTtsSupported();
  const bobState = deriveBobState(win, nowMs);

  useEffect(() => {
    if (!chat.lastCompletedAt) return;
    const elapsed = Date.now() - chat.lastCompletedAt;
    if (elapsed >= 7000) return;
    const t = window.setTimeout(() => setNowMs(Date.now()), 7100 - elapsed);
    return () => window.clearTimeout(t);
  }, [chat.lastCompletedAt]);

  const handleAudioFrame = (level: number, bands: Float32Array) => {
    audioLevelRef.current = level;
    audioBandsRef.current.set(bands);
    if (!voiceModeOpenRef.current) return;
    const now = performance.now();
    if (level === 0 || now - lastBobUiSyncRef.current > 55) {
      lastBobUiSyncRef.current = now;
      setReactiveBobLevel(level);
    }
  };

  // Deduplicated conversation history list for the fullscreen sidebar
  const historyList = useMemo(() => {
    const map = new Map<
      string,
      { id: string; title: string; updatedAt: string; active: boolean }
    >();
    for (const s of savedChats) {
      map.set(s.id, {
        id: s.id,
        title: s.title,
        updatedAt: s.updatedAt,
        active: s.id === win.id,
      });
    }
    for (const w of windows) {
      if (w.type !== "chat") continue;
      if (!map.has(w.id)) {
        const firstUser = w.chat?.messages.find((m) => m.role === "user")?.text.trim();
        const label =
          firstUser && /^Chat \d+/i.test(w.title)
            ? firstUser.length > 42
              ? `${firstUser.slice(0, 42).trim()}…`
              : firstUser
            : w.title;
        map.set(w.id, {
          id: w.id,
          title: label,
          updatedAt:
            w.chat?.messages[w.chat.messages.length - 1]?.createdAt ||
            new Date().toISOString(),
          active: w.id === win.id,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      return (b.updatedAt || "").localeCompare(a.updatedAt || "");
    });
  }, [savedChats, windows, win.id]);

  const attached = chat.attachedTerritories ?? [];
  const scopeLabel =
    attached.length > 0
      ? attached
          .slice(0, 2)
          .map((t) => (t.kind === "state" ? t.name : `${t.name}/${t.uf}`))
          .join(" e ") + (attached.length > 2 ? ` (+${attached.length - 2})` : "")
      : "Pará";

  const popoverOpen = Boolean(mentionRange);
  const filteredPlugins = useMemo(() => {
    const q = foldQuery(mentionRange?.query ?? "");
    if (!q) return CHAT_PLUGINS;
    return CHAT_PLUGINS.filter(
      (p) =>
        foldQuery(p.slug).includes(q) ||
        foldQuery(p.label).includes(q) ||
        foldQuery(p.description).includes(q),
    );
  }, [mentionRange?.query]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [filteredPlugins.length, mentionRange?.query, popoverOpen]);

  useEffect(() => {
    if (!popoverOpen && !depthMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (popoverOpen && !composerWrapRef.current?.contains(e.target as Node)) {
        setMentionRange(null);
      }
      if (depthMenuOpen && !depthPopoverRef.current?.contains(e.target as Node)) {
        setDepthMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [popoverOpen, depthMenuOpen]);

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

  const activatePlugin = (pluginId: string) => {
    setActivePlugins((prev) => (prev.includes(pluginId) ? prev : [...prev, pluginId]));
    if (mentionRange) {
      const nextDraft = (chat.draft.slice(0, mentionRange.start) + chat.draft.slice(mentionRange.end))
        .replace(/\s{2,}/g, " ")
        .trimStart();
      setChatDraft(win.id, nextDraft);
    }
    setMentionRange(null);
    inputRef.current?.focus();
  };

  const handleAttachFiles = async (fileList: FileList | null) => {
    const files = Array.from(fileList ?? []);
    if (files.length === 0) return;
    const added: LocalAttachment[] = await Promise.all(
      files.slice(0, 6).map(async (f, i) => {
        let textContext: string | undefined;
        if (/\.(txt|md|csv|json)$/i.test(f.name) && f.size <= 250_000) {
          try {
            textContext = (await f.text()).slice(0, 4000);
          } catch {
            textContext = undefined;
          }
        }
        return {
          id: `att-${Date.now().toString(36)}-${i}-${Math.random().toString(36).slice(2, 6)}`,
          name: f.name,
          size: f.size,
          textContext,
        };
      }),
    );
    setAttachments((prev) => [...prev, ...added].slice(0, 6));
    inputRef.current?.focus();
  };

  const submitDraft = () => {
    if (isLoading) return;
    speechCtrlRef.current.unlockAudio();
    const hasDraft = chat.draft.trim().length > 0;
    if (!hasDraft && activePlugins.length === 0 && attachments.length === 0) return;
    const primaryPlugin = activePlugins.length > 0 ? CHAT_PLUGINS.find((p) => p.id === activePlugins[0]) : undefined;
    const fallbackPrompt =
      primaryPlugin?.defaultPrompt(scopeLabel) ??
      (attachments.length > 0 ? `Analise os arquivos anexados (${attachments.map((a) => a.name).join(", ")})` : "");
    const questionText = hasDraft ? chat.draft : fallbackPrompt;
    if (!questionText.trim()) return;
    runAnalyticalQuestion(questionText, win.id, activePlugins, {
      thinking: thinkingEnabled,
      attachments: attachments.length > 0 ? attachments : undefined,
    });
    setActivePlugins([]);
    setAttachments([]);
    setMentionRange(null);
    setDepthMenuOpen(false);
  };

  const handleGenerateFullDashboard = async (msgId: string, questionText: string, tables?: PipelineTable[]) => {
    setGeneratingLoadingId(msgId);
    setGeneratingProgress(null);
    try {
      // As tabelas da resposta vão junto: o backend monta o painel com elas sem consultar de novo.
      const res = await generateFullDashboard(questionText, chatTablesContext(tables), setGeneratingProgress);
      setGeneratingUrl((prev) => ({ ...prev, [msgId]: res.url }));
      window.open(res.url, "_blank", "noopener");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Erro ao gerar painel completo.");
    } finally {
      setGeneratingLoadingId(null);
      setGeneratingProgress(null);
    }
  };

  const handleSpeak = async (msgId: string, text: string) => {
    speechCtrlRef.current.unlockAudio();
    if (continuousTimerRef.current) {
      window.clearTimeout(continuousTimerRef.current);
      continuousTimerRef.current = null;
    }
    if (speakingMsgId === msgId || speechLoadingId === msgId) {
      speechCtrlRef.current.stop();
      setSpeakingMsgId(null);
      setSpeechLoadingId(null);
      return;
    }
    // Até o áudio começar (a voz do servidor leva alguns segundos), o botão mostra o carregamento.
    setSpeechLoadingId(msgId);
    const clearLoading = () => setSpeechLoadingId((cur) => (cur === msgId ? null : cur));
    try {
      await speechCtrlRef.current.speak(text, {
        preferBackend: pipelineHealth.tts,
        onProvider: (prov) => setVoiceProvider(prov),
        onAudioFrame: handleAudioFrame,
        onPlaying: () => {
          clearLoading();
          setSpeakingMsgId(msgId);
        },
        onEnd: () => {
          clearLoading();
          setSpeakingMsgId((cur) => (cur === msgId ? null : cur));
        },
        onError: (errMsg) => {
          clearLoading();
          setSpeakingMsgId(null);
          showToast(errMsg);
        },
      });
    } finally {
      clearLoading();
    }
  };

  useEffect(() => {
    const latest = [...chat.messages]
      .reverse()
      .find((m) => m.role === "assistant" && !m.pending && m.text.trim());
    if (!latest || latest.id === lastSpokenMsgIdRef.current) return;
    lastSpokenMsgIdRef.current = latest.id;
    const shouldSpeak = voiceModeOpenRef.current || autoSpeakNextRef.current;
    autoSpeakNextRef.current = false;
    if (shouldSpeak && canSpeak) {
      void speechCtrlRef.current.speak(latest.text, {
        preferBackend: pipelineHealth.tts,
        onProvider: (prov) => setVoiceProvider(prov),
        onAudioFrame: handleAudioFrame,
        onStart: () => setSpeakingMsgId(latest.id),
        onEnd: () => {
          setSpeakingMsgId((cur) => (cur === latest.id ? null : cur));
          if (voiceModeOpenRef.current && continuousVoiceRef.current) {
            continuousTimerRef.current = window.setTimeout(() => {
              continuousTimerRef.current = null;
              if (voiceModeOpenRef.current && continuousVoiceRef.current) {
                void startVoiceChatRef.current();
              }
            }, 450);
          }
        },
        onError: (errMsg) => {
          setSpeakingMsgId(null);
          showToast(errMsg);
        },
      });
    }
  }, [canSpeak, chat.messages, pipelineHealth.tts, showToast]);

  useEffect(() => {
    const speech = speechCtrlRef.current;
    return () => {
      speech.stop();
      if (sttTimerRef.current) window.clearInterval(sttTimerRef.current);
      if (continuousTimerRef.current) window.clearTimeout(continuousTimerRef.current);
      activeMicMeterRef.current?.stop();
      activeWavRef.current?.cancel();
      activeSttRef.current?.cancel();
    };
  }, []);

  const clearSttTimer = () => {
    if (sttTimerRef.current) {
      window.clearInterval(sttTimerRef.current);
      sttTimerRef.current = null;
    }
  };

  const clearContinuousTimer = () => {
    if (continuousTimerRef.current) {
      window.clearTimeout(continuousTimerRef.current);
      continuousTimerRef.current = null;
    }
  };

  const submitVoiceTranscript = (transcript: string) => {
    const clean = transcript.trim();
    setLiveInterim("");
    if (!clean) {
      showToast("Nenhuma fala detectada. Tente falar mais perto do microfone.");
      return;
    }
    autoSpeakNextRef.current = true;
    runAnalyticalQuestion(clean, win.id, activePluginsRef.current, {
      thinking: thinkingRef.current,
    });
    setActivePlugins([]);
    setMentionRange(null);
  };

  const stopMicMeter = () => {
    if (activeMicMeterRef.current) {
      activeMicMeterRef.current.stop();
      activeMicMeterRef.current = null;
    }
    audioLevelRef.current = 0;
    audioBandsRef.current.fill(0);
    setReactiveBobLevel(0);
  };

  const stopVoiceChat = async () => {
    clearSttTimer();
    clearContinuousTimer();
    stopMicMeter();
    if (activeWavRef.current) {
      const rec = activeWavRef.current;
      activeWavRef.current = null;
      const blob = rec.stop();
      if (!blob) {
        setVoiceState("idle");
        return;
      }
      setVoiceState("transcribing");
      try {
        const res = await transcribeVoice(blob);
        setChatDraft(win.id, "");
        submitVoiceTranscript(res.transcricao || "");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Não foi possível transcrever o áudio.");
      } finally {
        setVoiceState("idle");
        setRecordSeconds(0);
      }
      return;
    }
    if (activeSttRef.current) {
      const stt = activeSttRef.current;
      activeSttRef.current = null;
      stt.stop();
    }
  };
  stopVoiceChatRef.current = stopVoiceChat;

  const cancelVoiceChat = () => {
    clearSttTimer();
    clearContinuousTimer();
    setLiveInterim("");
    stopMicMeter();
    if (activeWavRef.current) {
      activeWavRef.current.cancel();
      activeWavRef.current = null;
    }
    if (activeSttRef.current) {
      activeSttRef.current.cancel();
      activeSttRef.current = null;
    }
    setVoiceState("idle");
    setRecordSeconds(0);
  };

  const startVoiceChat = async () => {
    speechCtrlRef.current.unlockAudio();
    clearContinuousTimer();
    if (speakingMsgId !== null) {
      speechCtrlRef.current.stop();
      setSpeakingMsgId(null);
      if (voiceModeOpenRef.current) {
        return;
      }
    }
    if (voiceState === "recording") {
      await stopVoiceChat();
      return;
    }
    if (voiceState === "transcribing") return;

    speechCtrlRef.current.stop();
    stopMicMeter();
    setSpeakingMsgId(null);
    setRecordSeconds(0);
    setLiveInterim("");

    // Prefer native browser SpeechRecognition for instant live transcripts & zero STT billing errors,
    // paired with live AnalyserNode mic metering for 60fps AudioReactiveOrb & 3D Bob reactivity.
    if (isBrowserSpeechRecognitionSupported()) {
      try {
        setVoiceProvider(pipelineHealth.tts ? "neural" : "browser");
        setVoiceState("recording");
        sttTimerRef.current = window.setInterval(() => {
          setRecordSeconds((s) => s + 1);
        }, 1000);
        const stt = startBrowserRecognition({
          lang: "pt-BR",
          onInterim: (interim) => {
            setLiveInterim(interim);
            if (!voiceModeOpenRef.current) {
              setChatDraft(win.id, interim);
            }
          },
          onFinal: (finalText) => {
            clearSttTimer();
            stopMicMeter();
            activeSttRef.current = null;
            setVoiceState("idle");
            setRecordSeconds(0);
            setChatDraft(win.id, "");
            submitVoiceTranscript(finalText);
          },
          onError: (errMsg) => {
            clearSttTimer();
            stopMicMeter();
            activeSttRef.current = null;
            setVoiceState("idle");
            setRecordSeconds(0);
            setLiveInterim("");
            if (errMsg) showToast(errMsg);
          },
          onEnd: () => {
            clearSttTimer();
            stopMicMeter();
            activeSttRef.current = null;
            setVoiceState("idle");
            setRecordSeconds(0);
          },
        });
        activeSttRef.current = stt;
        void startMicLevelMeter(handleAudioFrame)
          .then((meter) => {
            if (activeSttRef.current !== stt) {
              meter.stop();
            } else {
              activeMicMeterRef.current = meter;
            }
          })
          .catch(() => {
            // Non-fatal: SpeechRecognition still runs even if WebAudio meter isn't granted
          });
      } catch (err) {
        clearSttTimer();
        stopMicMeter();
        setVoiceState("idle");
        showToast(err instanceof Error ? err.message : "Falha ao iniciar microfone.");
      }
      return;
    }

    if (pipelineHealth.voice) {
      try {
        setVoiceProvider("openrouter");
        setVoiceState("recording");
        activeWavRef.current = await startWavRecording({
          maxSeconds: 60,
          onTick: (sec) => setRecordSeconds(sec),
          onAudioFrame: handleAudioFrame,
          autoStopOnSilence: voiceModeOpenRef.current && continuousVoiceRef.current,
          silenceMs: 1800,
          onSilenceStop: () => {
            void stopVoiceChatRef.current();
          },
          onAutoStop: () => {
            void stopVoiceChatRef.current();
          },
        });
      } catch (err) {
        setVoiceState("idle");
        showToast(err instanceof Error ? err.message : "Microfone indisponível.");
      }
      return;
    }

    showToast(
      "Entrada de voz indisponível. Verifique o microfone ou a configuração do servidor.",
    );
  };

  startVoiceChatRef.current = startVoiceChat;

  const openVoiceConversation = () => {
    setDepthMenuOpen(false);
    speechCtrlRef.current.unlockAudio();
    setVoiceModeOpen(true);
    if (voiceState === "idle" && !isLoading && speakingMsgId === null) {
      void startVoiceChat();
    }
  };

  const closeVoiceConversation = () => {
    clearContinuousTimer();
    cancelVoiceChat();
    speechCtrlRef.current.stop();
    setSpeakingMsgId(null);
    setVoiceModeOpen(false);
  };

  const canSend =
    chat.draft.trim().length > 0 || activePlugins.length > 0 || attachments.length > 0;
  const nearLimit = chat.draft.length >= Math.round(MAX_DRAFT_CHARS * 0.8);

  const starterItems = [
    {
      label: "Quanto a soja avançou em Sorriso desde 2000?",
      prompt: "Quanto a soja avançou em Sorriso desde 2000?",
      Icon: Compass,
    },
    ...(pipelineHealth.online
      ? [
          {
            label: "Qual o ranking de abate bovino por estado?",
            prompt: "Qual o ranking de abate bovino por estado?",
            Icon: BarChart3,
          },
        ]
      : [
          {
            label: `Mostre no mapa o desmatamento em ${scopeLabel}`,
            prompt: `Mostre no mapa o desmatamento em ${scopeLabel} em 2024`,
            Icon: MapIcon,
          },
        ]),
    {
      label: "O que diz o Código Florestal sobre Reserva Legal e APP?",
      prompt: "O que diz o Código Florestal sobre Reserva Legal e APP?",
      Icon: BookOpen,
    },
  ];

  // Clean ChatGPT single-pill composer shared by windowed, fullscreen centered, and thread-bottom states
  const renderComposer = () => (
    <div ref={composerWrapRef} className="chat-composer-wrap">
      {popoverOpen && (
        <div className="chat-plugin-popover" role="listbox" aria-label="Plugins da IA disponíveis">
          <div className="chat-plugin-popover-head">
            <span>Plugins · selecione ou continue digitando</span>
          </div>
          {filteredPlugins.length === 0 ? (
            <div className="chat-plugin-empty">
              Nenhum plugin encontrado para “@{mentionRange?.query}”.
            </div>
          ) : (
            filteredPlugins.map((plugin, idx) => {
              const { id, slug, label, description, Icon } = plugin;
              const isSelected = activePlugins.includes(id);
              const isHighlighted = idx === highlightIdx;
              return (
                <button
                  key={id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`chat-plugin-option ${isHighlighted ? "is-highlighted" : ""} ${
                    isSelected ? "is-active" : ""
                  }`}
                  onMouseEnter={() => setHighlightIdx(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    activatePlugin(id);
                  }}
                >
                  <span className="chat-plugin-option-icon" aria-hidden="true">
                    <Icon size={14} />
                  </span>
                  <span className="chat-plugin-option-text">
                    <strong>
                      @{slug} <em>· {label}</em>
                    </strong>
                    <small>{description}</small>
                  </span>
                  {isSelected && (
                    <span className="chat-plugin-option-check" aria-hidden="true">
                      <Check size={13} />
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      )}

      {activePlugins.length > 0 && (
        <div className="chat-active-plugins" aria-label="Plugins ativos na mensagem">
          {activePlugins.map((pid) => {
            const def = CHAT_PLUGINS.find((p) => p.id === pid);
            if (!def) return null;
            const { Icon, slug } = def;
            return (
              <span key={pid} className="chat-active-plugin-chip">
                <Icon size={11} aria-hidden="true" />
                <span>@{slug}</span>
                <button
                  type="button"
                  onClick={() => setActivePlugins((prev) => prev.filter((item) => item !== pid))}
                  aria-label={`Remover @${slug}`}
                >
                  <X size={11} aria-hidden="true" />
                </button>
              </span>
            );
          })}
        </div>
      )}

      {voiceState !== "idle" && !voiceModeOpen && (
        <div className="chat-voice-banner" role="status" aria-live="polite">
          <span className="pk-voice-wave" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </span>
          <span className="chat-voice-banner-text">
            {voiceState === "transcribing"
              ? "Transcrevendo áudio…"
              : `Ouvindo… ${Math.floor(recordSeconds / 60)}:${String(recordSeconds % 60).padStart(2, "0")}`}
          </span>
          {voiceState === "recording" && (
            <button
              type="button"
              className="chat-voice-cancel"
              onClick={cancelVoiceChat}
              aria-label="Cancelar gravação de voz"
            >
              <X size={12} aria-hidden="true" />
              <span>Cancelar</span>
            </button>
          )}
        </div>
      )}

      <PromptInput
        className="cgpt-composer"
        value={chat.draft}
        onValueChange={(val) => {
          const clamped = val.slice(0, MAX_DRAFT_CHARS);
          setChatDraft(win.id, clamped);
          setMentionRange(detectMentionRange(clamped, inputRef.current?.selectionStart ?? clamped.length));
        }}
        isLoading={isLoading}
        onSubmit={submitDraft}
      >
        {attachments.length > 0 && (
          <div className="pk-attach-row" aria-label="Arquivos anexados ao rascunho">
            {attachments.map((att) => {
              const isImg = isImageFile(att.name);
              return (
                <span key={att.id} className="pk-attach-chip">
                  <span className={`pk-attach-icon ${isImg ? "is-image" : "is-doc"}`} aria-hidden="true">
                    {isImg ? <ImageIcon size={12} /> : <FileText size={12} />}
                  </span>
                  <span className="pk-attach-name">{att.name}</span>
                  <span className="pk-attach-size">{formatFileSize(att.size)}</span>
                  <button
                    type="button"
                    className="pk-attach-remove"
                    aria-label={`Remover ${att.name}`}
                    onClick={() => setAttachments((prev) => prev.filter((item) => item.id !== att.id))}
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                </span>
              );
            })}
          </div>
        )}

        <div className="cgpt-pill-row">
          <button
            type="button"
            className="cgpt-plus-btn"
            aria-label="Anexar arquivos"
            title="Anexar arquivo (.txt, .md, .csv, .json, imagem)"
            onClick={() => fileInputRef.current?.click()}
          >
            <Plus size={17} aria-hidden="true" />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".txt,.md,.csv,.json,.pdf,.png,.jpg,.jpeg,.webp"
            style={{ display: "none" }}
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              void handleAttachFiles(e.target.files);
              e.target.value = "";
            }}
          />

          <PromptInputTextarea
            ref={inputRef}
            maxLength={MAX_DRAFT_CHARS}
            placeholder={
              voiceState === "recording"
                ? "Ouvindo… clique para enviar"
                : "Pergunte ao Bob…"
            }
            aria-label={`Mensagem em ${win.title}`}
            onClick={(e) => {
              setMentionRange(
                detectMentionRange(e.currentTarget.value, e.currentTarget.selectionStart),
              );
            }}
            onKeyDown={(e) => {
              if (popoverOpen && filteredPlugins.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setHighlightIdx((prev) => (prev + 1) % filteredPlugins.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setHighlightIdx(
                    (prev) => (prev - 1 + filteredPlugins.length) % filteredPlugins.length,
                  );
                  return;
                }
                if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  const chosen = filteredPlugins[highlightIdx] ?? filteredPlugins[0];
                  if (chosen) activatePlugin(chosen.id);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setMentionRange(null);
                  return;
                }
              } else if (e.key === "Backspace" && !chat.draft && activePlugins.length > 0) {
                setActivePlugins((prev) => prev.slice(0, -1));
              }
            }}
          />

          <div className="cgpt-pill-controls">
            <div ref={depthPopoverRef} className="pk-model-wrap">
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={depthMenuOpen}
                aria-label={`Profundidade: ${responseDepth}`}
                onClick={() => setDepthMenuOpen((o) => !o)}
                className={`cgpt-depth-trigger ${thinkingEnabled ? "is-deep" : ""}`}
              >
                <span>{responseDepth}</span>
                <ChevronDown
                  size={12}
                  className={`pk-model-chevron ${depthMenuOpen ? "is-open" : ""}`}
                  aria-hidden="true"
                />
              </button>

              {depthMenuOpen && (
                <div className="pk-model-popover is-right" role="listbox" aria-label="Profundidade da resposta">
                  {RESPONSE_DEPTHS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={opt.value === responseDepth}
                      className={`pk-model-option ${opt.value === responseDepth ? "is-selected" : ""}`}
                      onClick={() => {
                        setResponseDepth(opt.value);
                        setDepthMenuOpen(false);
                        inputRef.current?.focus();
                      }}
                    >
                      <LevelBars level={opt.level} className="pk-model-option-bars" />
                      <span className="pk-model-option-body">
                        <strong>{opt.value}</strong>
                        <small>{opt.description}</small>
                      </span>
                      {opt.value === responseDepth && (
                        <Check size={13} className="pk-model-option-check" aria-hidden="true" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {nearLimit && (
              <span className="pk-char-count" aria-live="polite">
                {chat.draft.length}/{MAX_DRAFT_CHARS}
              </span>
            )}

            <button
              type="button"
              className={`cgpt-mic-btn ${voiceState === "recording" ? "is-recording" : ""}`}
              aria-label={voiceState === "recording" ? "Parar e enviar fala" : "Ditar pergunta"}
              aria-pressed={voiceState === "recording"}
              title={voiceState === "recording" ? "Enviar fala" : "Ditar por voz"}
              disabled={voiceState === "transcribing" || isLoading}
              onClick={() => void startVoiceChat()}
            >
              {voiceState === "recording" ? (
                <MicOff size={15} aria-hidden="true" />
              ) : (
                <Mic size={15} aria-hidden="true" />
              )}
            </button>

            {isLoading ? (
              <button
                type="button"
                className="pk-send-btn is-stop"
                aria-label="Parar geração"
                title="Parar geração"
                onClick={() => stopAnalyticalQuestion(win.id)}
              >
                <span className="pk-send-ring" aria-hidden="true" />
                <Square size={11} fill="currentColor" aria-hidden="true" />
              </button>
            ) : canSend ? (
              <button
                type="button"
                className="pk-send-btn"
                aria-label="Enviar mensagem"
                title="Enviar"
                onClick={submitDraft}
              >
                <ArrowUp size={16} strokeWidth={2.4} aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                className="pk-send-btn is-voice-mode"
                aria-label="Abrir modo conversa por voz"
                title="Modo Conversa por Voz"
                onClick={openVoiceConversation}
              >
                <AudioLines size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </PromptInput>
    </div>
  );

  const renderAttachedTerritories = () =>
    (chat.attachedTerritories?.length ?? 0) > 0 &&
    (() => {
      const formatChip = (item: (typeof attached)[number]) =>
        item.kind === "state" ? `${item.name} (${item.code})` : `${item.name}/${item.uf}`;
      const compactSummary = attached.length > 2;
      return (
        <div className="chat-context-bar" aria-label="Territórios anexados à pergunta">
          <div className="chat-context-head">
            {!compactSummary ? (
              <div className="chat-context-chips">
                {attached.map((item) => (
                  <span key={`${item.kind}-${item.code}`} className="chat-context-chip">
                    <MapPin size={11} aria-hidden="true" />
                    <span>{formatChip(item)}</span>
                    <button
                      type="button"
                      onClick={() => removeChatAttachedTerritory(win.id, item.kind, item.code)}
                      aria-label={`Remover ${item.name}`}
                    >
                      <X size={11} aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <button
                type="button"
                className="chat-context-summary-btn"
                onClick={() => setContextExpanded((v) => !v)}
                aria-expanded={contextExpanded}
              >
                <MapPin size={11} aria-hidden="true" />
                <span>
                  {attached.length} territórios anexados ({formatChip(attached[0])}…)
                </span>
                {contextExpanded ? (
                  <ChevronUp size={12} aria-hidden="true" />
                ) : (
                  <ChevronDown size={12} aria-hidden="true" />
                )}
              </button>
            )}
            <button
              type="button"
              className="chat-context-clear"
              onClick={() => {
                setContextExpanded(false);
                clearChatAttachedTerritories(win.id);
              }}
            >
              Limpar
            </button>
          </div>

          {compactSummary && contextExpanded && (
            <div className="chat-context-list">
              {attached.map((item) => (
                <span key={`${item.kind}-${item.code}`} className="chat-context-chip">
                  <span>{formatChip(item)}</span>
                  <button
                    type="button"
                    onClick={() => removeChatAttachedTerritory(win.id, item.kind, item.code)}
                    aria-label={`Remover ${item.name}`}
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      );
    })();

  const renderMessagesThread = () => (
    <div className="chat-thread" ref={threadRef}>
      <div className="chat-thread-inner">
        {chat.messages.map((msg, idx) => {
          const prevUserMsg = idx > 0 ? chat.messages[idx - 1]?.text : msg.text;
          const hasPanelData = Boolean(
            (msg.dashboard &&
              ((msg.dashboard.widgets?.length ?? 0) > 0 ||
                (msg.dashboard.tables?.length ?? 0) > 0)) ||
              (msg.tables && msg.tables.length > 0),
          );
          const hasChart = getDashboardCharts(msg.dashboard, msg.tables ?? []).length > 0;
          const sourceBadges =
            !msg.pending && msg.role === "assistant" ? resolveMessageSources(msg) : [];

          return (
            <div
              key={msg.id}
              data-msg-id={msg.id}
              className={`cgpt-msg ${
                msg.role === "user" ? "cgpt-msg--user" : "cgpt-msg--assistant"
              }`}
            >
              {msg.pending ? (
                <div className="chat-typing-row">
                  <Loader variant="typing" size="md" text={msg.text} />
                  <span className="chat-typing-label">
                    {msg.thinkingUsed ? "Raciocinando…" : "Escrevendo…"}
                  </span>
                </div>
              ) : (
                <>
                  {msg.role === "assistant" && msg.thinkingSteps && msg.thinkingSteps.length > 0 && (
                    <ChainOfThought>
                      {msg.thinkingSteps.map((step, sIdx) => (
                        <ChainOfThoughtStep key={step.id} defaultOpen={sIdx === 0}>
                          <ChainOfThoughtTrigger leftIcon={renderStepIcon(step.icon)}>
                            {step.title}
                          </ChainOfThoughtTrigger>
                          <ChainOfThoughtContent>
                            {step.items.map((item, iIdx) => (
                              <ChainOfThoughtItem key={iIdx}>
                                <span>{item.text}</span>
                                {item.code && (
                                  <CodeBlock className="mt-1">
                                    <CodeBlockCode code={item.code} language={item.language || "sql"} />
                                  </CodeBlock>
                                )}
                              </ChainOfThoughtItem>
                            ))}
                          </ChainOfThoughtContent>
                        </ChainOfThoughtStep>
                      ))}
                    </ChainOfThought>
                  )}

                  {/* Resposta reaproveitada do histórico do navegador (sem gastar IA) */}
                  {msg.role === "assistant" && msg.savedFromHistoryAt && !msg.interrupted && (
                    <div className="chat-saved-notice">
                      <span className="saved-history-badge">
                        Resposta salva em {formatDayMonth(msg.savedFromHistoryAt)}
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
                  {msg.role === "assistant" && msg.interrupted && (
                    <span className="assistant-badge is-interrupted">Interrompida</span>
                  )}

                  <div className="chat-text">
                    <FormattedText text={msg.text} />
                  </div>
                </>
              )}

              {msg.role === "user" && msg.attachments && msg.attachments.length > 0 && (
                <div className="chat-msg-attachments" aria-label="Arquivos anexados">
                  {msg.attachments.map((att) => (
                    <span key={att.id} className="chat-msg-attachment-chip">
                      {isImageFile(att.name) ? (
                        <ImageIcon size={11} aria-hidden="true" />
                      ) : (
                        <FileText size={11} aria-hidden="true" />
                      )}
                      <span>{att.name}</span>
                      <small>{formatFileSize(att.size)}</small>
                    </span>
                  ))}
                </div>
              )}

              {msg.role === "user" && msg.activePlugins && msg.activePlugins.length > 0 && (
                <div className="chat-msg-plugins" aria-label="Plugins ativados na pergunta">
                  {msg.activePlugins.map((pid) => {
                    const def = CHAT_PLUGINS.find((p) => p.id === pid);
                    return (
                      <span key={pid} className="chat-msg-plugin-tag">
                        @{def?.slug ?? pid}
                      </span>
                    );
                  })}
                </div>
              )}

              {msg.role === "user" &&
                msg.attachedTerritoryLabels &&
                msg.attachedTerritoryLabels.length > 0 && (
                  <div
                    className="chat-msg-context"
                    aria-label="Territórios anexados"
                    title={msg.attachedTerritoryLabels.join(", ")}
                  >
                    <MapPin size={11} aria-hidden="true" />
                    <span>
                      {msg.attachedTerritoryLabels.length <= 3
                        ? msg.attachedTerritoryLabels.join(" · ")
                        : `${msg.attachedTerritoryLabels.length} territórios`}
                    </span>
                  </div>
                )}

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
                      onClick={() =>
                        openDashboard("chart", {
                          maximize: Boolean(win.maximized),
                          sourceChatId: win.id,
                        })
                      }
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
                        onClick={() => {
                          toggleMapbiomasRaster("soy");
                          if (win.maximized) toggleMaximize(win.id);
                        }}
                        aria-pressed={layers.mapbiomasRaster}
                      >
                        <Layers size={14} aria-hidden="true" />
                        <span>
                          {layers.mapbiomasRaster
                            ? "Ocultar MapBiomas 30 m"
                            : "Uso da terra (30 m)"}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {msg.role === "assistant" && !msg.pending && (
                <div className="chat-live-extras">
                  {(msg.mapSpec || msg.temporal || msg.report || (!msg.summary && hasPanelData)) && (
                    <div className="summary-actions">
                      {msg.mapSpec && (
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          onClick={() => {
                            showMapResult(msg.mapSpec);
                            if (win.maximized) toggleMaximize(win.id);
                          }}
                        >
                          <Layers size={14} aria-hidden="true" />
                          <span>Ver no mapa</span>
                        </button>
                      )}
                      {msg.temporal && (
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() =>
                            openEvolutionWithResult(msg.temporal!, msg.dashboard ?? null)
                          }
                        >
                          <Clock3 size={14} aria-hidden="true" />
                          <span>Reproduzir no player</span>
                        </button>
                      )}
                      {msg.report && (
                        <button
                          type="button"
                          className="btn-primary btn-sm"
                          onClick={() => openReportStudio(msg.report)}
                        >
                          <FileText size={14} aria-hidden="true" />
                          <span>Abrir relatório</span>
                        </button>
                      )}
                      {!msg.summary && hasPanelData && (
                        <button
                          type="button"
                          className="btn-primary btn-sm"
                          onClick={() =>
                            openDashboard(hasChart ? "chart" : "pipeline", {
                              maximize: Boolean(win.maximized),
                              sourceChatId: win.id,
                              evidence: { dashboard: msg.dashboard, tables: msg.tables },
                            })
                          }
                        >
                          <BarChart3 size={14} aria-hidden="true" />
                          <span>{hasChart ? "Abrir gráficos" : "Abrir evidências"}</span>
                        </button>
                      )}
                    </div>
                  )}

                  <div className="cgpt-msg-meta-row">
                    {msg.isDemo && <span className="demo-pill">Demonstração</span>}
                    {msg.thinkingUsed && (
                      <span className="cgpt-meta-tag">
                        <Brain size={11} aria-hidden="true" /> Profundo
                      </span>
                    )}
                    {typeof msg.seconds === "number" && msg.seconds > 0 && (
                      <span className="cgpt-meta-tag">{msg.seconds}s</span>
                    )}
                    {hasPanelData && msg.isLive && pipelineHealth.online && pipelineHealth.analytics && (
                      <button
                        type="button"
                        className="cgpt-meta-btn"
                        disabled={generatingLoadingId === msg.id}
                        onClick={() =>
                          void handleGenerateFullDashboard(msg.id, prevUserMsg || msg.text, msg.tables)
                        }
                      >
                        {generatingLoadingId === msg.id ? (
                          <LoaderCircle size={12} className="cgpt-meta-spinner" aria-hidden="true" />
                        ) : (
                          <ExternalLink size={12} aria-hidden="true" />
                        )}
                        <span>
                          {generatingLoadingId === msg.id
                            ? generatingProgress
                              ? `Gerando… ${generatingProgress.step}/${generatingProgress.total}`
                              : "Gerando…"
                            : generatingUrl[msg.id]
                              ? "Abrir painel completo"
                              : "Painel completo (IA)"}
                        </span>
                      </button>
                    )}
                    {canSpeak && (
                      <button
                        type="button"
                        className={`cgpt-meta-btn ${speakingMsgId === msg.id ? "is-speaking" : ""}`}
                        onClick={() => void handleSpeak(msg.id, msg.text)}
                        aria-pressed={speakingMsgId === msg.id}
                        aria-busy={speechLoadingId === msg.id}
                        title={speechLoadingId === msg.id ? "Clique para cancelar" : undefined}
                      >
                        {speechLoadingId === msg.id ? (
                          <LoaderCircle size={12} className="cgpt-meta-spinner" aria-hidden="true" />
                        ) : (
                          <Volume2 size={12} aria-hidden="true" />
                        )}
                        <span>
                          {speechLoadingId === msg.id
                            ? "Carregando voz…"
                            : speakingMsgId === msg.id
                              ? "Parar áudio"
                              : "Ouvir"}
                        </span>
                      </button>
                    )}
                  </div>
                  {generatingLoadingId === msg.id && (
                    <DashboardProgressBar progress={generatingProgress} />
                  )}

                  {sourceBadges.length > 0 && (
                    <div className="chat-sources-strip" aria-label="Fontes consultadas">
                      {sourceBadges.map((src) => (
                        <Source key={src.key} href={src.href}>
                          <SourceTrigger
                            showFavicon
                            domain={src.domain}
                            sourceId={src.sourceId}
                            label={src.label}
                          />
                          <SourceContent
                            title={src.title}
                            description={src.description}
                            domain={src.domain}
                            sourceId={src.sourceId}
                          />
                        </Source>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );

  const renderSuggestionsList = () => (
    <div className="cgpt-suggestions-list" aria-label="Sugestões de pergunta">
      {starterItems.map(({ label, prompt, Icon }) => (
        <button
          key={label}
          type="button"
          className="cgpt-suggestion-row"
          onClick={() => {
            setChatDraft(win.id, prompt);
            inputRef.current?.focus();
          }}
        >
          <Icon size={15} className="cgpt-suggestion-icon" aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );

  // Fullscreen ChatGPT-style workspace (Collapsible history sidebar + Bob 3D hero when empty)
  if (win.maximized) {
    return (
      <div className="module-chat cgpt-layout">
        <aside
          className={`cgpt-sidebar ${sidebarOpen ? "is-open" : "is-closed"}`}
          aria-label="Histórico de conversas"
        >
          <div className="cgpt-sidebar-top">
            <div className="cgpt-sidebar-brand">
              <Bob3DIcon state={bobState} size={24} />
              <span>Bob</span>
            </div>
            <button
              type="button"
              className="cgpt-sidebar-toggle"
              onClick={() => setSidebarOpen(false)}
              aria-label="Recolher histórico"
              title="Recolher barra lateral"
            >
              <PanelLeft size={16} aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            className="cgpt-new-chat-btn"
            onClick={() => createNewChat(true)}
          >
            <SquarePen size={15} aria-hidden="true" />
            <span>Novo chat</span>
          </button>

          <div className="cgpt-sidebar-section-label">Recentes</div>
          <div className="cgpt-history-list">
            {historyList.map((item) => (
              <div
                key={item.id}
                className={`cgpt-history-item ${item.active ? "is-active" : ""}`}
              >
                <button
                  type="button"
                  className="cgpt-history-select"
                  onClick={() => openChatFromHistory(item.id, true)}
                  title={item.title}
                >
                  <span>{item.title}</span>
                </button>
                <button
                  type="button"
                  className="cgpt-history-delete"
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteSavedChat(item.id);
                  }}
                  aria-label={`Excluir ${item.title}`}
                  title="Excluir conversa"
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        </aside>

        <div className="cgpt-main">
          {!sidebarOpen && (
            <div className="cgpt-main-topbar">
              <button
                type="button"
                className="cgpt-sidebar-toggle"
                onClick={() => setSidebarOpen(true)}
                aria-label="Abrir histórico de conversas"
                title="Abrir histórico"
              >
                <PanelLeft size={16} aria-hidden="true" />
              </button>
            </div>
          )}

          {chat.messages.length === 0 ? (
            <div className="cgpt-empty-fullscreen">
              <div className="cgpt-empty-hero-wrap">
                <FrogMascot
                  name="Bob"
                  state={bobState}
                  size={128}
                  followPointer
                  showTag={false}
                />
                <h2 className="cgpt-empty-heading">Por onde começamos?</h2>
                {renderAttachedTerritories()}
                {renderComposer()}
                {renderSuggestionsList()}
              </div>
            </div>
          ) : (
            <>
              {renderMessagesThread()}
              <div className="chat-bottom-dock">
                <div className="chat-bottom-inner">
                  {renderAttachedTerritories()}
                  {renderComposer()}
                </div>
              </div>
            </>
          )}

          {voiceModeOpen && (
            <VoiceConversationMode
              messages={chat.messages}
              voiceState={voiceState}
              isLoading={isLoading}
              isSpeaking={speakingMsgId !== null}
              isMaximized={true}
              recordSeconds={recordSeconds}
              interimTranscript={liveInterim}
              voiceProvider={voiceProvider}
              backendVoiceActive={pipelineHealth.tts}
              audioLevelRef={audioLevelRef}
              audioBandsRef={audioBandsRef}
              reactiveBobLevel={reactiveBobLevel}
              continuousMode={continuousVoice}
              onToggleContinuous={() => {
                setContinuousVoice((v) => {
                  if (v) clearContinuousTimer();
                  return !v;
                });
              }}
              thinkingEnabled={thinkingEnabled}
              onToggleThinking={() =>
                setResponseDepth((cur) => (cur === "Profundo" ? "Média" : "Profundo"))
              }
              onPrimaryAction={() => void startVoiceChat()}
              onCancelRecording={cancelVoiceChat}
              onStopGeneration={() => stopAnalyticalQuestion(win.id)}
              onClose={closeVoiceConversation}
            />
          )}
        </div>
      </div>
    );
  }

  // Minimal, clutter-free Floating / Grid Window mode (no inner Bob box; compact ChatGPT look)
  return (
    <div className="module-chat cgpt-windowed">
      <button
        type="button"
        className="cgpt-sidebar-toggle"
        onClick={() => {
          setSidebarOpen(true);
          toggleMaximize(win.id);
        }}
        aria-label="Abrir histórico de conversas"
        title="Abrir histórico"
      >
        <PanelLeft size={16} aria-hidden="true" />
      </button>
      {chat.messages.length === 0 ? (
        <div className="cgpt-empty-windowed">
          <h3 className="cgpt-empty-window-title">Como posso ajudar?</h3>
          {renderSuggestionsList()}
        </div>
      ) : (
        renderMessagesThread()
      )}

      <div className="chat-bottom-dock">
        <div className="chat-bottom-inner">
          {renderAttachedTerritories()}
          {renderComposer()}
        </div>
      </div>

      {voiceModeOpen && (
        <VoiceConversationMode
          messages={chat.messages}
          voiceState={voiceState}
          isLoading={isLoading}
          isSpeaking={speakingMsgId !== null}
          isMaximized={false}
          recordSeconds={recordSeconds}
          interimTranscript={liveInterim}
          voiceProvider={voiceProvider}
          backendVoiceActive={pipelineHealth.tts}
          audioLevelRef={audioLevelRef}
          audioBandsRef={audioBandsRef}
          reactiveBobLevel={reactiveBobLevel}
          continuousMode={continuousVoice}
          onToggleContinuous={() => {
            setContinuousVoice((v) => {
              if (v) clearContinuousTimer();
              return !v;
            });
          }}
          thinkingEnabled={thinkingEnabled}
          onToggleThinking={() =>
            setResponseDepth((cur) => (cur === "Profundo" ? "Média" : "Profundo"))
          }
          onPrimaryAction={() => void startVoiceChat()}
          onCancelRecording={cancelVoiceChat}
          onStopGeneration={() => stopAnalyticalQuestion(win.id)}
          onClose={closeVoiceConversation}
        />
      )}
    </div>
  );
};
