import { useCallback, useEffect, useRef, useState } from "react";
import type React from "react";

interface DragOffset {
  x: number;
  y: number;
}

const INTERACTIVE_SELECTOR = "button, input, select, textarea, a, label";

export function useDraggable<T extends HTMLElement = HTMLElement>(resetKey?: string) {
  const containerRef = useRef<T | null>(null);
  const [offset, setOffset] = useState<DragOffset>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const offsetRef = useRef<DragOffset>(offset);
  offsetRef.current = offset;

  const resetPosition = useCallback(() => {
    setOffset({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    setOffset({ x: 0, y: 0 });
  }, [resetKey]);

  useEffect(() => {
    const onResize = () => setOffset({ x: 0, y: 0 });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const beginDrag = useCallback((e: React.PointerEvent, onTap?: () => void) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const el = containerRef.current;
    if (!el) return;

    e.preventDefault();
    e.stopPropagation();

    const rect = el.getBoundingClientRect();
    const margin = 12;
    const minDx = margin - rect.left;
    const maxDx = Math.max(minDx, window.innerWidth - margin - rect.right);
    const minDy = margin - rect.top;
    const maxDy = Math.max(minDy, window.innerHeight - margin - rect.bottom);

    const startX = e.clientX;
    const startY = e.clientY;
    const base = offsetRef.current;
    let maxTravel = 0;

    const onMove = (ev: PointerEvent) => {
      const rawDx = ev.clientX - startX;
      const rawDy = ev.clientY - startY;
      maxTravel = Math.max(maxTravel, Math.hypot(rawDx, rawDy));
      if (onTap && maxTravel <= 4) return;
      setIsDragging(true);
      const clampedDx = Math.min(maxDx, Math.max(minDx, rawDx));
      const clampedDy = Math.min(maxDy, Math.max(minDy, rawDy));
      setOffset({ x: base.x + clampedDx, y: base.y + clampedDy });
    };

    const onUp = () => {
      setIsDragging(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (onTap && maxTravel < 5) {
        onTap();
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }, []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if ((e.target as HTMLElement).closest(INTERACTIVE_SELECTOR)) return;
      setIsDragging(true);
      beginDrag(e);
    },
    [beginDrag],
  );

  const createOrbPointerDown = useCallback(
    (onTap: () => void) => (e: React.PointerEvent) => {
      beginDrag(e, onTap);
    },
    [beginDrag],
  );

  return {
    containerRef,
    offset,
    isDragging,
    dragHandleProps: { onPointerDown },
    createOrbPointerDown,
    resetPosition,
  };
}
