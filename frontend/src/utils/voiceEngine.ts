import { speakTextWithMeta, type VoiceProviderKind } from "../api/ambianceClient";

export type SpeechProvider = VoiceProviderKind;

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  0: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<BrowserSpeechRecognitionResult>;
}

interface BrowserSpeechRecognitionErrorEvent {
  error: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
    webkitAudioContext?: typeof AudioContext;
  }
}

const PT_UNITS = ["", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove"];
const PT_TEENS = [
  "dez",
  "onze",
  "doze",
  "treze",
  "quatorze",
  "quinze",
  "dezesseis",
  "dezessete",
  "dezoito",
  "dezenove",
];
const PT_TENS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];

function intUpTo99PtBr(n: number): string {
  if (n <= 0) return "";
  if (n < 10) return PT_UNITS[n];
  if (n < 20) return PT_TEENS[n - 10];
  const d = Math.floor(n / 10);
  const u = n % 10;
  return u === 0 ? PT_TENS[d] : `${PT_TENS[d]} e ${PT_UNITS[u]}`;
}

export function yearToPtBr(year: number): string {
  if (year === 1900) return "mil e novecentos";
  if (year >= 1901 && year <= 1999) return `mil novecentos e ${intUpTo99PtBr(year - 1900)}`;
  if (year === 2000) return "dois mil";
  if (year >= 2001 && year <= 2099) return `dois mil e ${intUpTo99PtBr(year - 2000)}`;
  return String(year);
}

export function textForSpeech(markdown: string): string {
  const lines = String(markdown || "").split("\n");
  const kept: string[] = [];
  let inCodeFence = false;

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;
    if (/^\s*\|.*\|\s*$/.test(line)) continue;
    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) continue;

    let clean = line
      .replace(/\[(?:D|L|T|R)\d+(?:[^\]]*)\]/g, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/^\s*#{1,6}\s+/, "")
      .replace(/^\s*>\s*/, "")
      .replace(/^\s*[-*•]\s+/, "")
      .replace(/^\s*\d+[.)]\s+/, "")
      .replace(/\*\*\*(.+?)\*\*\*/g, "$1")
      .replace(/\*\*(.+?)\*\*/g, "$1")
      .replace(/\*([^*\n]+?)\*/g, "$1")
      .replace(/__(.+?)__/g, "$1")
      .replace(/_([^_\n]+?)_/g, "$1")
      .replace(/~~(.+?)~~/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/[*_~#`\\^|[\]{}<>]+/g, "")
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]+/gu, " ")
      .replace(/\s*(?:→|->|=>)\s*/g, " para ")
      .replace(/(^|[^\d.,])(19\d\d|20\d\d)\s*[-–—]\s*(19\d\d|20\d\d)(?![\d.,])/g, (_, pre: string, y1: string, y2: string) => {
        return `${pre}${yearToPtBr(Number(y1))} a ${yearToPtBr(Number(y2))}`;
      })
      .replace(/(\d)\s*\/\s*((?:19|20)\d\d)(?![\d.,])/g, (_, digit: string, y: string) => {
        return `${digit} de ${yearToPtBr(Number(y))}`;
      })
      .replace(/\(([^()]*)\)/g, ", $1, ")
      .replace(/\s*[—–]\s*|\s+-\s+/g, ", ")
      .replace(/(^|[^\d.,])(19\d\d|20\d\d)(?![\d.,])/g, (_, pre: string, y: string) => {
        return `${pre}${yearToPtBr(Number(y))}`;
      })
      .replace(/\bMtCO[2₂]e\b/gi, "megatoneladas de CO2 equivalente")
      .replace(/\btCO[2₂]e\b/gi, "toneladas de CO2 equivalente")
      .replace(/CO₂/g, "CO2")
      .replace(/\bkm[²2]\b/gi, "quilômetros quadrados")
      .replace(/([\d,])\s*ha\b/g, "$1 hectares")
      .replace(/\b(mil|milh(?:ão|ões)|bilh(?:ão|ões))\s+ha\b/gi, "$1 hectares")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/,\s*,+/g, ",")
      .replace(/,\s*([.!?;:])/g, "$1")
      .replace(/\.{2,}/g, ".")
      .replace(/\s+([.,;:!?])/g, "$1")
      .replace(/^[,\s]+/, "")
      .trim();

    if (clean) kept.push(clean);
  }
  return kept.map((k) => (/[.!?:;]$/.test(k) ? k : `${k}.`)).join(" ");
}

