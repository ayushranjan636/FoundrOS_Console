import { useCallback, useRef, useState } from "react";
import { blessSpeechAudioSync, playSpeechAudio, stopSpeechPlayback } from "../lib/audioUnlock";

export type SpeechClip = {
  id: string;
  name: string;
  text: string;
  audio: string | null;
};

export function useAudioQueue() {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const tokenRef = useRef(0);

  const stop = useCallback(() => {
    tokenRef.current++;
    stopSpeechPlayback();
    setActiveId(null);
    setSpeaking(false);
  }, []);

  const play = useCallback(
    async (clips: SpeechClip[], onClipStart?: (clip: SpeechClip) => void) => {
      blessSpeechAudioSync();
      tokenRef.current++;
      const token = tokenRef.current;
      setSpeaking(true);

      for (const clip of clips) {
        if (token !== tokenRef.current) break;
        setActiveId(clip.id);
        onClipStart?.(clip);

        try {
          await playSpeechAudio(clip.audio, clip.text);
        } catch (err) {
          console.warn("[speech] clip failed:", clip.name, err);
        }

        if (token !== tokenRef.current) break;
        await new Promise((r) => setTimeout(r, 100));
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
