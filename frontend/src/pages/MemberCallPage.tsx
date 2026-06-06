import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icons";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { useRealtime } from "../realtime/RealtimeProvider";
import { useRoomWebRTC } from "../hooks/useRoomWebRTC";
import RemoteMedia from "../components/RemoteMedia";
import { blessSpeechAudioSync } from "../lib/audioUnlock";

function fmt(seconds: number) {
  const m = Math.floor(seconds / 60).toString().padStart(2, "0");
  const s = Math.floor(seconds % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

export default function MemberCallPage() {
  const { userId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { joinRoom, leaveRoom, updateRoomMedia, endCall, onCallEvent } = useRealtime();

  const roomId = searchParams.get("room");
  const outgoingCallId = searchParams.get("outgoing");

  const [peer, setPeer] = useState<{ id: string; name: string } | null>(null);
  const [camOn, setCamOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [status, setStatus] = useState<"ringing" | "connected" | "ended">(outgoingCallId ? "ringing" : "connected");
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");

  const localVideoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const callIdRef = useRef(outgoingCallId);

  const { getRemoteStreams, roomParticipants, remoteVersion } = useRoomWebRTC(roomId, user?.id, localStream);

  useEffect(() => {
    if (!userId) return;
    api<any>("/workspace/employees").then((d) => {
      const m = (d.members || []).find((x: any) => x.id === userId);
      if (m) setPeer({ id: m.id, name: m.name });
    });
  }, [userId]);

  useEffect(() => {
    if (!roomId) {
      setError("Missing call room.");
      return;
    }
    blessSpeechAudioSync();
    let cancelled = false;

    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        setLocalStream(stream);
        if (localVideoRef.current) localVideoRef.current.srcObject = stream;
        await joinRoom(roomId, { camOn: true, micOn: true, title: "Direct call" });
        setStatus("connected");
      } catch {
        setError("Camera/mic access denied.");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [roomId, joinRoom]);

  useEffect(() => {
    const off = onCallEvent((type, payload) => {
      if (payload.roomId && payload.roomId !== roomId) return;
      if (type === "call.accepted") setStatus("connected");
      else if (type === "call.ended") {
        setStatus("ended");
        setTimeout(() => navigate("/"), 1200);
      }
    });
    return off;
  }, [onCallEvent, roomId, navigate]);

  useEffect(() => {
    if (status !== "connected") return;
    const iv = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(iv);
  }, [status]);

  async function hangUp() {
    if (callIdRef.current) await endCall(callIdRef.current).catch(() => {});
    if (roomId) await leaveRoom(roomId).catch(() => {});
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setLocalStream(null);
    navigate("/");
  }

  function toggleCam() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !roomId) return;
    track.enabled = !track.enabled;
    setCamOn(track.enabled);
    updateRoomMedia(roomId, track.enabled, micOn);
  }

  function toggleMic() {
    blessSpeechAudioSync();
    const track = streamRef.current?.getAudioTracks()[0];
    if (!track || !roomId) return;
    track.enabled = !track.enabled;
    setMicOn(track.enabled);
    updateRoomMedia(roomId, camOn, track.enabled);
  }

  if (!peer) return <p className="empty">Loading…</p>;

  const remoteLive = roomParticipants.some((p) => p.userId === peer.id);
  const remote = getRemoteStreams().get(peer.id);
  const peerState = roomParticipants.find((p) => p.userId === peer.id);
  const peerCamOn = peerState?.camOn ?? true;

  return (
    <div className="call-meet human-call page-enter">
      <div className="meet-top">
        <Link to="/" className="back-link"><Icon name="chevron-left" size={18} /> Office</Link>
        <span className="meet-title">
          {status === "ringing" ? `Calling ${peer.name}…` : `${peer.name} · ${fmt(elapsed)}`}
        </span>
        <span />
      </div>

      {error && <div className="banner">{error}</div>}

      <div className="human-call-stage">
        <div className={`m-tile human-live ${remoteLive ? "live" : ""}`} key={remoteVersion}>
          {remote && remoteLive ? (
            <RemoteMedia stream={remote} className="human-video" showVideo={peerCamOn} />
          ) : (
            <div className="m-avatar-fallback lg">{peer.name[0]?.toUpperCase()}</div>
          )}
          <div className="m-name">
            {peer.name}
            <span className="m-provider live-tag">{status === "ringing" ? "Ringing…" : remoteLive ? "Live" : "Connecting…"}</span>
          </div>
        </div>

        <div className={`m-tile you pip ${camOn ? "live" : ""}`}>
          <video ref={localVideoRef} autoPlay playsInline muted style={{ display: camOn ? "block" : "none" }} />
          {!camOn && <div className="m-avatar-fallback sm"><Icon name="user" size={24} /></div>}
          <div className="m-name">You</div>
        </div>
      </div>

      <div className="meet-bar">
        <div className="bar-left" />
        <div className="bar-center">
          <button type="button" className={`round ${micOn ? "active" : "off"}`} onClick={toggleMic} title="Microphone">
            <Icon name={micOn ? "mic" : "mic-off"} size={22} />
          </button>
          <button type="button" className={`round ${camOn ? "" : "off"}`} onClick={toggleCam} title="Camera">
            <Icon name={camOn ? "camera" : "camera-off"} size={22} />
          </button>
          <button type="button" className="round danger" onClick={hangUp} title="End call">
            <Icon name="phone" size={22} />
          </button>
        </div>
        <div className="bar-right" />
      </div>
    </div>
  );
}
