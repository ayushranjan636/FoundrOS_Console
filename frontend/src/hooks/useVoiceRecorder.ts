import { useCallback, useRef, useState } from "react";
import { blessSpeechAudioSync } from "../lib/audioUnlock";

/**
 * Records speech for AI STT. Pass an existing MediaStream (e.g. the WebRTC room
 * stream) so the mic stays shared with teammates — no second getUserMedia call.
 */
export function useVoiceRecorder() {
  const [recording, setRecording] = useState(false);
  const recRef = useRef<MediaRecorder | null>(null);
  const ownedStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const stopOwnedStream = useCallback(() => {
    ownedStreamRef.current?.getTracks().forEach((t) => t.stop());
    ownedStreamRef.current = null;
  }, []);

  const start = useCallback(async (sharedStream?: MediaStream | null): Promise<boolean> => {
    // Sync unlock — must run before any await while click gesture is valid
    blessSpeechAudioSync();
    try {
      let stream: MediaStream;
      if (sharedStream?.getAudioTracks().length) {
        stream = new MediaStream(sharedStream.getAudioTracks());
      } else {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        ownedStreamRef.current = stream;
      }

      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size) chunksRef.current.push(e.data);
      };
      recRef.current = rec;
      rec.start(250);
      setRecording(true);
      return true;
    } catch {
      return false;
    }
  }, []);

  const stop = useCallback((): Promise<Blob | null> => {
    // Re-bless on stop tap — second gesture keeps pipeline alive through fetch
    blessSpeechAudioSync();
    return new Promise((resolve) => {
      const rec = recRef.current;
      if (!rec || rec.state === "inactive") {
        stopOwnedStream();
        setRecording(false);
        resolve(null);
        return;
      }
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        stopOwnedStream();
        setRecording(false);
        recRef.current = null;
        resolve(blob.size ? blob : null);
      };
      rec.stop();
    });
  }, [stopOwnedStream]);

  return { recording, start, stop };
}
