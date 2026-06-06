import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { getToken } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { api } from "../api/client";

export type PresenceUser = {
  userId: string;
  name: string;
  status: string;
  roomId?: string | null;
  camOn?: boolean;
  micOn?: boolean;
};

export type RoomParticipant = {
  userId: string;
  name: string;
  camOn: boolean;
  micOn: boolean;
};

export type IncomingCall = {
  callId: string;
  fromUserId: string;
  fromName: string;
  roomId: string;
  kind: string;
};

export type RealtimeNotif = {
  id: string;
  kind: string;
  title: string;
  subtitle?: string;
  href: string;
};

type RealtimeContextValue = {
  connected: boolean;
  presence: PresenceUser[];
  roomParticipants: RoomParticipant[];
  incomingCall: IncomingCall | null;
  liveNotifications: RealtimeNotif[];
  joinRoom: (roomId: string, opts?: { title?: string; inviteUserIds?: string[]; camOn?: boolean; micOn?: boolean }) => Promise<void>;
  leaveRoom: (roomId: string) => Promise<void>;
  updateRoomMedia: (roomId: string, camOn: boolean, micOn: boolean) => void;
  inviteCall: (toUserId: string, kind?: string, roomId?: string) => Promise<{ callId: string; roomId: string }>;
  acceptCall: (callId: string) => Promise<string>;
  declineCall: (callId: string) => Promise<void>;
  endCall: (callId: string) => Promise<void>;
  sendRtc: (type: string, payload: Record<string, unknown>) => void;
  onRtc: (handler: (type: string, payload: Record<string, unknown>) => void) => () => void;
  onCallEvent: (handler: (type: string, payload: Record<string, unknown>) => void) => () => void;
  onDmMessage: (handler: (payload: Record<string, unknown>) => void) => () => void;
  clearIncomingCall: () => void;
  dismissNotif: (id: string) => void;
};

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const wsRef = useRef<WebSocket | null>(null);
  const rtcHandlers = useRef(new Set<(type: string, payload: Record<string, unknown>) => void>());
  const callHandlers = useRef(new Set<(type: string, payload: Record<string, unknown>) => void>());
  const dmHandlers = useRef(new Set<(payload: Record<string, unknown>) => void>());
  const [connected, setConnected] = useState(false);
  const [presence, setPresence] = useState<PresenceUser[]>([]);
  const [roomParticipants, setRoomParticipants] = useState<RoomParticipant[]>([]);
  const [incomingCall, setIncomingCall] = useState<IncomingCall | null>(null);
  const [liveNotifications, setLiveNotifications] = useState<RealtimeNotif[]>([]);
  const reconnectRef = useRef(0);

  const send = useCallback((type: string, payload: Record<string, unknown> = {}) => {
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type, payload }));
    }
  }, []);

  const sendRtc = useCallback((type: string, payload: Record<string, unknown>) => {
    send(type, payload);
  }, [send]);

  const onRtc = useCallback((handler: (type: string, payload: Record<string, unknown>) => void) => {
    rtcHandlers.current.add(handler);
    return () => { rtcHandlers.current.delete(handler); };
  }, []);

  const onCallEvent = useCallback((handler: (type: string, payload: Record<string, unknown>) => void) => {
    callHandlers.current.add(handler);
    return () => { callHandlers.current.delete(handler); };
  }, []);

  const onDmMessage = useCallback((handler: (payload: Record<string, unknown>) => void) => {
    dmHandlers.current.add(handler);
    return () => { dmHandlers.current.delete(handler); };
  }, []);

  useEffect(() => {
    if (!user) return;
    let stop = false;

    function connect() {
      const token = getToken();
      if (!token || stop) return;
      const proto = window.location.protocol === "https:" ? "wss" : "ws";
      const ws = new WebSocket(`${proto}://${window.location.host}/api/v1/ws?token=${encodeURIComponent(token)}`);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        reconnectRef.current = 0;
      };

      ws.onerror = () => {
        /* closed by onclose — avoid noisy console in some browsers */
      };

      ws.onclose = () => {
        setConnected(false);
        wsRef.current = null;
        if (!stop) {
          const delay = Math.min(10000, 1000 * (reconnectRef.current + 1));
          reconnectRef.current += 1;
          setTimeout(connect, delay);
        }
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          const type = msg.type as string;
          const payload = msg.payload || {};
          if (type === "presence.sync" || type === "presence.update") {
            setPresence(payload as PresenceUser[]);
          } else if (type === "room.state") {
            setRoomParticipants((payload.participants || []) as RoomParticipant[]);
          } else if (type === "call.incoming") {
            setIncomingCall(payload as IncomingCall);
          } else if (type === "call.accepted" || type === "call.ended") {
            callHandlers.current.forEach((h) => h(type, payload));
            if (type === "call.ended") {
              setIncomingCall((cur) => (cur?.callId === payload.callId ? null : cur));
            }
          } else if (type === "dm.message") {
            dmHandlers.current.forEach((h) => h(payload));
          } else if (type === "notification.new") {
            setLiveNotifications((n) => [payload as RealtimeNotif, ...n].slice(0, 8));
          } else if (type.startsWith("rtc.")) {
            rtcHandlers.current.forEach((h) => h(type, payload));
          }
        } catch {
          /* ignore */
        }
      };
    }

    connect();
    const ping = setInterval(() => send("ping", {}), 25000);
    return () => {
      stop = true;
      clearInterval(ping);
      wsRef.current?.close();
    };
  }, [user, send]);

  const joinRoom = useCallback(async (roomId: string, opts?: { title?: string; inviteUserIds?: string[]; camOn?: boolean; micOn?: boolean }) => {
    const res = await api<any>("/realtime/rooms/join", {
      method: "POST",
      body: JSON.stringify({
        roomId,
        title: opts?.title,
        inviteUserIds: opts?.inviteUserIds,
        camOn: opts?.camOn ?? false,
        micOn: opts?.micOn ?? false,
      }),
    });
    setRoomParticipants(res.participants || []);
  }, []);

  const leaveRoom = useCallback(async (roomId: string) => {
    await api("/realtime/rooms/leave", { method: "POST", body: JSON.stringify({ roomId }) });
    setRoomParticipants([]);
  }, []);

  const updateRoomMedia = useCallback((roomId: string, camOn: boolean, micOn: boolean) => {
    send("room.media", { roomId, camOn, micOn });
  }, [send]);

  const inviteCall = useCallback(async (toUserId: string, kind = "direct", roomId?: string) => {
    return api<any>("/realtime/calls/invite", {
      method: "POST",
      body: JSON.stringify({ toUserId, kind, roomId }),
    });
  }, []);

  const acceptCall = useCallback(async (callId: string) => {
    const res = await api<any>("/realtime/calls/accept", { method: "POST", body: JSON.stringify({ callId }) });
    setIncomingCall(null);
    return res.roomId as string;
  }, []);

  const declineCall = useCallback(async (callId: string) => {
    await api("/realtime/calls/decline", { method: "POST", body: JSON.stringify({ callId }) });
    setIncomingCall(null);
  }, []);

  const endCall = useCallback(async (callId: string) => {
    await api("/realtime/calls/end", { method: "POST", body: JSON.stringify({ callId }) });
    setIncomingCall(null);
  }, []);

  return (
    <RealtimeContext.Provider
      value={{
        connected,
        presence,
        roomParticipants,
        incomingCall,
        liveNotifications,
        joinRoom,
        leaveRoom,
        updateRoomMedia,
        inviteCall,
        acceptCall,
        declineCall,
        endCall,
        sendRtc,
        onRtc,
        onCallEvent,
        onDmMessage,
        clearIncomingCall: () => setIncomingCall(null),
        dismissNotif: (id) => setLiveNotifications((n) => n.filter((x) => x.id !== id)),
      }}
    >
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime() {
  const ctx = useContext(RealtimeContext);
  if (!ctx) throw new Error("useRealtime requires RealtimeProvider");
  return ctx;
}
