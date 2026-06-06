/**
 * Speech playback that survives Chrome's autoplay policy.
 *
 * 1. On mic tap (sync): resume AudioContext + play silent Web Audio buffer
 * 2. Bless persistent <audio> with a valid silent WAV during the gesture
 * 3. Keep Web Audio graph alive until Sarvam WAV replaces the silent loop
 * 4. Swap src on the same blessed element for TTS playback
 */

let audioCtx: AudioContext | null = null;
let activeTtsSource: AudioBufferSourceNode | null = null;
let silentLoopSource: AudioBufferSourceNode | null = null;
let sessionOsc: OscillatorNode | null = null;
let sessionGain: GainNode | null = null;
let blobUrlCache: string | null = null;
let silentWavUrl: string | null = null;
let domSilentLoopRunning = false;
let speechSessionActive = false;
let domPlayGen = 0;

function getContext(): AudioContext {
  if (!audioCtx) {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    audioCtx = new Ctx();
  }
  return audioCtx;
}

/** Valid 1s mono 16-bit PCM silent WAV — Chrome rejects the tiny inline base64 stub. */
function getSilentWavUrl(): string {
  if (silentWavUrl) return silentWavUrl;
  const sampleRate = 44100;
  const numSamples = sampleRate;
  const dataSize = numSamples * 2;
  const buf = new ArrayBuffer(44 + dataSize);
  const v = new DataView(buf);
  const w = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
  };
  w(0, "RIFF");
  v.setUint32(4, 36 + dataSize, true);
  w(8, "WAVE");
  w(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, "data");
  v.setUint32(40, dataSize, true);
  silentWavUrl = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
  return silentWavUrl;
}

export function getSpeechElement(): HTMLAudioElement {
  let el = document.getElementById("foundros-speech") as HTMLAudioElement | null;
  if (!el) {
    el = document.createElement("audio");
    el.id = "foundros-speech";
    el.setAttribute("playsinline", "true");
    el.preload = "auto";
    el.style.cssText = "position:fixed;width:0;height:0;opacity:0;pointer-events:none";
    document.body.appendChild(el);
  }
  return el;
}

function playSilentWebAudioBuffer(ctx: AudioContext, seconds = 0.12): void {
  try {
    const frames = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
  } catch (err) {
    console.warn("[speech] silent buffer failed:", err);
  }
}

function startWebAudioSilentLoop(ctx: AudioContext): void {
  if (silentLoopSource) return;
  if (ctx.state !== "running") return;
  try {
    const frames = ctx.sampleRate;
    const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.connect(ctx.destination);
    source.start(0);
    silentLoopSource = source;
  } catch {
    silentLoopSource = null;
  }
}

function stopWebAudioSilentLoop(): void {
  try {
    silentLoopSource?.stop();
  } catch {
    /* ignore */
  }
  silentLoopSource = null;
}

function startOscillatorKeepAlive(ctx: AudioContext): void {
  if (sessionOsc || ctx.state !== "running") return;
  try {
    sessionOsc = ctx.createOscillator();
    sessionGain = ctx.createGain();
    sessionGain.gain.value = 0.00001;
    sessionOsc.connect(sessionGain);
    sessionGain.connect(ctx.destination);
    sessionOsc.start();
  } catch {
    sessionOsc = null;
    sessionGain = null;
  }
}

function startDomSilentLoop(): void {
  if (domSilentLoopRunning) return;
  const el = getSpeechElement();
  const gen = ++domPlayGen;
  domSilentLoopRunning = true;
  el.loop = true;
  el.volume = 0.001;
  const silent = getSilentWavUrl();
  if (el.src !== silent) el.src = silent;
  void el.play().then(
    () => {
      if (domPlayGen !== gen) return;
    },
    (err) => {
      if (domPlayGen !== gen) return;
      domSilentLoopRunning = false;
      if (err?.name !== "AbortError") {
        console.warn("[speech] silent loop rejected:", err);
      }
    },
  );
}

function stopDomSilentLoop(): void {
  domSilentLoopRunning = false;
  domPlayGen++;
  const el = document.getElementById("foundros-speech") as HTMLAudioElement | null;
  if (!el) return;
  el.loop = false;
  el.pause();
}

/**
 * SYNCHRONOUS — call as the **first line** inside pointerdown/click handlers.
 * Do not await before this.
 */
export function blessSpeechAudioSync(): void {
  speechSessionActive = true;
  const ctx = getContext();

  if (ctx.state === "suspended") {
    void ctx.resume().catch((err) => {
      console.warn("[speech] AudioContext.resume failed:", err);
    });
  }

  playSilentWebAudioBuffer(ctx);
  startWebAudioSilentLoop(ctx);
  startOscillatorKeepAlive(ctx);
  startDomSilentLoop();
  window.speechSynthesis?.resume?.();
}

export async function beginSpeechSession(): Promise<void> {
  blessSpeechAudioSync();
  const ctx = getContext();
  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
      /* ignore */
    }
  }
  if (ctx.state === "running") {
    startWebAudioSilentLoop(ctx);
    startOscillatorKeepAlive(ctx);
  }
}

export function endSpeechSession(): void {
  speechSessionActive = false;
  stopDomSilentLoop();
  stopWebAudioSilentLoop();
  try {
    sessionOsc?.stop();
  } catch {
    /* ignore */
  }
  sessionOsc = null;
  sessionGain = null;
}

