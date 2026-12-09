import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BarChart3,
  Brain,
  Clock3,
  FileText,
  FolderKanban,
  LayoutGrid,
  MapPin,
  Maximize2,
  MessageSquare,
  Mic,
  MousePointerClick,
  Pause,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useWorkspace } from "../state/useWorkspaceStore";
import { createSpeechController, isBrowserTtsSupported } from "../utils/voiceEngine";

type LessonId =
  | "globe-search"
  | "selection-report"
  | "chat-plugins"
  | "evolution-mapbiomas"
  | "windows-grid";

interface LessonChapter {
  at: number;
  title: string;
  caption: string;
}

interface LessonDef {
  id: LessonId;
  title: string;
  subtitle: string;
  category: string;
  duration: number;
  ctaLabel: string;
  chapters: LessonChapter[];
}

const LESSONS: LessonDef[] = [
  {
    id: "globe-search",
    title: "Globo 3D & Busca Rápida ⌘K",
    subtitle: "Encontre qualquer município, estado, camada de emissões ou ferramenta sem digitar prompts longos.",
    category: "Navegação",
    duration: 12,
    ctaLabel: "Experimentar Busca ⌘K",
    chapters: [
      { at: 0, title: "Globo interativo", caption: "Gire o planeta, dê zoom e navegue livremente por todo o Brasil." },
      { at: 3.6, title: "Paleta ⌘K do app", caption: "Pressione ⌘K (ou clique na barra do topo) para buscar municípios, camadas e módulos." },
      { at: 7.8, title: "Camadas e emissões", caption: "Ative Emissões SEEG, MapBiomas 30 m ou Investigações salvas em um clique." },
    ],
  },
  {
    id: "selection-report",
    title: "Multi-Seleção & Relatório PDF",
    subtitle: "Selecione municípios ou estados direto no mapa segurando Shift e gere relatórios editáveis.",
    category: "Territórios",
    duration: 14,
    ctaLabel: "Ativar Seleção no Mapa",
    chapters: [
      { at: 0, title: "Divisas precisas", caption: "Ligue a Seleção Territorial no botão '+' para ver as divisas municipais nítidas." },
      { at: 4.5, title: "Multi-seleção com Shift", caption: "Segure Shift/Ctrl e marque vários municípios ou estados para compará-los." },
      { at: 9.2, title: "Relatório MD / PDF", caption: "Gere automaticamente tabelas, gráficos e texto editável pronto para exportar em PDF." },
    ],
  },
  {
    id: "chat-plugins",
    title: "Chat IA: @plugins, Thinking e Voz",
    subtitle: "Acione ferramentas com @, veja o raciocínio SQL passo a passo e converse usando voz.",
    category: "Inteligência Artificial",
    duration: 14,
    ctaLabel: "Abrir Chat IA",
    chapters: [
      { at: 0, title: "Plugins via @", caption: "Digite @ no campo de texto para chamar @mapa, @evolucao, @dashboard, @relatorio ou @sql." },
      { at: 4.8, title: "Thinking & SQL", caption: "Ligue o botão Thinking para acompanhar a cadeia de raciocínio e as consultas SQL." },
      { at: 9.6, title: "Chat por voz e Fontes", caption: "Fale pelo microfone, ouça as respostas e confira os badges das fontes oficiais." },
    ],
  },
  {
    id: "evolution-mapbiomas",
    title: "Evolução Temporal & MapBiomas 30 m",
    subtitle: "Configure o recorte histórico sem IA, anime mapas ano a ano e sincronize com gráficos.",
    category: "Séries Temporais",
    duration: 12,
    ctaLabel: "Abrir Módulo Evolução",
    chapters: [
      { at: 0, title: "Dock radial no '+'", caption: "Abra o menu '+' circular e escolha Evolução para configurar métricas e anos." },
      { at: 4.0, title: "Player no mapa", caption: "Reproduza a linha do tempo em 0.5x, 1x ou 2x enquanto o mapa e o gráfico avançam juntos." },
      { at: 8.2, title: "Cobertura 30 m", caption: "Alterne classes do MapBiomas para enxergar floresta, pastagem e soja ano a ano." },
    ],
  },
  {
    id: "windows-grid",
    title: "Janelas, Grade, Tela Cheia & Salvar",
    subtitle: "Organize cards livres ou em grade lateral, expanda em tela cheia e gerencie investigações.",
    category: "Workspace",
    duration: 12,
    ctaLabel: "Abrir Investigações",
    chapters: [
      { at: 0, title: "Cards móveis e orbes", caption: "Arraste janelas livremente ou minimize qualquer módulo para uma bolinha discreta." },
      { at: 4.0, title: "Grade e Tela Cheia", caption: "Clique no ícone de Grade no topo da janela para encaixar ou expanda para tela cheia." },
      { at: 8.0, title: "Painel de Investigações", caption: "Salve, renomeie, duplique ou exclua investigações completas no painel esquerdo." },
    ],
  },
];

