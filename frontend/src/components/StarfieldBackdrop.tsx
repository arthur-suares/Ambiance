import React, { useEffect, useRef } from "react";

/**
 * Fundo de espaço atrás do globo do MapLibre: preto com estrelas de brilho e cor variados
 * (azuladas, brancas e alaranjadas), desenhadas uma vez por tamanho de tela. Sem névoa.
 */

const STAR_COLORS = [
  [170, 190, 255, 0.08],
  [205, 218, 255, 0.17],
  [240, 244, 255, 0.34],
  [255, 247, 232, 0.22],
  [255, 226, 190, 0.13],
  [255, 200, 150, 0.06],
] as const;

function makeRandom(seedValue: number) {
  let seed = seedValue;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function paintStars(canvas: HTMLCanvasElement) {
  const width = Math.max(window.innerWidth || 0, canvas.clientWidth || 0);
  const height = Math.max(window.innerHeight || 0, canvas.clientHeight || 0);
  if (!width || !height) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const nextW = Math.round(width * ratio);
  const nextH = Math.round(height * ratio);
  if (canvas.width === nextW && canvas.height === nextH) return;
  canvas.width = nextW;
  canvas.height = nextH;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);

  const background = context.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, Math.hypot(width, height) / 2);
  background.addColorStop(0, "#05080f");
  background.addColorStop(1, "#010205");
  context.fillStyle = background;
  context.fillRect(0, 0, width, height);

  const random = makeRandom(20260);
  const pickColor = () => {
    let r = random();
    for (const [red, green, blue, weight] of STAR_COLORS) {
      if ((r -= weight) <= 0) return [red, green, blue];
    }
    return [255, 255, 255];
  };

  const count = Math.round((width * height) / 900);
  for (let index = 0; index < count; index++) {
    const x = random() * width;
    const y = random() * height;
    // Muitas estrelas fracas, poucas fortes.
    const magnitude = Math.pow(random(), 10);
    const radius = 0.35 + magnitude * 1.6 + random() * 0.25;
    const alpha = Math.min(1, 0.22 + magnitude * 0.9 + random() * 0.3);
    const [red, green, blue] = pickColor();
    if (magnitude > 0.18) {
      const glow = context.createRadialGradient(x, y, 0, x, y, radius * 5);
      glow.addColorStop(0, `rgba(${red}, ${green}, ${blue}, ${alpha * 0.35})`);
      glow.addColorStop(1, `rgba(${red}, ${green}, ${blue}, 0)`);
      context.fillStyle = glow;
      context.fillRect(x - radius * 5, y - radius * 5, radius * 10, radius * 10);
    }
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fillStyle = `rgba(${red}, ${green}, ${blue}, ${alpha})`;
    context.fill();
  }
}

export const StarfieldBackdrop: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let frame = 0;
    const repaint = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => paintStars(canvas));
    };
    repaint();
    // Redesenha apenas quando a janela inteira muda de tamanho, nunca ao arrastar o divisor da grade.
    window.addEventListener("resize", repaint, { passive: true });
    return () => {
      window.removeEventListener("resize", repaint);
      cancelAnimationFrame(frame);
    };
  }, []);

  return <canvas ref={canvasRef} className="map-starfield" aria-hidden="true" />;
};

export default StarfieldBackdrop;
