import { useEffect, useRef } from "react";
import { blessSpeechAudioSync } from "../lib/audioUnlock";

/** Plays a remote WebRTC MediaStream (video + real-time audio). */
export default function RemoteMedia({
  stream,
  className,
  showVideo = true,
}: {
  stream: MediaStream;
  className?: string;
  showVideo?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    blessSpeechAudioSync();
    const video = videoRef.current;
    const audio = audioRef.current;
    if (video) {
      video.srcObject = stream;
      video.play().catch(() => {});
    }
    if (audio) {
      audio.srcObject = stream;
      audio.volume = 1;
      audio.play().catch(() => {});
    }
    return () => {
      if (video) video.srcObject = null;
      if (audio) audio.srcObject = null;
    };
  }, [stream]);

  return (
    <>
      {showVideo && <video ref={videoRef} autoPlay playsInline className={className} />}
      <audio ref={audioRef} autoPlay playsInline />
    </>
  );
}