// Motion-design easing primitives (Remotion / Lottie choreography math)
function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function seg(t: number, start: number, end: number): number {
  if (end <= start) return t >= end ? 1 : 0;
  return clamp01((t - start) / (end - start));
}

function easeOutCubic(x: number): number {
  const t = clamp01(x);
  return 1 - Math.pow(1 - t, 3);
}

function easeOutBack(x: number): number {
  const t = clamp01(x);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp01(t);
}

const MotionCursor: React.FC<{ x: number; y: number; clicking?: boolean; label?: string }> = ({
  x,
  y,
  clicking = false,
  label,
}) => (
  <div
    className={`tut-cursor ${clicking ? "is-clicking" : ""}`}
    style={{ left: `${x}%`, top: `${y}%` }}
    aria-hidden="true"
  >
    <svg width="20" height="22" viewBox="0 0 20 22" fill="none">
      <path
        d="M3 2L17 11.5L10.5 13.2L13.5 19.5L10.8 20.8L7.8 14.5L3 18.2V2Z"
        fill="#ffffff"
        stroke="#0e2419"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
    {clicking && <span className="tut-ripple" />}
    {label && <span className="tut-cursor-tag">{label}</span>}
  </div>
);

const SceneGlobeSearch: React.FC<{ t: number }> = ({ t }) => {
  const globeP = easeOutCubic(seg(t, 0, 1.5));
  const modalP = easeOutBack(seg(t, 3.4, 4.3));
  const rowHighlight = t >= 5.2 && t < 8.4 ? 1 : 0;
  const clickCmd = (t > 5.0 && t < 5.5) || (t > 7.6 && t < 8.1);
  const seegGlow = easeOutCubic(seg(t, 8.0, 9.6));

  const cursorX = t < 3.6 ? lerp(25, 50, seg(t, 0.5, 3.3)) : t < 7.8 ? lerp(50, 52, seg(t, 3.6, 5.2)) : lerp(52, 64, seg(t, 6.0, 7.8));
  const cursorY = t < 3.6 ? lerp(62, 18, seg(t, 0.5, 3.3)) : t < 7.8 ? lerp(18, 44, seg(t, 3.6, 5.2)) : lerp(44, 57, seg(t, 6.0, 7.8));

  return (
    <div className="tut-scene">
      {/* Globe visual */}
      <div
        className="tut-mock-globe"
        style={{
          transform: `scale(${0.86 + globeP * 0.14})`,
          opacity: globeP,
        }}
      >
        <div
          className="tut-mock-brazil"
          style={{
            background: seegGlow > 0.1
              ? `radial-gradient(circle at 46% 40%, rgba(234, 88, 12, ${0.75 * seegGlow}), rgba(22, 91, 58, 0.88) 72%)`
              : undefined,
          }}
        />
        <span className="tut-mock-orbit" />
      </div>

      {/* Top Search / Command Bar */}
      <div className="tut-mock-topbar" style={{ opacity: easeOutCubic(seg(t, 0.4, 1.2)) }}>
        <Search size={13} />
        <span>{t < 4.2 ? "Buscar no Ambiance…" : t < 8.2 ? "Emissões SEEG" : "Pará · Emissões GEE"}</span>
        <kbd>⌘K</kbd>
      </div>

      {/* Command Palette Dropdown */}
      {t >= 3.4 && (
        <div
          className="tut-mock-palette"
          style={{
            opacity: clamp01(modalP * (t > 8.6 ? 1 - seg(t, 8.6, 9.2) : 1)),
            transform: `translateX(-50%) scale(${0.92 + 0.08 * modalP}) translateY(${(1 - modalP) * 8}px)`,
          }}
        >
          <div className={`tut-mock-opt ${rowHighlight ? "is-hot" : ""}`}>
            <MapPin size={12} /> <strong>Pará (PA)</strong> <span>Estado · Norte</span>
          </div>
          <div className={`tut-mock-opt ${t >= 6.8 ? "is-hot" : ""}`}>
            <Sparkles size={12} /> <strong>Emissões GEE · Uso da Terra (SEEG)</strong> <span>Camada</span>
          </div>
          <div className="tut-mock-opt">
            <BarChart3 size={12} /> <strong>Dashboard analítico</strong> <span>Módulo</span>
          </div>
        </div>
      )}

      {seegGlow > 0.1 && (
        <div className="tut-mock-badge" style={{ opacity: seegGlow }}>
          SEEG Col. 14 · 5.568 municípios carregados
        </div>
      )}

      <MotionCursor x={cursorX} y={cursorY} clicking={clickCmd} />
    </div>
  );
};