export function encodeWavMono16k(chunks: Float32Array[], inputSampleRate: number): Blob {
  const targetRate = 16000;
  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  const merged = new Float32Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  let samples = merged;
  if (inputSampleRate !== targetRate && totalLen > 0) {
    const ratio = inputSampleRate / targetRate;
    const outLen = Math.max(1, Math.round(totalLen / ratio));
    samples = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(totalLen, Math.floor((i + 1) * ratio));
      let sum = 0;
      let count = 0;
      for (let j = start; j < end; j++) {
        sum += merged[j];
        count++;
      }
      samples[i] = count > 0 ? sum / count : merged[Math.min(start, totalLen - 1)];
    }
  }

  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (pos: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(pos + i, str.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let pos = 44;
  for (let i = 0; i < samples.length; i++, pos += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(pos, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

export async function startWavRecording(opts: {
  maxSeconds?: number;
  onTick?: (sec: number) => void;
  onAutoStop?: () => void;
  onAudioFrame?: (level: number, bands: Float32Array) => void;
  autoStopOnSilence?: boolean;
  silenceMs?: number;
  onSilenceStop?: () => void;
}): Promise<{ stop: () => Blob | null; cancel: () => void }> {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error("Seu navegador não permite captura de microfone neste contexto.");
  }
  const maxSec = opts.maxSeconds ?? 60;
  const silenceMs = opts.silenceMs ?? 1800;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error("AudioContext indisponível neste navegador.");
  }
  const ctx = new AudioCtx();
  if (ctx.state === "suspended") {
    await ctx.resume().catch(() => {});
  }
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 128;
  analyser.smoothingTimeConstant = 0.72;

  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const silentGain = ctx.createGain();
  silentGain.gain.value = 0;
  const chunks: Float32Array[] = [];

  processor.onaudioprocess = (ev) => {
    chunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
  };
  source.connect(analyser);
  source.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(ctx.destination);

  const timeBuf = new Uint8Array(analyser.fftSize);
  const freqBuf = new Uint8Array(analyser.frequencyBinCount);
  const bands = new Float32Array(16);
  let rafId = 0;
  let closed = false;
  let speechStartAt = 0;
  let speechDetected = false;
  let lastVoiceAt = performance.now();
  let silenceTriggered = false;

  const meterLoop = () => {
    if (closed) return;
    analyser.getByteTimeDomainData(timeBuf);
    analyser.getByteFrequencyData(freqBuf);

    let sumSq = 0;
    for (let i = 0; i < timeBuf.length; i++) {
      const n = (timeBuf[i] - 128) / 128;
      sumSq += n * n;
    }
    const rms = Math.sqrt(sumSq / timeBuf.length);
    const level = Math.min(1, rms * 3.8);

    const step = Math.max(1, Math.floor(freqBuf.length / bands.length));
    for (let b = 0; b < bands.length; b++) {
      let acc = 0;
      const start = b * step;
      const end = Math.min(freqBuf.length, start + step);
      for (let j = start; j < end; j++) acc += freqBuf[j];
      bands[b] = Math.min(1, (acc / Math.max(1, end - start) / 255) * 1.45);
    }

    opts.onAudioFrame?.(level, bands);

    if (opts.autoStopOnSilence && !silenceTriggered) {
      const now = performance.now();
      if (level > 0.045) {
        if (!speechStartAt) speechStartAt = now;
        if (now - speechStartAt >= 320) speechDetected = true;
        lastVoiceAt = now;
      } else {
        speechStartAt = 0;
        if (speechDetected && now - lastVoiceAt >= silenceMs) {
          silenceTriggered = true;
          opts.onSilenceStop?.();
        }
      }
    }

    rafId = window.requestAnimationFrame(meterLoop);
  };
  rafId = window.requestAnimationFrame(meterLoop);

  let elapsed = 0;
  const timer = window.setInterval(() => {
    elapsed += 1;
    opts.onTick?.(elapsed);
    if (elapsed >= maxSec && !closed) {
      opts.onAutoStop?.();
    }
  }, 1000);

  const cleanup = () => {
    if (closed) return false;
    closed = true;
    window.cancelAnimationFrame(rafId);
    window.clearInterval(timer);
    bands.fill(0);
    opts.onAudioFrame?.(0, bands);
    try {
      processor.disconnect();
      silentGain.disconnect();
      analyser.disconnect();
      source.disconnect();
    } catch {
      // ignore disconnect errors
    }
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close().catch(() => {});
    return true;
  };

  return {
    stop() {
      const rate = ctx.sampleRate || 16000;
      if (!cleanup()) return null;
      return encodeWavMono16k(chunks, rate);
    },
    cancel() {
      cleanup();
    },
  };
}

/**
 * Lightweight microphone level + 16-band FFT meter for live visualizers (AudioReactiveOrb & 3D Bob)
 * used alongside native SpeechRecognition without recording WAV chunks or routing to speakers.
 */
export async function startMicLevelMeter(
  onAudioFrame: (level: number, bands: Float32Array) => void,
): Promise<{ stop: () => void }> {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error("Microfone indisponível.");
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error("AudioContext indisponível.");
  }
  const ctx = new AudioCtx();
  if (ctx.state === "suspended") {
    await ctx.resume().catch(() => {});
  }
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 128;
  analyser.smoothingTimeConstant = 0.72;
  source.connect(analyser);

  const timeBuf = new Uint8Array(analyser.fftSize);
  const freqBuf = new Uint8Array(analyser.frequencyBinCount);
  const bands = new Float32Array(16);
  let closed = false;
  let rafId = 0;

  const loop = () => {
    if (closed) return;
    analyser.getByteTimeDomainData(timeBuf);
    analyser.getByteFrequencyData(freqBuf);

    let sumSq = 0;
    for (let i = 0; i < timeBuf.length; i++) {
      const n = (timeBuf[i] - 128) / 128;
      sumSq += n * n;
    }
    const level = Math.min(1, Math.sqrt(sumSq / timeBuf.length) * 3.8);

    const step = Math.max(1, Math.floor(freqBuf.length / bands.length));
    for (let b = 0; b < bands.length; b++) {
      let acc = 0;
      const start = b * step;
      const end = Math.min(freqBuf.length, start + step);
      for (let j = start; j < end; j++) acc += freqBuf[j];
      bands[b] = Math.min(1, (acc / Math.max(1, end - start) / 255) * 1.45);
    }

    onAudioFrame(level, bands);
    rafId = window.requestAnimationFrame(loop);
  };
  rafId = window.requestAnimationFrame(loop);

  return {
    stop() {
      if (closed) return;
      closed = true;
      window.cancelAnimationFrame(rafId);
      bands.fill(0);
      onAudioFrame(0, bands);
      try {
        analyser.disconnect();
        source.disconnect();
      } catch {
        // ignore disconnect errors
      }
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close().catch(() => {});
    },
  };
}

export function isBrowserSpeechRecognitionSupported(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

const RECOGNITION_ERRORS: Record<string, string> = {
  "not-allowed": "Permissão do microfone negada no navegador.",
  "service-not-allowed": "Serviço de reconhecimento de fala bloqueado no navegador.",
  "no-speech": "Nenhuma fala detectada. Tente novamente mais perto do microfone.",
  "audio-capture": "Nenhum microfone encontrado.",
  network: "Falha de rede no reconhecimento de fala do navegador.",
  aborted: "",
};

export function startBrowserRecognition(opts: {
  lang?: string;
  onInterim?: (text: string) => void;
  onFinal?: (text: string) => void;
  onError?: (message: string) => void;
  onEnd?: () => void;
}): { stop: () => void; cancel: () => void } {
  const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Ctor) {
    throw new Error("Reconhecimento de fala não suportado neste navegador.");
  }

  const recognition = new Ctor();
  recognition.lang = opts.lang || "pt-BR";
  recognition.interimResults = true;
  recognition.continuous = false;
  recognition.maxAlternatives = 1;

  let canceled = false;
  let finalized = false;
  let finalTranscript = "";
  let interimTranscript = "";

  const emitFinal = () => {
    if (canceled || finalized) return;
    finalized = true;
    const text = (finalTranscript || interimTranscript).trim();
    opts.onFinal?.(text);
    opts.onEnd?.();
  };

  recognition.onresult = (event) => {
    if (canceled) return;
    let fin = "";
    let interim = "";
    for (let i = 0; i < event.results.length; i++) {
      const res = event.results[i];
      const txt = res[0]?.transcript || "";
      if (res.isFinal) fin += `${txt} `;
      else interim += `${txt} `;
    }
    if (fin.trim()) finalTranscript = fin.trim();
    interimTranscript = interim.trim();
    const combined = [finalTranscript, interimTranscript].filter(Boolean).join(" ").trim();
    if (combined) opts.onInterim?.(combined);
  };

  recognition.onerror = (event) => {
    if (canceled) return;
    const mapped = RECOGNITION_ERRORS[event.error];
    if (mapped) {
      finalized = true;
      opts.onError?.(mapped);
      opts.onEnd?.();
    }
  };

  recognition.onend = () => {
    emitFinal();
  };

  recognition.start();

  return {
    stop() {
      try {
        recognition.stop();
      } catch {
        emitFinal();
      }
    },
    cancel() {
      canceled = true;
      try {
        recognition.abort();
      } catch {
        // ignore abort errors
      }
      opts.onEnd?.();
    },
  };
}

export function isBrowserTtsSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}

