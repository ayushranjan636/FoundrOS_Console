import { useCallback, useEffect, useRef, useState } from "react";
import { blessSpeechAudioSync } from "../lib/audioUnlock";

const POLL_MS = 80;
const SPEECH_THRESHOLD = 0.028;
const BARGE_IN_THRESHOLD = 0.055;
const SPEECH_START_MS = 200;
const SILENCE_END_MS = 850;
const MIN_UTTERANCE_MS = 450;
const MIN_BLOB_BYTES = 1800;

type Options = {
  enabled: boolean;
  aiSpeaking: boolean;
  processing: boolean;
  onUtterance: (blob: Blob) => void | Promise<void>;
  onBargeIn?: () => void;
  /** Reuse meeting WebRTC mic — never open a separate getUserMedia or stop shared tracks */
  externalMic?: boolean;
  sharedStream?: MediaStream | null;
  micEnabled?: boolean;
};

function audioOnlyStream(stream: MediaStream): MediaStream {
  return new MediaStream(stream.getAudioTracks());
}

/** Always-on mic with voice-activity detection — sends audio when you pause speaking. */
export function useLiveVoiceCall({
  enabled,
  aiSpeaking,
  processing,
  onUtterance,
  onBargeIn,
  externalMic = false,
  sharedStream = null,
  micEnabled,
}: Options) {
  const ownsStream = !externalMic;
  const [micOn, setMicOn] = useState(true);
  const [connected, setConnected] = useState(false);
  const [userSpeaking, setUserSpeaking] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const pollRef = useRef<number | null>(null);
  const speechMsRef = useRef(0);
  const silenceMsRef = useRef(0);
  const recordingRef = useRef(false);
  const recordStartedAtRef = useRef(0);
  const micOnRef = useRef(true);
  const aiSpeakingRef = useRef(aiSpeaking);
  const processingRef = useRef(processing);
  const onUtteranceRef = useRef(onUtterance);
  const onBargeInRef = useRef(onBargeIn);
  const sendingRef = useRef(false);
  const isCapturingRef = useRef(false);

  const effectiveMicOn = micEnabled ?? micOn;
  micOnRef.current = effectiveMicOn;
  aiSpeakingRef.current = aiSpeaking;
  processingRef.current = processing;
  onUtteranceRef.current = onUtterance;
  onBargeInRef.current = onBargeIn;

  const cancelRecording = useCallback(() => {
    const rec = recorderRef.current;
    recorderRef.current = null;
    recordingRef.current = false;
    isCapturingRef.current = false;
    chunksRef.current = [];
    setUserSpeaking(false);
    if (!rec || rec.state === "inactive") return;
    rec.onstop = null;
    try {
      rec.stop();
    } catch {
      /* ignore */
    }
  }, []);

  const teardown = useCallback(
    (stopOwnedTracks: boolean) => {
      if (pollRef.current != null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
      cancelRecording();
      if (stopOwnedTracks) {
        streamRef.current?.getTracks().forEach((t) => t.stop());
      }
      streamRef.current = null;
      analyserRef.current = null;
      void audioCtxRef.current?.close().catch(() => {});
      audioCtxRef.current = null;
      setConnected(false);
    },
    [cancelRecording],
  );

  const stop = useCallback(() => teardown(ownsStream), [ownsStream, teardown]);

  const finishRecording = useCallback(async () => {
    const rec = recorderRef.current;
    if (!rec || rec.state === "inactive") return;

    const blob = await new Promise<Blob | null>((resolve) => {
      rec.onstop = () => {
        const b = new Blob(chunksRef.current, { type: "audio/webm" });
        chunksRef.current = [];
        resolve(b.size >= MIN_BLOB_BYTES ? b : null);
      };
      try {
        rec.stop();
      } catch {
        resolve(null);
      }
    });

    recorderRef.current = null;
    recordingRef.current = false;
    isCapturingRef.current = false;
    setUserSpeaking(false);

    if (!blob || sendingRef.current) return;
    const duration = Date.now() - recordStartedAtRef.current;
    if (duration < MIN_UTTERANCE_MS) return;

    if (aiSpeakingRef.current || processingRef.current) {
      onBargeInRef.current?.();
    }

    sendingRef.current = true;
    try {
      blessSpeechAudioSync();
      await onUtteranceRef.current(blob);
    } finally {
      sendingRef.current = false;
    }
  }, []);

  const startRecording = useCallback(() => {
    const stream = streamRef.current;
    if (!stream || recordingRef.current || !micOnRef.current) return;

    const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "";
    const rec = new MediaRecorder(audioOnlyStream(stream), mime ? { mimeType: mime } : undefined);
    chunksRef.current = [];
    rec.ondataavailable = (e) => {
      if (e.data.size) chunksRef.current.push(e.data);
    };
    recRefSafeStart(rec);
    recorderRef.current = rec;
    recordingRef.current = true;
    isCapturingRef.current = true;
    recordStartedAtRef.current = Date.now();
    setUserSpeaking(true);

    if (aiSpeakingRef.current) onBargeInRef.current?.();
  }, []);

  const pollVad = useCallback(() => {
    const analyser = analyserRef.current;
    if (!analyser || !micOnRef.current) return;

    const buf = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = (buf[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / buf.length);
    const threshold = aiSpeakingRef.current || processingRef.current ? BARGE_IN_THRESHOLD : SPEECH_THRESHOLD;
    const loud = rms > threshold;

    if (loud) {
      silenceMsRef.current = 0;
      speechMsRef.current += POLL_MS;
      if (!recordingRef.current && speechMsRef.current >= SPEECH_START_MS) {
        startRecording();
      }
    } else {
      speechMsRef.current = 0;
      if (recordingRef.current) {
        silenceMsRef.current += POLL_MS;
        if (silenceMsRef.current >= SILENCE_END_MS) {
          silenceMsRef.current = 0;
          void finishRecording();
        }
      }
    }
  }, [finishRecording, startRecording]);

  const attachAnalyser = useCallback(
    async (stream: MediaStream) => {
      if (!stream.getAudioTracks().length) return false;
      streamRef.current = stream;

      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      audioCtxRef.current = ctx;
      if (ctx.state === "suspended") await ctx.resume();

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);
      analyserRef.current = analyser;

      if (pollRef.current == null) {
        pollRef.current = window.setInterval(pollVad, POLL_MS);
      }
      setConnected(true);
      return true;
    },
    [pollVad],
  );

  useEffect(() => {
    if (!enabled) {
      teardown(ownsStream);
      return;
    }

    let cancelled = false;
    blessSpeechAudioSync();

    (async () => {
      try {
        if (externalMic) {
          if (!sharedStream?.getAudioTracks().length) {
            setConnected(false);
            return;
          }
          const ok = await attachAnalyser(sharedStream);
          if (!ok && !cancelled) setConnected(false);
          return;
        }

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const ok = await attachAnalyser(stream);
        if (!ok && !cancelled) setConnected(false);
      } catch {
        if (!cancelled) setConnected(false);
      }
    })();

    return () => {
      cancelled = true;
      teardown(ownsStream);
    };
  }, [enabled, externalMic, sharedStream, ownsStream, attachAnalyser, teardown]);

  useEffect(() => {
    if (micEnabled === false) {
      cancelRecording();
      speechMsRef.current = 0;
      silenceMsRef.current = 0;
    }
  }, [micEnabled, cancelRecording]);

  const toggleMic = useCallback(() => {
    if (externalMic) return;
    blessSpeechAudioSync();
    const track = streamRef.current?.getAudioTracks()[0];
    if (!track) return;
    const next = !track.enabled;
    track.enabled = next;
    micOnRef.current = next;
    setMicOn(next);
    if (!next) {
      cancelRecording();
      speechMsRef.current = 0;
      silenceMsRef.current = 0;
    }
  }, [externalMic, cancelRecording]);

  return {
    micOn: effectiveMicOn,
    connected,
    userSpeaking,
    toggleMic,
    stop,
    isCapturing: () => isCapturingRef.current || recordingRef.current,
  };
};

function recRefSafeStart(rec: MediaRecorder) {
  try {
    rec.start(120);
  } catch {
    /* ignore */
  }
}