const SceneSelectionReport: React.FC<{ t: number }> = ({ t }) => {
  const poly1 = easeOutCubic(seg(t, 2.2, 3.0));
  const poly2 = easeOutCubic(seg(t, 5.2, 6.0));
  const poly3 = easeOutCubic(seg(t, 6.4, 7.2));
  const reportP = easeOutBack(seg(t, 9.0, 10.0));
  const shiftHeld = t >= 4.6 && t <= 8.2;

  const cursorX = t < 4.5 ? lerp(50, 34, seg(t, 0.8, 2.4)) : t < 8.8 ? lerp(34, 46, seg(t, 4.5, 6.6)) : lerp(46, 56, seg(t, 7.5, 8.8));
  const cursorY = t < 4.5 ? lerp(74, 46, seg(t, 0.8, 2.4)) : t < 8.8 ? lerp(46, 58, seg(t, 4.5, 6.6)) : lerp(58, 26, seg(t, 7.5, 8.8));
  const clicking =
    (t > 2.3 && t < 2.7) || (t > 5.2 && t < 5.6) || (t > 6.5 && t < 6.9) || (t > 8.7 && t < 9.1);

  return (
    <div className="tut-scene">
      {/* Municipal borders SVG */}
      <svg className="tut-mock-svgmap" viewBox="0 0 320 200">
        <polygon
          points="55,58 122,48 135,98 84,116 48,90"
          className="tut-poly"
          style={{
            fill: poly1 > 0.2 ? `rgba(34, 197, 94, ${0.42 * poly1})` : "rgba(255,255,255,0.06)",
            stroke: poly1 > 0.2 ? "#4ade80" : "rgba(255,255,255,0.22)",
          }}
        />
        <polygon
          points="126,50 198,62 192,115 138,100"
          className="tut-poly"
          style={{
            fill: poly2 > 0.2 ? `rgba(34, 197, 94, ${0.42 * poly2})` : "rgba(255,255,255,0.06)",
            stroke: poly2 > 0.2 ? "#4ade80" : "rgba(255,255,255,0.22)",
          }}
        />
        <polygon
          points="86,120 140,104 172,152 104,164"
          className="tut-poly"
          style={{
            fill: poly3 > 0.2 ? `rgba(34, 197, 94, ${0.42 * poly3})` : "rgba(255,255,255,0.06)",
            stroke: poly3 > 0.2 ? "#4ade80" : "rgba(255,255,255,0.22)",
          }}
        />
      </svg>

      {/* Toolbar */}
      <div className="tut-mock-selbar" style={{ opacity: easeOutCubic(seg(t, 0.5, 1.3)) }}>
        <MousePointerClick size={12} />
        <span>{(poly1 + poly2 + poly3) > 0.5 ? `${Math.round(poly1 + poly2 + poly3)} selecionado(s)` : "Seleção territorial"}</span>
        <span className={`tut-mock-pill ${t >= 8.7 ? "is-hot" : ""}`}>
          <FileText size={11} /> Relatório PDF
        </span>
      </div>

      {shiftHeld && <div className="tut-shift-key">⇧ Shift</div>}

      {/* Morphed Markdown + PDF Modal */}
      {t >= 9.0 && (
        <div
          className="tut-mock-report"
          style={{
            opacity: reportP,
            transform: `translate(-50%, -50%) scale(${0.88 + 0.12 * reportP})`,
          }}
        >
          <div className="tut-mock-report-head">
            <FileText size={13} /> <strong>Relatório Consolidado · 3 Municípios</strong>
            <span className="tut-pdf-chip">PDF</span>
          </div>
          <div className="tut-mock-report-cols">
            <div className="tut-md-lines">
              <span># Resumo Executivo</span>
              <span>| Município | Desmat. (ha) |</span>
              <span>| Altamira | 11.312 ha |</span>
              <span>| Sorriso | 1.200 ha |</span>
            </div>
            <div className="tut-mini-bars">
              <div style={{ height: `${lerp(10, 74, seg(t, 9.6, 11.4))}%` }} />
              <div style={{ height: `${lerp(10, 48, seg(t, 9.9, 11.7))}%` }} />
              <div style={{ height: `${lerp(10, 62, seg(t, 10.2, 12.0))}%` }} />
            </div>
          </div>
        </div>
      )}

      <MotionCursor x={cursorX} y={cursorY} clicking={clicking} />
    </div>
  );
};