function splitSpeechChunks(text: string, maxLen = 220, firstMaxLen = maxLen): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= firstMaxLen) return [clean];

  const sentences = clean.split(/(?<=[.!?;:])\s+/);
  const chunks: string[] = [];
  let buf = "";

  const pushOversizedSentence = (sentence: string, limit: number) => {
    const words = sentence.split(/\s+/);
    let part = "";
    for (const word of words) {
      const candidate = part ? `${part} ${word}` : word;
      if (candidate.length <= limit) {
        part = candidate;
      } else {
        if (part) chunks.push(part);
        part = word;
      }
    }
    if (part) buf = part;
  };

  for (const s of sentences) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    const limit = chunks.length === 0 ? firstMaxLen : maxLen;
    if (trimmed.length > limit) {
      if (buf) {
        chunks.push(buf);
        buf = "";
      }
      pushOversizedSentence(trimmed, chunks.length === 0 ? firstMaxLen : maxLen);
      continue;
    }
    if (buf && buf.length + 1 + trimmed.length > limit) {
      chunks.push(buf);
      buf = trimmed;
    } else {
      buf = buf ? `${buf} ${trimmed}` : trimmed;
    }
  }
  if (buf) chunks.push(buf);
  return chunks;
}

function splitBackendChunks(text: string): string[] {
  return splitSpeechChunks(text, 420, 180);
}

