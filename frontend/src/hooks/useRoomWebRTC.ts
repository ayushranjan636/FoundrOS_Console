import { useEffect, useRef, useState } from "react";
import { useRealtime } from "../realtime/RealtimeProvider";

const ICE: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

/** WebRTC mesh for human participants — video + real-time voice. */
export function useRoomWebRTC(
  roomId: string | null,
  localUserId: string | undefined,
  localStream: MediaStream | null,
) {
  const { onRtc, sendRtc, roomParticipants } = useRealtime();
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const remoteStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const makingOfferRef = useRef<Set<string>>(new Set());
  const [remoteVersion, setRemoteVersion] = useState(0);

  function bumpRemote() {
    setRemoteVersion((n) => n + 1);
  }

  function getRemoteStreams() {
    return remoteStreamsRef.current;
  }

  function syncLocalTracks(pc: RTCPeerConnection) {
    if (!localStream) return;
    const senders = pc.getSenders();
    for (const track of localStream.getTracks()) {
      const existing = senders.find((s) => s.track?.kind === track.kind);
      if (existing) {
        if (existing.track?.id !== track.id) existing.replaceTrack(track);
      } else {
        pc.addTrack(track, localStream);
      }
    }
  }

  async function makeOffer(userId: string) {
    if (!roomId || !localUserId || makingOfferRef.current.has(userId)) return;
    if (localUserId >= userId) return;
    makingOfferRef.current.add(userId);

    try {
      const pc = ensurePeer(userId);
      syncLocalTracks(pc);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendRtc("rtc.offer", { roomId, toUserId: userId, sdp: pc.localDescription });
    } finally {
      makingOfferRef.current.delete(userId);
    }
  }

  function ensurePeer(userId: string) {
    let pc = peersRef.current.get(userId);
    if (pc) return pc;

    pc = new RTCPeerConnection({ iceServers: ICE });
    peersRef.current.set(userId, pc);
    syncLocalTracks(pc);

    pc.onicecandidate = (ev) => {
      if (ev.candidate && roomId) {
        sendRtc("rtc.ice", { roomId, toUserId: userId, candidate: ev.candidate });
      }
    };

    pc.ontrack = (ev) => {
      const stream = ev.streams[0] || new MediaStream([ev.track]);
      remoteStreamsRef.current.set(userId, stream);
      bumpRemote();
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") {
        pc.restartIce();
      }
    };

    return pc;
  }

  useEffect(() => {
    if (!roomId || !localUserId) return;

    const cleanup = onRtc(async (type, payload) => {
      if (payload.roomId !== roomId) return;
      const from = payload.fromUserId as string;
      if (!from || from === localUserId) return;

      if (type === "rtc.offer") {
        const pc = ensurePeer(from);
        syncLocalTracks(pc);
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp as RTCSessionDescriptionInit));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendRtc("rtc.answer", { roomId, toUserId: from, sdp: pc.localDescription });
      } else if (type === "rtc.answer") {
        const pc = peersRef.current.get(from);
        if (pc && !pc.currentRemoteDescription) {
          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp as RTCSessionDescriptionInit));
        }
      } else if (type === "rtc.ice") {
        const pc = peersRef.current.get(from);
        if (pc && payload.candidate) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(payload.candidate as RTCIceCandidateInit));
          } catch {
            /* ignore duplicate ICE */
          }
        }
      }
    });

    return () => {
      cleanup();
      peersRef.current.forEach((pc) => pc.close());
      peersRef.current.clear();
      remoteStreamsRef.current.clear();
      makingOfferRef.current.clear();
    };
  }, [roomId, localUserId, onRtc, sendRtc]);

  // Attach local tracks + initiate offers when stream or participants change.
  useEffect(() => {
    if (!roomId || !localUserId || !localStream) return;

    peersRef.current.forEach((pc) => syncLocalTracks(pc));

    roomParticipants
      .filter((p) => p.userId !== localUserId)
      .forEach((p) => {
        ensurePeer(p.userId);
        void makeOffer(p.userId);
      });
  }, [roomId, localUserId, localStream, roomParticipants, remoteVersion]);

  return { getRemoteStreams, roomParticipants, remoteVersion };
}