const SceneChatPlugins: React.FC<{ t: number }> = ({ t }) => {
  const popP = easeOutBack(seg(t, 1.0, 1.7));
  const chipOn = t >= 3.4;
  const thinkOn = t >= 5.2;
  const cotP = easeOutCubic(seg(t, 6.8, 7.9));
  const sourcesP = easeOutCubic(seg(t, 10.2, 11.2));

  return (
    <div className="tut-scene">
      <div className="tut-mock-chatbox">
        {t >= 6.4 && (
          <div className="tut-mock-cot" style={{ opacity: cotP, transform: `translateY(${(1 - cotP) * 8}px)` }}>
            <div className="tut-mock-cot-head">
              <Brain size={12} /> Cadeia de raciocínio (SQL + Leis)
            </div>
            <code>SELECT municipio, area_ha FROM mapbiomas WHERE ano BETWEEN 2018 AND 2025;</code>
          </div>
        )}

        {t >= 10.0 && (
          <div className="tut-mock-sources" style={{ opacity: sourcesP }}>
            <span>MapBiomas</span>
            <span>IBGE SIDRA</span>
            <span>SEEG</span>
            <span>Planalto</span>
          </div>
        )}

        {t >= 1.0 && t < 3.6 && (
          <div className="tut-mock-popover" style={{ opacity: popP, transform: `scale(${0.92 + 0.08 * popP})` }}>
            <div className="is-hot">@relatorio · Markdown / PDF</div>
            <div>@evolucao · Player temporal</div>
            <div>@sql · Consulta analítica</div>
          </div>
        )}

        <div className="tut-mock-prompt">
          <div className="tut-mock-prompt-text">
            {chipOn && <span className="tut-mock-chip">@relatorio</span>}
            <span>{t < 1.0 ? "@" : t < 3.4 ? "@rel" : "Pará de 2018 a 2025"}</span>
          </div>
          <div className="tut-mock-prompt-bar">
            <div className="tut-mock-bar-left">
              <span className={`tut-mini-toggle ${thinkOn ? "is-on" : ""}`}>
                <Brain size={11} /> Thinking
              </span>
              <span className={`tut-mini-toggle ${t >= 9.6 ? "is-on" : ""}`}>
                <Volume2 size={11} /> Voz
              </span>
            </div>
            <div className="tut-mock-bar-right">
              <span className={`tut-mini-mic ${t >= 9.6 && t < 11.5 ? "is-rec" : ""}`}>
                <Mic size={11} />
              </span>
              <span className="tut-mini-send">↑</span>
            </div>
          </div>
        </div>
      </div>

      <MotionCursor
        x={t < 3.5 ? 36 : t < 6.0 ? 28 : 72}
        y={t < 3.5 ? 56 : t < 6.0 ? 80 : 80}
        clicking={(t > 3.1 && t < 3.5) || (t > 5.0 && t < 5.4) || (t > 9.5 && t < 9.9)}
      />
    </div>
  );
};