function pickPtBrVoice(): SpeechSynthesisVoice | null {
  if (!isBrowserTtsSupported()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  const ptBr = voices.filter((v) => /pt[-_]br/i.test(v.lang));
  return (
    ptBr.find((v) => /antonio|daniel|felipe|ricardo|thiago|fabio|male|masculino/i.test(v.name)) ||
    ptBr.find((v) => /google/i.test(v.name)) ||
    ptBr[0] ||
    voices.find((v) => /^pt/i.test(v.lang)) ||
    null
  );
}

export interface SpeechController {
  unlockAudio: () => void;
  speak: (
    markdownText: string,
    opts: {
      preferBackend?: boolean;
      /** A fala foi pedida (com a voz do servidor, o áudio ainda vai ser baixado). */
      onStart?: () => void;
      /** O som começou a tocar. */
      onPlaying?: () => void;
      onEnd?: () => void;
      onError?: (msg: string) => void;
      onAudioFrame?: (level: number, bands: Float32Array) => void;
      onProvider?: (provider: SpeechProvider) => void;
    },
  ) => Promise<void>;
  stop: () => void;
}

export function createSpeechController(): SpeechController {
  let sharedCtx: AudioContext | null = null;
  let activeBufferSource: AudioBufferSourceNode | null = null;
  let activeAudio: HTMLAudioElement | null = null;
  let activeUrl: string | null = null;
  let activeMeterRaf = 0;
  let lastFrameCb: ((level: number, bands: Float32Array) => void) | null = null;
  let resolvePlaybackWait: (() => void) | null = null;
  let sessionCounter = 0;
  const zeroBands = new Float32Array(16);

  const ensureSharedCtx = (): AudioContext | null => {
    if (typeof window === "undefined") return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedCtx || sharedCtx.state === "closed") {
      try {
        sharedCtx = new AudioCtx();
      } catch {
        sharedCtx = null;
      }
    }
    return sharedCtx;
  };

  const unlockAudio = () => {
    const ctx = ensureSharedCtx();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    try {
      const silent = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Ignore Web Audio priming errors outside gesture
    }
  };

  const clearMeter = () => {
    if (activeMeterRaf) {
      window.cancelAnimationFrame(activeMeterRaf);
      activeMeterRaf = 0;
    }
    lastFrameCb?.(0, zeroBands);
    lastFrameCb = null;
  };

  const startSyntheticPulse = (
    sid: number,
    onAudioFrame?: (level: number, bands: Float32Array) => void,
  ) => {
    if (!onAudioFrame) return;
    lastFrameCb = onAudioFrame;
    const synthBands = new Float32Array(16);
    const t0 = performance.now();
    const pulseLoop = () => {
      if (sid !== sessionCounter) return;
      const dt = (performance.now() - t0) / 1000;
      const env = 0.28 + 0.22 * Math.abs(Math.sin(dt * 7.2)) + 0.1 * Math.sin(dt * 15.3);
      for (let i = 0; i < 16; i++) {
        synthBands[i] = Math.min(1, env * (0.55 + 0.45 * Math.sin(dt * 9 + i * 0.5)));
      }
      onAudioFrame(env, synthBands);
      activeMeterRaf = window.requestAnimationFrame(pulseLoop);
    };
    activeMeterRaf = window.requestAnimationFrame(pulseLoop);
  };

  const cleanupCurrentMedia = () => {
    clearMeter();
    if (activeBufferSource) {
      try {
        activeBufferSource.onended = null;
        activeBufferSource.stop();
      } catch {
        // ignore stop errors
      }
      try {
        activeBufferSource.disconnect();
      } catch {
        // ignore disconnect errors
      }
      activeBufferSource = null;
    }
    if (activeAudio) {
      activeAudio.onended = null;
      activeAudio.onerror = null;
      activeAudio.pause();
      activeAudio.src = "";
      activeAudio = null;
    }
    if (activeUrl) {
      URL.revokeObjectURL(activeUrl);
      activeUrl = null;
    }
    const resolver = resolvePlaybackWait;
    resolvePlaybackWait = null;
    resolver?.();
  };

  const stop = () => {
    sessionCounter += 1;
    cleanupCurrentMedia();
    if (isBrowserTtsSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore cancel errors
      }
    }
  };

  const playBlob = async (
    blob: Blob,
    sid: number,
    onAudioFrame?: (level: number, bands: Float32Array) => void,
  ): Promise<void> => {
    if (sid !== sessionCounter) return;

    const ctx = ensureSharedCtx();
    if (ctx && ctx.state === "suspended") {
      await Promise.race([
        ctx.resume().catch(() => {}),
        new Promise<void>((resolve) => window.setTimeout(resolve, 150)),
      ]);
    }
    if (sid !== sessionCounter) return;

    if (ctx && ctx.state === "running") {
      try {
        const rawBuf = (await blob.arrayBuffer()).slice(0);
        if (sid !== sessionCounter) return;
        const decoded = await ctx.decodeAudioData(rawBuf);
        if (sid !== sessionCounter) return;

        const source = ctx.createBufferSource();
        source.buffer = decoded;
        activeBufferSource = source;

        if (onAudioFrame) {
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 128;
          analyser.smoothingTimeConstant = 0.76;
          source.connect(analyser);
          analyser.connect(ctx.destination);
          lastFrameCb = onAudioFrame;

          const timeBuf = new Uint8Array(analyser.fftSize);
          const freqBuf = new Uint8Array(analyser.frequencyBinCount);
          const bands = new Float32Array(16);

          const pump = () => {
            if (sid !== sessionCounter || activeBufferSource !== source) return;
            analyser.getByteTimeDomainData(timeBuf);
            analyser.getByteFrequencyData(freqBuf);
            let sumSq = 0;
            for (let i = 0; i < timeBuf.length; i++) {
              const n = (timeBuf[i] - 128) / 128;
              sumSq += n * n;
            }
            const level = Math.min(1, Math.sqrt(sumSq / timeBuf.length) * 3.6);
            const step = Math.max(1, Math.floor(freqBuf.length / bands.length));
            for (let b = 0; b < bands.length; b++) {
              let acc = 0;
              const start = b * step;
              const end = Math.min(freqBuf.length, start + step);
              for (let j = start; j < end; j++) acc += freqBuf[j];
              bands[b] = Math.min(1, (acc / Math.max(1, end - start) / 255) * 1.4);
            }
            onAudioFrame(level, bands);
            activeMeterRaf = window.requestAnimationFrame(pump);
          };
          activeMeterRaf = window.requestAnimationFrame(pump);
        } else {
          source.connect(ctx.destination);
        }

        await new Promise<void>((resolve) => {
          const finish = () => {
            if (resolvePlaybackWait === finish) resolvePlaybackWait = null;
            if (activeBufferSource === source) activeBufferSource = null;
            clearMeter();
            resolve();
          };
          resolvePlaybackWait = finish;
          source.onended = finish;
          source.start(0);
        });
        return;
      } catch {
        if (sid !== sessionCounter) return;
        cleanupCurrentMedia();
      }
    }

    // Native HTMLAudioElement fallback directly to speakers (never hijacked by createMediaElementSource)
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    activeUrl = url;
    activeAudio = audio;
    startSyntheticPulse(sid, onAudioFrame);

    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        if (resolvePlaybackWait === onStopResolve) resolvePlaybackWait = null;
        if (activeAudio === audio) {
          activeAudio.onended = null;
          activeAudio.onerror = null;
          activeAudio = null;
        }
        if (activeUrl === url) {
          URL.revokeObjectURL(url);
          activeUrl = null;
        }
        clearMeter();
      };
      const onStopResolve = () => {
        cleanup();
        resolve();
      };
      resolvePlaybackWait = onStopResolve;
      audio.onended = () => {
        cleanup();
        resolve();
      };
      audio.onerror = () => {
        cleanup();
        reject(new Error("Falha ao reproduzir áudio."));
      };
      audio.play().catch((err) => {
        cleanup();
        reject(err);
      });
    });
  };

  const speakBrowser = (
    spoken: string,
    sid: number,
    onStart?: () => void,
    onEnd?: () => void,
    onError?: (msg: string) => void,
    onAudioFrame?: (level: number, bands: Float32Array) => void,
    onProvider?: (provider: SpeechProvider) => void,
  ) => {
    if (!isBrowserTtsSupported()) {
      onError?.("Síntese de voz não suportada neste navegador.");
      return;
    }
    const chunks = splitSpeechChunks(spoken);
    if (!chunks.length) {
      onEnd?.();
      return;
    }

    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore cancel errors
    }

    const voice = pickPtBrVoice();
    let idx = 0;
    onProvider?.("browser");
    onStart?.();
    startSyntheticPulse(sid, onAudioFrame);

    const speakNext = () => {
      if (sid !== sessionCounter) return;
      if (idx >= chunks.length) {
        clearMeter();
        onEnd?.();
        return;
      }
      const utter = new SpeechSynthesisUtterance(chunks[idx]);
      utter.lang = "pt-BR";
      if (voice) utter.voice = voice;
      utter.rate = 1.02;
      utter.onend = () => {
        idx += 1;
        speakNext();
      };
      utter.onerror = (ev) => {
        if (sid !== sessionCounter) return;
        if (ev.error === "canceled" || ev.error === "interrupted") return;
        clearMeter();
        onEnd?.();
        onError?.("Não foi possível reproduzir a voz do navegador.");
      };
      window.speechSynthesis.speak(utter);
    };

    speakNext();
  };

  return {
    unlockAudio,
    stop,
    async speak(markdownText, opts) {
      stop();
      const sid = sessionCounter;
      const spoken = textForSpeech(markdownText);
      if (!spoken) {
        opts.onEnd?.();
        return;
      }

      if (opts.preferBackend) {
        const chunks = splitBackendChunks(spoken);
        if (!chunks.length) {
          opts.onEnd?.();
          return;
        }
        try {
          opts.onProvider?.("neural");
          opts.onStart?.();
          let currentFetch: Promise<{ blob: Blob; provider: VoiceProviderKind } | null> =
            speakTextWithMeta(chunks[0]);

          for (let i = 0; i < chunks.length; i++) {
            const res = await currentFetch;
            if (sid !== sessionCounter) return;
            if (!res) break;
            opts.onProvider?.(res.provider);

            const nextFetch =
              i + 1 < chunks.length
                ? speakTextWithMeta(chunks[i + 1]).catch(() => null)
                : Promise.resolve(null);

            if (i === 0) opts.onPlaying?.();
            try {
              await playBlob(res.blob, sid, opts.onAudioFrame);
            } catch (playErr) {
              if (i === 0) throw playErr;
              break;
            }
            if (sid !== sessionCounter) return;
            currentFetch = nextFetch;
          }

          clearMeter();
          opts.onEnd?.();
          return;
        } catch {
          if (sid !== sessionCounter) return;
          speakBrowser(
            spoken,
            sid,
            opts.onPlaying,
            opts.onEnd,
            opts.onError,
            opts.onAudioFrame,
            opts.onProvider,
          );
          return;
        }
      }

      speakBrowser(
        spoken,
        sid,
        () => {
          opts.onStart?.();
          opts.onPlaying?.();
        },
        opts.onEnd,
        opts.onError,
        opts.onAudioFrame,
        opts.onProvider,
      );
    },
  };
}
