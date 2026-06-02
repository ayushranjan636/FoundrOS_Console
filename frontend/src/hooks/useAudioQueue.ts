import { useCallback, useRef, useState } from "react";

export type SpeechClip = {
  id: string;
  name: string;
  text: string;
  audio: string | null;
};

/**
 * Plays a queue of voice clips one after another (real turn-taking) and lets the
 * caller interrupt instantly — e.g. when the founder taps the mic to barge in
 * while an AI is still speaking. `stop()` cancels the current clip and the rest
 * of the queue immediately.
 */
export function useAudioQueue() {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const tokenRef = useRef(0);
  const resolverRef = useRef<(() => void) | null>(null);

  const stop = useCallback(() => {
    tokenRef.current++;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = "";
      audioRef.current = null;
    }
    const resolve = resolverRef.current;
    resolverRef.current = null;
    resolve?.();
    setActiveId(null);
    setSpeaking(false);
  }, []);

  const play = useCallback(
    async (clips: SpeechClip[], onClipStart?: (clip: SpeechClip) => void) => {
      tokenRef.current++;
      const token = tokenRef.current;
      setSpeaking(true);
      for (const clip of clips) {
        if (token !== tokenRef.current) break;
        setActiveId(clip.id);
        onClipStart?.(clip);
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            resolverRef.current = null;
            if (audioRef.current) {
              audioRef.current.onended = null;
              audioRef.current.onerror = null;
            }
            resolve();
          };
          resolverRef.current = finish;
          if (!clip.audio) {
            // No TTS audio (e.g. Sarvam key missing) — pace the caption so it can still be read.
            setTimeout(finish, Math.min(4200, 1100 + clip.text.length * 32));
            return;
          }
          const audio = new Audio(clip.audio);
          audioRef.current = audio;
          audio.onended = finish;
          audio.onerror = finish;
          audio.play().catch(finish);
        });
        if (token !== tokenRef.current) break;
        await new Promise((r) => setTimeout(r, 160));
      }
      if (token === tokenRef.current) {
        setActiveId(null);
        setSpeaking(false);
      }
    },
    []
  );

  return { activeId, speaking, play, stop };
}