const SceneEvolutionMapbiomas: React.FC<{ t: number }> = ({ t }) => {
  const dockP = easeOutBack(seg(t, 0.4, 1.4));
  const timelineP = seg(t, 3.8, 9.6);
  const curYear = Math.round(2018 + timelineP * 7);
  const forestPct = Math.round(lerp(72, 64, timelineP));
  const pasturePct = Math.round(lerp(18, 23, timelineP));
  const soyPct = Math.round(lerp(5, 11, timelineP));

  return (
    <div className="tut-scene">
      {/* Radial + Dock */}
      {t < 3.8 && (
        <div className="tut-mock-radial" style={{ opacity: dockP * (1 - seg(t, 3.2, 3.8)) }}>
          <span className="tut-radial-dot is-a"><MessageSquare size={12} /></span>
          <span className="tut-radial-dot is-b"><BarChart3 size={12} /></span>
          <span className="tut-radial-dot is-c is-hot"><Clock3 size={13} /></span>
          <span className="tut-radial-dot is-d"><FileText size={12} /></span>
          <span className="tut-radial-plus">+</span>
        </div>
      )}

      {/* Evolution Player + MapBiomas 30 m bars */}
      {t >= 3.2 && (
        <div className="tut-mock-evo" style={{ opacity: easeOutCubic(seg(t, 3.2, 4.0)) }}>
          <div className="tut-mock-evo-head">
            <Clock3 size={13} /> <strong>Evolução · MapBiomas 30 m</strong>
            <span className="tut-year-pill">{curYear}</span>
          </div>
          <div className="tut-mock-scrubber">
            <div className="tut-mock-scrubber-fill" style={{ width: `${timelineP * 100}%` }} />
          </div>
          <div className="tut-mb-bars">
            <div>
              <label>Floresta · {forestPct}%</label>
              <span style={{ width: `${forestPct}%`, background: "#1f8d49" }} />
            </div>
            <div>
              <label>Pastagem · {pasturePct}%</label>
              <span style={{ width: `${pasturePct}%`, background: "#edde8e" }} />
            </div>
            <div>
              <label>Soja · {soyPct}%</label>
              <span style={{ width: `${soyPct * 3}%`, background: "#e04ca6" }} />
            </div>
          </div>
        </div>
      )}

      <MotionCursor
        x={t < 3.5 ? 50 : lerp(28, 76, timelineP)}
        y={t < 3.5 ? 42 : 42}
        clicking={t > 2.6 && t < 3.1}
      />
    </div>
  );
};

const SceneWindowsGrid: React.FC<{ t: number }> = ({ t }) => {
  const toGrid = easeOutCubic(seg(t, 3.8, 4.9));
  const toMax = easeOutCubic(seg(t, 6.2, 7.2));
  const invOpen = easeOutCubic(seg(t, 8.2, 9.2));

  const cardWidth = toMax > 0.1 ? lerp(42, 76, toMax) : lerp(38, 36, toGrid);
  const cardHeight = toMax > 0.1 ? lerp(52, 82, toMax) : lerp(48, 72, toGrid);
  const cardLeft = toMax > 0.1 ? lerp(60, 18, toMax) : lerp(18, 58, toGrid);
  const cardTop = toMax > 0.1 ? lerp(14, 9, toMax) : lerp(22, 14, toGrid);

  return (
    <div className="tut-scene">
      {/* Left Rail */}
      <div className="tut-mock-rail">
        <span className="tut-rail-orb" />
        <span className={`tut-rail-item ${invOpen > 0.2 ? "is-hot" : ""}`}>
          <FolderKanban size={12} />
        </span>
      </div>

      {/* Animated Card */}
      <div
        className="tut-mock-win"
        style={{
          left: `${cardLeft}%`,
          top: `${cardTop}%`,
          width: `${cardWidth}%`,
          height: `${cardHeight}%`,
        }}
      >
        <div className="tut-mock-win-head">
          <span>Dashboard · Altamira</span>
          <div className="tut-win-icons">
            <LayoutGrid size={11} className={toGrid > 0.5 && toMax < 0.2 ? "is-hot" : ""} />
            <Maximize2 size={11} className={toMax > 0.5 ? "is-hot" : ""} />
          </div>
        </div>
        <div className="tut-mock-win-body">
          <div className="tut-mini-line" />
          <div className="tut-mini-line is-short" />
        </div>
      </div>

      {/* Investigations Drawer */}
      {invOpen > 0.05 && (
        <div className="tut-mock-inv" style={{ opacity: invOpen, transform: `translateX(${(1 - invOpen) * -14}px)` }}>
          <strong>Investigações</strong>
          <div className="tut-inv-item is-active">
            <span className="tut-dot" /> Soja em Sorriso · Salvo
          </div>
          <div className="tut-inv-item">
            <span className="tut-dot" /> Desmatamento PA · Hoje
          </div>
        </div>
      )}

      <MotionCursor
        x={t < 3.8 ? lerp(32, 48, seg(t, 0.6, 3.2)) : t < 6.5 ? 84 : 10}
        y={t < 3.8 ? 26 : t < 6.5 ? 20 : 38}
        clicking={(t > 3.6 && t < 4.0) || (t > 6.0 && t < 6.4) || (t > 8.0 && t < 8.4)}
      />
    </div>
  );
};