export async function unlockAudioPlayback(): Promise<void> {
  blessSpeechAudioSync();
  const ctx = getContext();
  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
      /* ignore */
    }
  }
}

export function stopSpeechPlayback(): void {
  try {
    activeTtsSource?.stop();
  } catch {
    /* ignore */
  }
  activeTtsSource = null;
  stopDomSilentLoop();
  window.speechSynthesis?.cancel();
}

export function dataUrlToBlobUrl(dataUrl: string): string {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) throw new Error("Invalid data URL");
  const header = dataUrl.slice(0, comma);
  const b64 = dataUrl.slice(comma + 1);
  const mime = header.match(/:(.*?);/)?.[1] || "audio/wav";
  const binary = atob(b64);
  const arr = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) arr[i] = binary.charCodeAt(i);
  return URL.createObjectURL(new Blob([arr], { type: mime }));
}

function playBlessedElement(src: string): Promise<boolean> {
  return new Promise((resolve) => {
    const el = getSpeechElement();
    let settled = false;
    const gen = ++domPlayGen;
    domSilentLoopRunning = false;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      el.onended = null;
      el.onerror = null;
      resolve(ok);
    };

    stopWebAudioSilentLoop();

    el.loop = false;
    el.volume = 1;
    el.onended = () => finish(true);
    el.onerror = (ev) => {
      console.warn("[speech] TTS element error:", ev);
      finish(false);
    };

    const tryPlay = () => {
      if (domPlayGen !== gen) return;
      void el.play().catch((err) => {
        if (domPlayGen !== gen) return;
        console.warn("[speech] TTS play rejected:", err);
        finish(false);
      });
    };

    el.src = src;
    if (el.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
      tryPlay();
    } else {
      el.addEventListener("canplaythrough", tryPlay, { once: true });
      el.addEventListener("error", () => finish(false), { once: true });
      el.load();
    }
  });
}

function playWebAudioBuffer(ctx: AudioContext, buffer: AudioBuffer): Promise<void> {
  return new Promise((resolve, reject) => {
    stopDomSilentLoop();
    stopWebAudioSilentLoop();
    const source = ctx.createBufferSource();
    activeTtsSource = source;
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.onended = () => {
      if (activeTtsSource === source) activeTtsSource = null;
      resolve();
    };
    try {
      source.start(0);
    } catch (err) {
      activeTtsSource = null;
      reject(err);
    }
  });
}

export async function playSpeechAudio(
  audioUrl: string | null | undefined,
  fallbackText: string,
): Promise<void> {
  const tag = "[speech]";
  try {
    if (!audioUrl?.trim()) {
      console.info(tag, "no audio URL, browser TTS");
      await speakWithBrowser(fallbackText);
      return;
    }

    if (blobUrlCache) {
      URL.revokeObjectURL(blobUrlCache);
      blobUrlCache = null;
    }

    const src = audioUrl.startsWith("data:")
      ? (blobUrlCache = dataUrlToBlobUrl(audioUrl))
      : audioUrl;

    const ctx = getContext();
    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        /* ignore */
      }
    }
    console.info(tag, "play start", { ctxState: ctx.state, srcKind: src.startsWith("blob:") ? "blob" : "url" });

    // Primary: Web Audio — graph stays running from blessSpeechAudioSync
    if (ctx.state === "running") {
      try {
        const response = await fetch(src);
        const arrayBuffer = await response.arrayBuffer();
        console.info(tag, "fetched bytes", arrayBuffer.byteLength);
        if (arrayBuffer.byteLength > 44) {
          const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
          console.info(tag, "decoded", { duration: audioBuffer.duration, sampleRate: audioBuffer.sampleRate });
          stopDomSilentLoop();
          stopWebAudioSilentLoop();
          await playWebAudioBuffer(ctx, audioBuffer);
          console.info(tag, "Web Audio playback done");
          return;
        }
      } catch (err) {
        console.warn(tag, "Web Audio path failed:", err);
      }
    }

    const domOk = await playBlessedElement(src);
    console.info(tag, "DOM playback", domOk ? "ok" : "failed");
    if (domOk) return;

    console.warn(tag, "using browser TTS fallback");
    await speakWithBrowser(fallbackText);
  } finally {
    endSpeechSession();
    if (blobUrlCache) {
      URL.revokeObjectURL(blobUrlCache);
      blobUrlCache = null;
    }
  }
}

export function speakWithBrowser(text: string): Promise<void> {
  return new Promise((resolve) => {
    const clean = text.trim();
    if (!clean || !window.speechSynthesis) {
      setTimeout(resolve, Math.min(4200, 1100 + clean.length * 32));
      return;
    }
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = /[\u0900-\u097F]/.test(clean) ? "hi-IN" : "en-IN";
    utter.rate = 0.95;
    utter.volume = 1;
    utter.onend = () => resolve();
    utter.onerror = () => resolve();
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utter);
  });
}

/** Light unlock on first gesture — does not touch DOM during an active speech session. */
export function installAudioUnlockListeners(): () => void {
  const handler = () => {
    if (speechSessionActive) return;
    const ctx = getContext();
    if (ctx.state === "suspended") void ctx.resume();
    playSilentWebAudioBuffer(ctx);
  };
  window.addEventListener("pointerdown", handler, { capture: true, passive: true });
  return () => window.removeEventListener("pointerdown", handler, { capture: true });
}

export function ensureSpeechElementMounted(): void {
  getSpeechElement();
  getSilentWavUrl();
}
