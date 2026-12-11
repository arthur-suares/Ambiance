import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  Clock3,
  FileText,
  Layers,
  MousePointerClick,
  Plus,
  StickyNote,
} from "lucide-react";
import { HelpButton } from "./HelpButton";
import { useWorkspace } from "../state/useWorkspaceStore";
import { BobMiniIcon } from "./ui/ai-agent-mascot";

const START_DEG = 168;
const END_DEG = 12;
const MAX_MAG_DIST = 132;
const PEAK_SCALE_BOOST = 0.22;
const PEAK_PUSH_PX = 10;
const SPRING_LERP = 0.22;

export const ToolDock: React.FC = () => {
  const {
    openChat,
    openNote,
    openDashboard,
    openEvolution,
    openSelectionStudio,
    toggleSelectionTool,
    selectionTool,
    setActiveDrawer,
    activeDrawer,
  } = useWorkspace();

  const [open, setOpen] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [isCompact, setIsCompact] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 480px)").matches : false,
  );

  const dockRef = useRef<HTMLDivElement | null>(null);
  const slotRefs = useRef<(HTMLDivElement | null)[]>([]);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const focusedIdRef = useRef<string | null>(null);
  focusedIdRef.current = focusedId;

  const actions = useMemo(
    () => [
      {
        id: "new-chat",
        label: "Novo chat com Bob",
        Icon: BobMiniIcon,
        active: false,
        onClick: () => {
          openChat();
          setOpen(false);
        },
      },
      {
        id: "new-note",
        label: "Nova nota",
        Icon: StickyNote,
        active: false,
        onClick: () => {
          openNote();
          setOpen(false);
        },
      },
      {
        id: "open-dashboard",
        label: "Dashboard",
        Icon: BarChart3,
        active: false,
        onClick: () => {
          openDashboard();
          setOpen(false);
        },
      },
      {
        id: "open-evolution",
        label: "Evolução",
        Icon: Clock3,
        active: false,
        onClick: () => {
          openEvolution();
          setOpen(false);
        },
      },
      {
        id: "open-report",
        label: "Relatório MD / PDF",
        Icon: FileText,
        active: false,
        onClick: () => {
          openSelectionStudio("report");
          setOpen(false);
        },
      },
      {
        id: "select-territory",
        label: selectionTool.active ? "Sair da seleção" : "Selecionar território",
        Icon: MousePointerClick,
        active: selectionTool.active,
        onClick: () => {
          toggleSelectionTool();
          setOpen(false);
        },
      },
      {
        id: "open-layers",
        label: "Camadas",
        Icon: Layers,
        active: activeDrawer === "map",
        onClick: () => {
          if (activeDrawer !== "map") {
            setActiveDrawer("map");
          }
          setOpen(false);
        },
      },
    ],
    [
      activeDrawer,
      openChat,
      openDashboard,
      openEvolution,
      openNote,
      openSelectionStudio,
      selectionTool.active,
      setActiveDrawer,
      toggleSelectionTool,
    ],
  );

  const animStateRef = useRef<{ scale: number; push: number }[]>(
    actions.map(() => ({ scale: 1, push: 0 })),
  );
  if (animStateRef.current.length !== actions.length) {
    animStateRef.current = actions.map((_, idx) => animStateRef.current[idx] ?? { scale: 1, push: 0 });
  }

  const radius = isCompact ? 104 : 136;

  const geometry = useMemo(
    () =>
      actions.map((action, index) => {
        const deg =
          actions.length === 1
            ? 90
            : START_DEG - (index * (START_DEG - END_DEG)) / (actions.length - 1);
        const rad = (deg * Math.PI) / 180;
        const ux = Math.cos(rad);
        const uy = -Math.sin(rad);
        const tipSide =
          deg > 125
            ? "left"
            : deg < 55
              ? "right"
              : deg > 100
                ? "top-left"
                : deg < 80
                  ? "top-right"
                  : "top";
        return {
          id: action.id,
          ux,
          uy,
          restX: ux * radius,
          restY: uy * radius,
          tipSide,
        };
      }),
    [actions, radius],
  );

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 480px)");
    const onChange = () => setIsCompact(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!dockRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    const resetSlots = () => {
      for (let i = 0; i < animStateRef.current.length; i += 1) {
        animStateRef.current[i] = { scale: 1, push: 0 };
        const el = slotRefs.current[i];
        if (el) {
          el.style.setProperty("--dock-scale", "1");
          el.style.setProperty("--push-x", "0px");
          el.style.setProperty("--push-y", "0px");
        }
      }
    };

    if (!open) {
      pointerRef.current = null;
      setHoveredId(null);
      setFocusedId(null);
      resetSlots();
      return;
    }

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion) {
      resetSlots();
      return;
    }

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      pointerRef.current = { x: e.clientX, y: e.clientY };
    };
    const clearPointer = () => {
      pointerRef.current = null;
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", clearPointer);
    window.addEventListener("blur", clearPointer);

    let rafId = 0;
    const step = () => {
      const dockEl = dockRef.current;
      const pointer = pointerRef.current;
      const focused = focusedIdRef.current;

      if (dockEl) {
        const rect = dockEl.getBoundingClientRect();
        const originX = rect.left + rect.width / 2;
        const originY = rect.top + rect.height / 2;

        for (let i = 0; i < geometry.length; i += 1) {
          const item = geometry[i];
          let eased = 0;

          if (pointer) {
            const dx = pointer.x - (originX + item.restX);
            const dy = pointer.y - (originY + item.restY);
            const dist = Math.hypot(dx, dy);
            const t = Math.max(0, 1 - dist / MAX_MAG_DIST);
            eased = t * t * (3 - 2 * t);
          }

          if (focused === item.id) {
            eased = Math.max(eased, 0.85);
          }

          const targetScale = 1 + PEAK_SCALE_BOOST * eased;
          const targetPush = PEAK_PUSH_PX * eased;

          const st = animStateRef.current[i] ?? { scale: 1, push: 0 };
          st.scale += (targetScale - st.scale) * SPRING_LERP;
          st.push += (targetPush - st.push) * SPRING_LERP;
          animStateRef.current[i] = st;

          const el = slotRefs.current[i];
          if (el) {
            el.style.setProperty("--dock-scale", st.scale.toFixed(4));
            el.style.setProperty("--push-x", `${(item.ux * st.push).toFixed(2)}px`);
            el.style.setProperty("--push-y", `${(item.uy * st.push).toFixed(2)}px`);
          }
        }
      }

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", clearPointer);
      window.removeEventListener("blur", clearPointer);
    };
  }, [geometry, open]);

  return (
    <div ref={dockRef} className="tool-dock">
      <div
        className={`tool-radial-menu ${open ? "is-open" : ""}`}
        role="menu"
        aria-label="Ferramentas da mesa de trabalho"
        aria-hidden={!open}
      >
        <div
          className="tool-radial-ring"
          aria-hidden="true"
          style={{ width: radius * 2, height: radius * 2 }}
        />

        {actions.map(({ id, label, Icon, onClick, active }, index) => {
          const pos = geometry[index];
          const isHot = hoveredId === id || focusedId === id;
          return (
            <div
              key={id}
              ref={(el) => {
                slotRefs.current[index] = el;
              }}
              data-tip-side={pos.tipSide}
              className={`tool-radial-slot ${isHot ? "is-hovered" : ""}`}
              style={
                {
                  "--rest-x": `${pos.restX.toFixed(2)}px`,
                  "--rest-y": `${pos.restY.toFixed(2)}px`,
                  "--orb-index": index,
                } as React.CSSProperties
              }
            >
              <div className="tool-radial-spring">
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={open ? 0 : -1}
                  aria-label={label}
                  className={`tool-radial-orb ${active ? "is-active" : ""}`}
                  onClick={onClick}
                  onPointerEnter={(e) => {
                    if (e.pointerType !== "touch") setHoveredId(id);
                  }}
                  onPointerLeave={() => {
                    setHoveredId((prev) => (prev === id ? null : prev));
                  }}
                  onFocus={() => setFocusedId(id)}
                  onBlur={() => setFocusedId((prev) => (prev === id ? null : prev))}
                >
                  <Icon size={id === "new-chat" ? 26 : 19} strokeWidth={2.1} aria-hidden="true" />
                </button>
                <span className="tool-radial-tooltip" aria-hidden="true">
                  {label}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <HelpButton
        placement="above"
        type="button"
        className={`tool-fab ${open ? "is-open" : ""}`}
        onClick={() => setOpen((prev) => !prev)}
        aria-label="Adicionar ferramenta"
        aria-expanded={open}
        aria-haspopup="menu"
        help="Abra a evolução no tempo, um chat, uma nota ou as camadas do mapa."
      >
        <Plus size={24} strokeWidth={2.4} aria-hidden="true" />
        <span className="tool-fab-label">Ferramentas</span>
      </HelpButton>
    </div>
  );
};