export const TutorialsModal: React.FC = () => {
  const {
    tutorialsOpen,
    closeTutorials,
    openChat,
    openEvolution,
    toggleSelectionTool,
    setActiveDrawer,
  } = useWorkspace();

  const [activeId, setActiveId] = useState<LessonId>("globe-search");
  const [playing, setPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [speed, setSpeed] = useState<0.75 | 1 | 1.5>(1);
  const [voiceOn, setVoiceOn] = useState(false);

  const speechRef = useRef(createSpeechController());
  const lastNarratedKeyRef = useRef<string>("");

  const lesson = useMemo(
    () => LESSONS.find((l) => l.id === activeId) ?? LESSONS[0],
    [activeId],
  );

  const activeChapter = useMemo(() => {
    let cur = lesson.chapters[0];
    for (const ch of lesson.chapters) {
      if (currentTime >= ch.at) cur = ch;
    }
    return cur;
  }, [currentTime, lesson]);

  useEffect(() => {
    if (!tutorialsOpen) {
      speechRef.current.stop();
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeTutorials();
      if (e.key === " ") {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag !== "BUTTON" && tag !== "INPUT") {
          e.preventDefault();
          setPlaying((p) => !p);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      speechRef.current.stop();
    };
  }, [closeTutorials, tutorialsOpen]);

  // 60fps smooth timeline loop
  useEffect(() => {
    if (!tutorialsOpen || !playing) return;
    let rafId = 0;
    let prevTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - prevTs) / 1000) * speed;
      prevTs = now;
      setCurrentTime((prev) => {
        const next = prev + dt;
        if (next >= lesson.duration) {
          return 0;
        }
        return next;
      });
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [lesson.duration, playing, speed, tutorialsOpen]);

  // Voice narration when toggled ON
  useEffect(() => {
    if (!tutorialsOpen || !voiceOn || !playing) {
      speechRef.current.stop();
      return;
    }
    const key = `${lesson.id}:${activeChapter.at}`;
    if (lastNarratedKeyRef.current === key) return;
    lastNarratedKeyRef.current = key;
    void speechRef.current.speak(`${activeChapter.title}. ${activeChapter.caption}`, {
      preferBackend: false,
    });
  }, [activeChapter, lesson.id, playing, tutorialsOpen, voiceOn]);

  if (!tutorialsOpen) return null;

  const selectLesson = (id: LessonId) => {
    lastNarratedKeyRef.current = "";
    speechRef.current.stop();
    setActiveId(id);
    setCurrentTime(0);
    setPlaying(true);
  };

  const runLessonAction = () => {
    speechRef.current.stop();
    closeTutorials();
    if (lesson.id === "globe-search") {
      window.dispatchEvent(new CustomEvent("ambiance:focus-search"));
    } else if (lesson.id === "selection-report") {
      toggleSelectionTool(true);
    } else if (lesson.id === "chat-plugins") {
      openChat();
    } else if (lesson.id === "evolution-mapbiomas") {
      openEvolution();
    } else if (lesson.id === "windows-grid") {
      setActiveDrawer("investigations");
    }
  };

  const fmtSec = (sec: number) => `0:${String(Math.floor(sec)).padStart(2, "0")}`;

  return (
    <div
      className="tutorials-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Tutoriais em vídeo e motion design do Ambiance"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) closeTutorials();
      }}
    >
      <div className="tutorials-modal">
        <header className="tutorials-header">
          <div className="tutorials-header-title">
            <span className="tutorials-badge">Guias animados 60fps</span>
            <h2>Aprenda o Ambiance em segundos</h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={closeTutorials}
            aria-label="Fechar tutoriais"
            title="Fechar"
          >
            <X size={18} />
          </button>
        </header>

        <div className="tutorials-body">
          <aside className="tutorials-sidebar" aria-label="Lista de tutoriais">
            {LESSONS.map((item, idx) => {
              const isActive = item.id === lesson.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`tutorials-lesson-btn ${isActive ? "is-active" : ""}`}
                  onClick={() => selectLesson(item.id)}
                >
                  <div className="tutorials-lesson-top">
                    <span className="tutorials-lesson-idx">{String(idx + 1).padStart(2, "0")}</span>
                    <span className="tutorials-lesson-cat">{item.category}</span>
                    <span className="tutorials-lesson-dur">{fmtSec(item.duration)}</span>
                  </div>
                  <strong>{item.title}</strong>
                  <small>{item.subtitle}</small>
                </button>
              );
            })}
          </aside>

          <section className="tutorials-stage">
            <div className="tutorials-canvas">
              {lesson.id === "globe-search" && <SceneGlobeSearch t={currentTime} />}
              {lesson.id === "selection-report" && <SceneSelectionReport t={currentTime} />}
              {lesson.id === "chat-plugins" && <SceneChatPlugins t={currentTime} />}
              {lesson.id === "evolution-mapbiomas" && <SceneEvolutionMapbiomas t={currentTime} />}
              {lesson.id === "windows-grid" && <SceneWindowsGrid t={currentTime} />}

              <div className="tut-caption-bar" key={`${lesson.id}-${activeChapter.at}`}>
                <span className="tut-chapter-pill">{activeChapter.title}</span>
                <p>{activeChapter.caption}</p>
              </div>
            </div>

            <div className="tutorials-chapters">
              {lesson.chapters.map((ch) => {
                const active = activeChapter.at === ch.at;
                return (
                  <button
                    key={ch.at}
                    type="button"
                    className={`tut-ch-btn ${active ? "is-active" : ""}`}
                    onClick={() => setCurrentTime(ch.at)}
                  >
                    <span>{fmtSec(ch.at)}</span> {ch.title}
                  </button>
                );
              })}
            </div>

            <div className="tutorials-controls">
              <div className="tutorials-controls-left">
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  onClick={() => setPlaying((p) => !p)}
                  aria-label={playing ? "Pausar" : "Reproduzir"}
                >
                  {playing ? <Pause size={14} /> : <Play size={14} />}
                  <span>{playing ? "Pausar" : "Play"}</span>
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => {
                    lastNarratedKeyRef.current = "";
                    setCurrentTime(0);
                    setPlaying(true);
                  }}
                  title="Reiniciar vídeo"
                  aria-label="Reiniciar vídeo"
                >
                  <RotateCcw size={14} />
                </button>
                <span className="tutorials-timecode">
                  {fmtSec(currentTime)} / {fmtSec(lesson.duration)}
                </span>
              </div>

              <input
                type="range"
                className="tutorials-scrubber"
                min={0}
                max={lesson.duration}
                step={0.05}
                value={currentTime}
                aria-label="Linha do tempo do tutorial"
                onChange={(e) => setCurrentTime(Number(e.target.value))}
              />

              <div className="tutorials-controls-right">
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => setSpeed((s) => (s === 1 ? 1.5 : s === 1.5 ? 0.75 : 1))}
                  title="Velocidade de reprodução"
                >
                  {speed}x
                </button>

                {isBrowserTtsSupported() && (
                  <button
                    type="button"
                    className={`btn-ghost btn-sm ${voiceOn ? "is-toggled" : ""}`}
                    onClick={() => {
                      lastNarratedKeyRef.current = "";
                      setVoiceOn((v) => !v);
                    }}
                    aria-pressed={voiceOn}
                    title="Narração em voz"
                  >
                    {voiceOn ? <Volume2 size={14} /> : <VolumeX size={14} />}
                    <span>Narrar</span>
                  </button>
                )}

                <button type="button" className="btn-primary btn-sm" onClick={runLessonAction}>
                  <span>{lesson.ctaLabel}</span>
                  <ArrowRight size={14} />
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
