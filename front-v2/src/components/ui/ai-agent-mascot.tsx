"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { WorkspaceWindow } from "../../types";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  DEFAULT_STATUS,
  SEAT,
  clamp,
  getSharedFrog,
  mountFrog,
  type FrogHandle,
  type FrogMascotState,
} from "./bobEngine";

export { FROG_MASCOT_STATES, type FrogMascotState } from "./bobEngine";

// ---------------------------------------------------------------- component

export interface FrogMascotProps {
  state?: FrogMascotState;
  /** CSS pixels: his box is square, narrower in a smaller container. */
  size?: number;
  /** The name on his pill. */
  name?: string;
  /** Show the pill under him. */
  showTag?: boolean;
  /** What the pill says in each state; null keeps it closed. */
  statusLabels?: Partial<Record<FrogMascotState, string | null>>;
  /** Move on his own. Off, he is drawn still. */
  animate?: boolean;
  /** His eyes and head follow the pointer. */
  followPointer?: boolean;
  /** Real-time voice/mic energy 0..1 driving subtle physical bounce & tilt. */
  audioLevel?: number;
  /** True when user is speaking so Bob tilts attentively instead of bouncing. */
  isListening?: boolean;
  className?: string;
}

export function FrogMascot({
  state = "idle",
  size = 240,
  name = "Bob",
  showTag = true,
  statusLabels,
  animate = true,
  followPointer = false,
  audioLevel = 0,
  isListening = false,
  className = "",
}: FrogMascotProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handleRef = useRef<FrogHandle | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handle = mountFrog(canvas, { state, animate, followPointer, audioLevel, isListening });
    if (!handle) {
      setFailed(true);
      return;
    }
    handleRef.current = handle;
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => handle.resize());
    sizes?.observe(canvas);
    return () => {
      sizes?.disconnect();
      handle.destroy();
      handleRef.current = null;
    };
    // Mounted once; later changes go through update() below.
  }, []);

  useEffect(() => {
    handleRef.current?.update({ state, animate, followPointer, audioLevel, isListening });
  }, [state, animate, followPointer, audioLevel, isListening]);

  // The pill: his name, and under it the state, opening and closing with it.
  // The last words stay while it closes, so it never empties as it goes.
  const labels = { ...DEFAULT_STATUS, ...statusLabels };
  const status = labels[state] ?? null;
  const shownStatus = useRef(status);
  if (status) shownStatus.current = status;
  const shimmer = state === "thinking" || state === "working";
  const font = clamp(size * 0.11, 12, 36);
  const wrap: CSSProperties = { width: size, maxWidth: "100%" };

  return (
    <div className={`frog-mascot-root ${className}`.trim()} style={wrap}>
      {failed ? (
        <svg viewBox="0 0 200 200" role="img" aria-label={name} style={{ width: "100%", height: "auto" }}>
          <path
            d="M100 170 C58 170 24 160 24 126 C24 104 33 92 44 85 C38 63 50 40 70 40 C86 40 95 50 100 57 C105 50 114 40 130 40 C150 40 162 63 156 85 C167 92 176 104 176 126 C176 160 142 170 100 170 Z"
            fill="#a9d64a"
          />
          <ellipse cx="70" cy="70" rx="8" ry="14" fill="#0a0c09" />
          <ellipse cx="130" cy="70" rx="8" ry="14" fill="#0a0c09" />
        </svg>
      ) : (
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`${name}${status ? `, ${status}` : ""}`}
          style={{ width: "100%", aspectRatio: "1 / 1", display: "block" }}
        />
      )}

      {showTag && (
        <div
          aria-hidden="true"
          className={`frog-mascot-pill ${state === "done" ? "is-done" : ""} ${state === "limit" ? "is-limit" : ""}`}
          style={{
            marginTop: -size * 0.16,
            borderRadius: font * 0.62,
            padding: `${font * 0.42}px ${font * 0.85}px`,
            minWidth: font * 4.2,
          }}
        >
          <span className="frog-mascot-name" style={{ fontSize: font, lineHeight: 1.2, letterSpacing: "-0.01em" }}>
            {name}
          </span>
          <div
            className="frog-mascot-status-wrap"
            style={{ gridTemplateRows: status ? "1fr" : "0fr", opacity: status ? 1 : 0 }}
          >
            <div className="frog-mascot-status-inner">
              <span
                className={`frog-mascot-status ${shimmer ? "frog-mascot-shimmer" : ""}`}
                style={{ fontSize: font * 0.84, lineHeight: 1.3, paddingTop: font * 0.12 }}
              >
                {shownStatus.current}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default FrogMascot;

/** Derive Bob mascot state from a chat window live status & unread completion. */
export function deriveBobState(win: WorkspaceWindow, nowMs = Date.now()): FrogMascotState {
  const messages = win.chat?.messages ?? [];
  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
  if (lastAssistant?.pending) {
    return lastAssistant.thinkingUsed ? "thinking" : "working";
  }
  if (win.chat?.hasUnreadReply) {
    return "done";
  }
  if (lastAssistant) {
    const txt = lastAssistant.text.trim();
    if (/^(Não foi possível|Erro|Consulta interrompida)/i.test(txt)) {
      return "limit";
    }
  }
  if (win.chat?.lastCompletedAt && nowMs - win.chat.lastCompletedAt < 7000) {
    return "done";
  }
  return "idle";
}

let bob3dSnapshotCache: Partial<Record<FrogMascotState, string>> | null = null;
let bob3dSnapshotAttempted = false;

function getBob3DSnapshots(): Partial<Record<FrogMascotState, string>> | null {
  if (bob3dSnapshotCache) return bob3dSnapshotCache;
  if (bob3dSnapshotAttempted || typeof document === "undefined") return bob3dSnapshotCache;
  bob3dSnapshotAttempted = true;

  try {
    const offCanvas = document.createElement("canvas");
    offCanvas.width = 160;
    offCanvas.height = 160;

    const renderer = new THREE.WebGLRenderer({
      canvas: offCanvas,
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: "low-power",
    });
    renderer.setPixelRatio(1);
    renderer.setSize(160, 160, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();
    const environment = new RoomEnvironment();
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(environment, 0.04).texture;

    const camera = new THREE.PerspectiveCamera(27, 1, 0.1, 40);
    camera.position.set(0, 0.65, 5.25);
    camera.lookAt(0, 0.14, 0);

    const key = new THREE.DirectionalLight(0xfffaf0, 1.35);
    key.position.set(2.4, 4.6, 3.6);
    scene.add(key);

    const m = getSharedFrog();
    const white = new THREE.Color("#ffffff");
    const pale = new THREE.Color("#edf5ec");
    const skin = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0,
      sheen: 0.9,
      sheenRoughness: 0.72,
      sheenColor: new THREE.Color("#f0faa8"),
    });
    const ink = new THREE.MeshStandardMaterial({ color: "#0a0c09", roughness: 0.12 });
    const frameMat = new THREE.MeshStandardMaterial({ color: "#1c1c1e", roughness: 0.3, metalness: 0.5 });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: "#ffffff",
      roughness: 0.08,
      transparent: true,
      opacity: 0.16,
    });
    const pearlMat = new THREE.MeshStandardMaterial({ color: "#e8effa", roughness: 0.25 });

    const pivot = new THREE.Group();
    pivot.position.set(0, SEAT, 0);
    scene.add(pivot);

    const body = new THREE.Mesh(m.body, skin);
    body.position.y = -SEAT;
    pivot.add(body);

    const eyeMeshes: { ball: THREE.Mesh; happy: THREE.Mesh }[] = [];
    for (const s of m.eyes) {
      const mount = new THREE.Group();
      mount.position.copy(s.position);
      mount.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.normal);
      mount.position.y -= SEAT;
      const ball = new THREE.Mesh(m.eye, ink);
      const happy = new THREE.Mesh(m.happy, ink);
      mount.add(ball, happy);
      pivot.add(mount);
      eyeMeshes.push({ ball, happy });
    }

    const glasses = new THREE.Group();
    const eyeMid = (m.eyes[0]!.position.y + m.eyes[1]!.position.y) * 0.5;
    const eyeOut = m.eyes[0]!.position.z;
    const eyeSep = Math.abs(m.eyes[0]!.position.x);
    for (const side of [-1, 1]) {
      const rim = new THREE.Mesh(m.lensRim, frameMat);
      rim.position.set(side * eyeSep, eyeMid - SEAT + 0.02, eyeOut + 0.08);
      const lens = new THREE.Mesh(m.lens, glassMat);
      lens.position.copy(rim.position);
      glasses.add(rim, lens);
    }
    const bridge = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.02, 10, 24, Math.PI * 0.65), frameMat);
    bridge.position.set(0, eyeMid - SEAT + 0.05, eyeOut + 0.08);
    bridge.rotation.z = Math.PI * 0.175;
    glasses.add(bridge);
    pivot.add(glasses);

    const thoughtOrb = new THREE.Mesh(m.sphere, pearlMat);
    thoughtOrb.position.set(0.88, 1.38 - SEAT, 0.18);
    thoughtOrb.scale.setScalar(0.13);
    pivot.add(thoughtOrb);

    const out: Partial<Record<FrogMascotState, string>> = {};
    const states: FrogMascotState[] = ["idle", "thinking", "working", "done", "limit"];
    for (const st of states) {
      skin.color.copy(st === "limit" ? pale : white);
      glasses.visible = st === "working";
      thoughtOrb.visible = st === "thinking";
      pivot.rotation.set(st === "thinking" ? -0.1 : 0, st === "thinking" ? -0.14 : 0.08, 0);
      pivot.position.y = SEAT + (st === "done" ? 0.12 : 0);

      for (const eye of eyeMeshes) {
        const isHappy = st === "done";
        const isSquint = st === "thinking";
        const isWide = st === "limit";
        eye.ball.visible = !isHappy;
        eye.happy.visible = isHappy;
        eye.ball.scale.set(
          isWide ? 1.28 : isSquint ? 1.1 : 1.04,
          isWide ? 1.28 : isSquint ? 0.48 : 1.04,
          1,
        );
      }

      renderer.render(scene, camera);
      out[st] = offCanvas.toDataURL("image/png");
    }

    bridge.geometry.dispose();
    for (const mat of [skin, ink, frameMat, glassMat, pearlMat]) mat.dispose();
    environment.dispose();
    pmrem.dispose();
    renderer.dispose();

    bob3dSnapshotCache = out;
    return out;
  } catch {
    return null;
  }
}

/** Real 3D offscreen-rendered Bob icon (cached PNG from Three.js FrogMascot mesh; zero persistent WebGL overhead). */
export function Bob3DIcon({
  state = "idle",
  size = 22,
  className = "",
}: {
  state?: FrogMascotState;
  size?: number;
  className?: string;
  strokeWidth?: number;
}) {
  const [src, setSrc] = useState<string | null>(() => getBob3DSnapshots()?.[state] ?? null);

  useEffect(() => {
    const map = getBob3DSnapshots();
    setSrc(map?.[state] ?? null);
  }, [state]);

  if (!src) {
    return (
      <span
        aria-hidden="true"
        className={`bob-3d-fallback is-${state} ${className}`.trim()}
        style={{ width: size, height: size }}
      />
    );
  }

  return (
    <img
      src={src}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`bob-3d-icon is-${state} ${className}`.trim()}
    />
  );
}

/** Alias kept for existing imports so every compact slot uses Bob's real 3D icon. */
export const BobMiniIcon = Bob3DIcon;
