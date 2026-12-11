"use client";

import { clsx } from "clsx";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  type ComponentProps,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type OrbState, ThinkingOrb } from "thinking-orbs";

// ---------------------------------------------------------------- states

/** What the agent is doing. Screens speak in these; only the table below knows the animations. */
export const AI_ORB_STATES = [
  "idle",
  "listening",
  "thinking",
  "reasoning",
  "tool-call",
  "tool-result",
  "streaming",
  "waiting-approval",
  "error",
  "done",
] as const;

export type AiOrbState = (typeof AI_ORB_STATES)[number];

/** Tint of the orb, always a theme token. */
export type AiOrbTone = "muted" | "primary" | "attention" | "critical";

type OrbVisual = {
  orb: OrbState;
  tone: AiOrbTone;
  /** Multiplier on the library's tuned speed. */
  speed: number;
  /** A frozen frame instead of an animation. */
  paused: boolean;
  /** A resting state: it moves for `settleMs` after it starts, then holds still. */
  settles: boolean;
};

const CALM = 0.6;

const VISUALS: Record<AiOrbState, OrbVisual> = {
  done: {
    orb: "breathing",
    paused: false,
    settles: true,
    speed: CALM,
    tone: "primary",
  },
  error: {
    orb: "breathing",
    paused: true,
    settles: false,
    speed: 1,
    tone: "critical",
  },
  idle: {
    orb: "breathing",
    paused: false,
    settles: true,
    speed: CALM,
    tone: "muted",
  },
  listening: {
    orb: "listening",
    paused: false,
    settles: false,
    speed: 1,
    tone: "primary",
  },
  reasoning: {
    orb: "solving",
    paused: false,
    settles: false,
    speed: 1,
    tone: "primary",
  },
  streaming: {
    orb: "composing",
    paused: false,
    settles: false,
    speed: 1,
    tone: "primary",
  },
  thinking: {
    orb: "working",
    paused: false,
    settles: false,
    speed: 1,
    tone: "primary",
  },
  "tool-call": {
    orb: "searching",
    paused: false,
    settles: false,
    speed: 1,
    tone: "primary",
  },
  "tool-result": {
    orb: "connecting",
    paused: false,
    settles: false,
    speed: 1,
    tone: "primary",
  },
  "waiting-approval": {
    orb: "shaping",
    paused: false,
    settles: true,
    speed: 0.8,
    tone: "attention",
  },
};

/** Theme variables per tone, first one defined wins. */
const TONE_TOKENS: Record<AiOrbTone, readonly string[]> = {
  attention: ["--color-warning", "--measure-border"],
  critical: ["--color-destructive", "--destructive"],
  muted: ["--color-muted-foreground", "--muted-foreground", "--ink-muted"],
  primary: ["--color-primary", "--primary", "--forest"],
};

export const AI_ORB_LABELS: Record<AiOrbState, string> = {
  done: "Resposta concluída",
  error: "Ocorreu um erro na conversa",
  idle: "Bob está pronto para ouvir",
  listening: "Ouvindo você…",
  reasoning: "Bob está raciocinando em profundidade…",
  streaming: "Bob está falando…",
  thinking: "Bob está pensando…",
  "tool-call": "Consultando bases agroambientais…",
  "tool-result": "Analisando resultados…",
  "waiting-approval": "Aguardando sua resposta",
};

/** What the last part of the assistant's message is. */
export type AgentActivity =
  | "reasoning"
  | "tool-call"
  | "tool-result"
  | "text"
  | "question";

const LIVE_STATE: Record<AgentActivity, AiOrbState> = {
  question: "waiting-approval",
  reasoning: "reasoning",
  text: "streaming",
  "tool-call": "tool-call",
  "tool-result": "tool-result",
};

/**
 * Orb state from a chat status and what the agent did last.
 * `hasDraft` makes an idle orb listen while the person types.
 */
export function orbStateFor({
  status,
  activity,
  hasDraft = false,
  hasAnswered = false,
}: {
  status: "ready" | "submitted" | "streaming" | "error";
  activity?: AgentActivity;
  hasDraft?: boolean;
  hasAnswered?: boolean;
}): AiOrbState {
  if (status === "error") {
    return "error";
  }
  if (status === "submitted") {
    return "thinking";
  }
  if (status === "streaming") {
    return activity ? LIVE_STATE[activity] : "thinking";
  }
  if (activity === "question") {
    return "waiting-approval";
  }
  if (hasDraft) {
    return "listening";
  }
  return hasAnswered ? "done" : "idle";
}

// ---------------------------------------------------------------- theme colour

function subscribeTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributeFilter: ["class", "style", "data-theme"],
    attributes: true,
  });
  const scheme = window.matchMedia("(prefers-color-scheme: dark)");
  scheme.addEventListener("change", onChange);
  return () => {
    observer.disconnect();
    scheme.removeEventListener("change", onChange);
  };
}

let painter: CanvasRenderingContext2D | null | undefined;

function resolveTokens(
  tokens: readonly string[],
  host: HTMLElement
): string | undefined {
  const probe = document.createElement("span");
  probe.style.display = "none";
  probe.style.color = tokens.reduceRight(
    (fallback, token) => `var(${token}, ${fallback})`,
    "transparent"
  );
  host.append(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  if (painter === undefined) {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    painter = canvas.getContext("2d", { willReadFrequently: true });
  }
  if (!(painter && computed)) {
    return;
  }
  painter.clearRect(0, 0, 1, 1);
  painter.fillStyle = "transparent";
  painter.fillStyle = computed;
  painter.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = painter.getImageData(0, 0, 1, 1).data;
  if (!a) {
    return;
  }
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function useOrbColor(
  host: RefObject<HTMLElement | null>,
  tone: AiOrbTone,
  override?: string
): string | undefined {
  const [color, setColor] = useState<string | undefined>(undefined);
  const read = useCallback(() => {
    if (host.current) {
      setColor(
        resolveTokens(override ? [override] : TONE_TOKENS[tone], host.current)
      );
    }
  }, [host, override, tone]);
  useEffect(() => {
    read();
    return subscribeTheme(read);
  }, [read]);
  return color;
}

const noop = () => () => undefined;

// ---------------------------------------------------------------- component

const SIZE = {
  xl: { box: "ai-orb--xl", dot: 1, px: 64 as const, scale: 2 },
  lg: { box: "ai-orb--lg", dot: 1, px: 64 as const, scale: 1 },
  md: { box: "ai-orb--md", dot: 1.15, px: 32 as const, scale: 1 },
  sm: { box: "ai-orb--sm", dot: 1.3, px: 20 as const, scale: 1 },
} as const;

export type AiOrbProps = Omit<
  ComponentProps<"span">,
  "aria-hidden" | "aria-label" | "children" | "role"
> & {
  state: AiOrbState;
  size?: keyof typeof SIZE;
  label?: string;
  decorative?: boolean;
  colorToken?: string;
  settleMs?: number;
};

function useSettled(state: AiOrbState, settles: boolean, settleMs: number) {
  const [settledState, setSettledState] = useState<AiOrbState | null>(null);
  useEffect(() => {
    setSettledState(null);
    if (!settles) {
      return;
    }
    const timer = setTimeout(() => setSettledState(state), settleMs);
    return () => clearTimeout(timer);
  }, [settleMs, settles, state]);
  return settles && settledState === state;
}

/**
 * Animated agent-state indicator over `thinking-orbs` adapted to Ambiance CSS variables.
 */
export function AiOrb({
  state,
  size = "lg",
  label,
  decorative = false,
  colorToken,
  settleMs = 5000,
  className,
  ...rest
}: AiOrbProps) {
  const visual = VISUALS[state];
  const reduced = useReducedMotion() ?? false;
  const settled = useSettled(state, visual.settles, settleMs);
  const host = useRef<HTMLSpanElement>(null);
  const color = useOrbColor(host, visual.tone, colorToken);
  const mounted = useSyncExternalStore(
    noop,
    () => true,
    () => false
  );
  const preset = SIZE[size];
  const a11y = decorative
    ? { "aria-hidden": true as const }
    : { "aria-label": label ?? AI_ORB_LABELS[state], role: "img" as const };

  return (
    <span
      {...rest}
      {...a11y}
      className={clsx("ai-orb", preset.box, className)}
      data-orb={visual.orb}
      data-slot="ai-orb"
      data-state={state}
      ref={host}
    >
      {mounted ? (
        <AnimatePresence initial={false}>
          <motion.span
            animate={{ opacity: 1, scale: preset.scale }}
            className="ai-orb-layer"
            exit={{ opacity: 0 }}
            initial={{ opacity: 0, scale: preset.scale }}
            key={`${visual.orb}-${visual.tone}`}
            transition={reduced ? { duration: 0 } : { duration: 0.2 }}
          >
            <ThinkingOrb
              aria-hidden
              color={color}
              dotSize={preset.dot}
              paused={visual.paused || reduced || settled}
              size={preset.px}
              speed={visual.speed}
              state={visual.orb}
              theme="light"
            />
          </motion.span>
        </AnimatePresence>
      ) : null}
    </span>
  );
}

export default AiOrb;
