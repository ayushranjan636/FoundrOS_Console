import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Icon } from "./Icons";
import { useRealtime } from "../realtime/RealtimeProvider";
import { blessSpeechAudioSync } from "../lib/audioUnlock";

const RING =
  "data:audio/wav;base64,UklGRnoGAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQoGAACAgICAgICAgICAgICAgICAgP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A////AP///wD///8A";

export default function IncomingCallOverlay() {
  const { incomingCall, acceptCall, declineCall } = useRealtime();
  const navigate = useNavigate();
  const ringRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!incomingCall) {
      ringRef.current?.pause();
      return;
    }
    blessSpeechAudioSync();
    const audio = new Audio(RING);
    audio.loop = true;
    audio.volume = 0.45;
    ringRef.current = audio;
    audio.play().catch(() => {});
    return () => {
      audio.pause();
      ringRef.current = null;
    };
  }, [incomingCall]);

  if (!incomingCall) return null;

  async function accept() {
    ringRef.current?.pause();
    const roomId = await acceptCall(incomingCall!.callId);
    if (incomingCall!.kind === "direct") {
      navigate(`/call/u/${incomingCall!.fromUserId}?room=${roomId}`);
    } else {
      navigate(`/meeting?room=${roomId}`);
    }
  }

  async function decline() {
    ringRef.current?.pause();
    await declineCall(incomingCall!.callId);
  }

  return (
    <div className="incoming-call-overlay">
      <div className="incoming-call-card panel panel-shine">
        <div className="incoming-call-pulse" />
        <p className="text-label">{incomingCall.kind === "direct" ? "Incoming call" : "Meeting invite"}</p>
        <h2>{incomingCall.fromName}</h2>
        <p className="text-body">wants to connect with you</p>
        <div className="incoming-call-actions">
          <button type="button" className="btn btn-secondary" onClick={decline}>
            <Icon name="close" size={18} /> Decline
          </button>
          <button type="button" className="btn" onClick={accept}>
            <Icon name="phone" size={18} /> Accept
          </button>
        </div>
      </div>
    </div>
  );
}
