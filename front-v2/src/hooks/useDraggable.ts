import { useCallback, useEffect, useRef, useState } from "react";
import type React from "react";

interface DragOffset {
  x: number;
  y: number;
}

const INTERACTIVE_SELECTOR = "button, input, select, textarea, a, label";

function getStageBounds(el: HTMLElement) {
  const parent = el.offsetParent as HTMLElement | null;
  if (parent) {
    const pr = parent.getBoundingClientRect();
    return {
      left: pr.left + 12,
      right: pr.right - 12,
      top: pr.top + 12,
      bottom: pr.bottom - (window.innerWidth <= 768 ? 72 : 12),
    };
  }
  return {
    left: window.innerWidth > 768 ? 96 : 12,
    right: window.innerWidth - 12,
    top: 12,
    bottom: window.innerHeight - (window.innerWidth <= 768 ? 76 : 12),
  };
}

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

  // Re-clamp drag offset if container resizes (e.g. expanding a collapsed orb near edge)
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const cur = offsetRef.current;
      if (cur.x === 0 && cur.y === 0) return;
      const rect = el.getBoundingClientRect();
      const bounds = getStageBounds(el);
      let adjustX = 0;
      let adjustY = 0;
      if (rect.left < bounds.left) adjustX = bounds.left - rect.left;
      else if (rect.right > bounds.right) adjustX = bounds.right - rect.right;
      if (rect.top < bounds.top) adjustY = bounds.top - rect.top;
      else if (rect.bottom > bounds.bottom) adjustY = bounds.bottom - rect.bottom;
      if (Math.abs(adjustX) > 1 || Math.abs(adjustY) > 1) {
        setOffset({ x: Math.round(cur.x + adjustX), y: Math.round(cur.y + adjustY) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const beginDrag = useCallback((e: React.PointerEvent, onTap?: () => void) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const el = containerRef.current;
    if (!el) return;

    e.preventDefault();
    e.stopPropagation();

    const rect = el.getBoundingClientRect();
    const bounds = getStageBounds(el);
    const minDx = bounds.left - rect.left;
    const maxDx = Math.max(minDx, bounds.right - rect.right);
    const minDy = bounds.top - rect.top;
    const maxDy = Math.max(minDy, bounds.bottom - rect.bottom);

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
