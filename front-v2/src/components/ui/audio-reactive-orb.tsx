"use client";

import React, { useEffect, useRef } from "react";

export type VoiceOrbMode =
  | "idle"
  | "listening"
  | "transcribing"
  | "thinking"
  | "speaking"
  | "error";

export interface AudioReactiveOrbProps {
  mode: VoiceOrbMode;
  audioLevelRef: React.RefObject<number>;
  audioBandsRef: React.RefObject<Float32Array>;
  size?: number;
  className?: string;
}

/**
 * High-DPI Retina HTML5 Canvas fluid orb (ChatGPT Voice aesthetic in Ambiance forest palette)
 * driven at 60fps by real AnalyserNode audio level & 16-bin FFT bands without React re-renders.
 */
export const AudioReactiveOrb: React.FC<AudioReactiveOrbProps> = ({
  mode,
  audioLevelRef,
  audioBandsRef,
  size = 116,
  className = "",
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const modeRef = useRef<VoiceOrbMode>(mode);
  modeRef.current = mode;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const pad = 42;
    const totalCss = size + pad * 2;
    canvas.width = Math.round(totalCss * dpr);
    canvas.height = Math.round(totalCss * dpr);
    canvas.style.width = `${totalCss}px`;
    canvas.style.height = `${totalCss}px`;

    let smoothLevel = 0;
    const smoothBands = new Float32Array(16);
    let phase = 0;
    let lastTs = performance.now();
    let rafId = 0;
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const curMode = modeRef.current;
      const targetLevel = Math.max(0, Math.min(1, audioLevelRef.current ?? 0));
      smoothLevel += (targetLevel - smoothLevel) * (1 - Math.exp(-dt * 18));

      const rawBands = audioBandsRef.current;
      for (let i = 0; i < 16; i++) {
        const tb = rawBands ? rawBands[i] ?? 0 : 0;
        smoothBands[i] += (tb - smoothBands[i]) * (1 - Math.exp(-dt * 20));
      }

      const speedMul =
        curMode === "speaking"
          ? 2.1 + smoothLevel * 2.4
          : curMode === "listening"
            ? 1.5 + smoothLevel * 2.2
            : curMode === "thinking" || curMode === "transcribing"
              ? 2.4
              : 0.65;
      if (!reduced) {
        phase += dt * speedMul;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, totalCss, totalCss);

      const cx = totalCss / 2;
      const cy = totalCss / 2;
      const baseR = size * 0.44;
      const activeAudio = curMode === "listening" || curMode === "speaking";
      const rScale =
        1 +
        (activeAudio ? smoothLevel * 0.16 : 0) +
        (curMode === "thinking" ? Math.sin(phase * 2.5) * 0.035 : Math.sin(phase) * 0.015);
      const R = baseR * rScale;

      // Palette tokens matching Ambiance emerald forest + highlights
      const palette =
        curMode === "error"
          ? {
              rim: "rgba(220, 38, 38, 0.35)",
              ring: "220, 38, 38",
              top: "#fee2e2",
              mid: "#ef4444",
              deep: "#991b1b",
              cloudA: "rgba(255, 255, 255, 0.72)",
              cloudB: "rgba(254, 202, 202, 0.48)",
            }
          : curMode === "thinking" || curMode === "transcribing"
            ? {
                rim: "rgba(16, 185, 129, 0.36)",
                ring: "16, 185, 129",
                top: "#ecfdf5",
                mid: "#10b981",
                deep: "#0f4c35",
                cloudA: "rgba(220, 252, 231, 0.85)",
                cloudB: "rgba(52, 211, 153, 0.52)",
              }
            : {
                rim: "rgba(22, 91, 58, 0.32)",
                ring: "22, 91, 58",
                top: "#f2fbf5",
                mid: "#34a86e",
                deep: "#134e32",
                cloudA: "rgba(232, 250, 239, 0.9)",
                cloudB: "rgba(110, 214, 158, 0.56)",
              };

      // 1. Acoustic outer ripple rings driven strictly by real audio level
      if (activeAudio || curMode === "thinking") {
        const ringPower =
          curMode === "thinking" ? 0.28 + 0.12 * Math.sin(phase * 2) : smoothLevel;
        for (let k = 0; k < 2; k++) {
          const waveOffset = k === 0 ? 10 : 22;
          const waveR = R + waveOffset + ringPower * (k === 0 ? 18 : 30);
          const alpha = Math.max(0, Math.min(0.42, (0.08 + ringPower * 0.36) * (k === 0 ? 1 : 0.6)));
          ctx.beginPath();
          ctx.arc(cx, cy, waveR, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(${palette.ring}, ${alpha.toFixed(3)})`;
          ctx.lineWidth = k === 0 ? 1.8 : 1.1;
          ctx.stroke();
        }
      }

      // Soft ambient halo glow behind sphere
      const haloGrad = ctx.createRadialGradient(cx, cy, R * 0.55, cx, cy, R + 28);
      haloGrad.addColorStop(0, palette.rim);
      haloGrad.addColorStop(1, `rgba(${palette.ring}, 0)`);
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, R + 28, 0, Math.PI * 2);
      ctx.fill();

      // 2. Organic FFT-modulated perimeter path
      const steps = 64;
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const bandF = ((i / steps) * 16) % 16;
        const b0 = Math.floor(bandF);
        const b1 = (b0 + 1) % 16;
        const frac = bandF - b0;
        const bandVal = smoothBands[b0] * (1 - frac) + smoothBands[b1] * frac;
        const harmonic =
          Math.sin(a * 3 + phase * 1.4) * 0.9 + Math.cos(a * 5 - phase * 1.9) * 0.6;
        const amp = activeAudio
          ? smoothLevel * 4.2 + bandVal * 6.5
          : curMode === "thinking"
            ? 2.2
            : 0.7;
        const rad = R + harmonic * amp * 0.45 + (activeAudio ? bandVal * 4.2 : 0);
        const px = cx + Math.cos(a) * rad;
        const py = cy + Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();

      // Clip interior fluid clouds inside the organic sphere
      ctx.save();
      ctx.clip();

      // Base sphere gradient (lit studio upper-left -> rich emerald base)
      const sphereGrad = ctx.createRadialGradient(
        cx - R * 0.28,
        cy - R * 0.32,
        R * 0.08,
        cx + R * 0.14,
        cy + R * 0.24,
        R * 1.25,
      );
      sphereGrad.addColorStop(0, palette.top);
      sphereGrad.addColorStop(0.52, palette.mid);
      sphereGrad.addColorStop(1, palette.deep);
      ctx.fillStyle = sphereGrad;
      ctx.fillRect(cx - R - 20, cy - R - 20, (R + 20) * 2, (R + 20) * 2);

      // Drifting organic internal plasma/cloud lobes (ChatGPT orb feel)
      const cx1 = cx + Math.cos(phase * 0.9) * R * 0.28;
      const cy1 = cy - R * 0.15 + Math.sin(phase * 1.15) * R * 0.22;
      const lobe1 = ctx.createRadialGradient(cx1, cy1, 0, cx1, cy1, R * 0.85);
      lobe1.addColorStop(0, palette.cloudA);
      lobe1.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = lobe1;
      ctx.fillRect(cx - R - 20, cy - R - 20, (R + 20) * 2, (R + 20) * 2);

      const cx2 = cx + Math.sin(phase * 1.25 + 1.8) * R * 0.34;
      const cy2 = cy + Math.cos(phase * 0.85 + 0.7) * R * 0.32;
      const lobe2 = ctx.createRadialGradient(cx2, cy2, 0, cx2, cy2, R * 0.75);
      lobe2.addColorStop(0, palette.cloudB);
      lobe2.addColorStop(1, "rgba(22, 91, 58, 0)");
      ctx.fillStyle = lobe2;
      ctx.fillRect(cx - R - 20, cy - R - 20, (R + 20) * 2, (R + 20) * 2);

      // Crisp specular highlight crescent
      const specGrad = ctx.createRadialGradient(
        cx - R * 0.35,
        cy - R * 0.42,
        2,
        cx - R * 0.35,
        cy - R * 0.42,
        R * 0.55,
      );
      specGrad.addColorStop(0, "rgba(255, 255, 255, 0.72)");
      specGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = specGrad;
      ctx.fillRect(cx - R - 20, cy - R - 20, (R + 20) * 2, (R + 20) * 2);

      ctx.restore();

      // Subtle hairline rim definition
      ctx.strokeStyle = "rgba(255, 255, 255, 0.48)";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.restore();

      if (!reduced) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, [audioBandsRef, audioLevelRef, size]);

  return (
    <canvas
      ref={canvasRef}
      className={`audio-reactive-orb-canvas ${className}`.trim()}
      aria-hidden="true"
    />
  );
};
