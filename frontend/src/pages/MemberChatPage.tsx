import { useEffect, useRef, useState } from "react";
import { Link, useParams, useNavigate } from "react-router-dom";
import { Icon } from "../components/Icons";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { useRealtime } from "../realtime/RealtimeProvider";
import { useToast } from "../components/Toast";

type DmMsg = { id: string; content: string; mine: boolean; ts: string };

export default function MemberChatPage() {
  const { userId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { inviteCall, onDmMessage } = useRealtime();
  const { toast } = useToast();
  const [peer, setPeer] = useState<{ id: string; name: string } | null>(null);
  const [messages, setMessages] = useState<DmMsg[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!userId) return;
    api<any>("/workspace/employees").then((d) => {
      const m = (d.members || []).find((x: any) => x.id === userId);
      if (m) setPeer({ id: m.id, name: m.name });
    });
    api<any>(`/realtime/dms/${userId}/messages`).then((d) => setMessages(d.messages || [])).catch(() => {});
  }, [userId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    if (!userId) return;
    return onDmMessage((payload) => {
      if (payload.fromUserId !== userId && payload.toUserId !== user?.id) return;
      if (payload.fromUserId === userId) {
        setMessages((m) => [
          ...m,
          {
            id: String(payload.id),
            content: String(payload.content),
            mine: false,
            ts: String(payload.ts || new Date().toISOString()),
          },
        ]);
      }
    });
  }, [userId, user?.id, onDmMessage]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim() || !userId || sending) return;
    const text = input.trim();
    setInput("");
    setSending(true);
    try {
      await api(`/realtime/dms/${userId}/messages`, { method: "POST", body: JSON.stringify({ message: text }) });
      setMessages((m) => [...m, { id: `local-${Date.now()}`, content: text, mine: true, ts: new Date().toISOString() }]);
    } finally {
      setSending(false);
    }
  }

  async function callPeer() {
    if (!userId || !peer) return;
    try {
      const res = await inviteCall(userId, "direct");
      toast(`Calling ${peer.name}…`);
      navigate(`/call/u/${userId}?room=${res.roomId}&outgoing=${res.callId}`);
    } catch (err: any) {
      toast(err.message || "Call failed", "err");
    }
  }

  if (!peer) return <p className="empty">Loading…</p>;

  return (
    <div>
      <div className="page-head chat-head">
        <div className="chat-head-left">
          <Link to="/" className="back-link"><Icon name="chevron-left" size={18} /> Office</Link>
          <span className="ava user-ava">{peer.name[0]?.toUpperCase()}</span>
          <div><h2>{peer.name}</h2><p>Teammate</p></div>
        </div>
        <button type="button" className="btn call-btn" onClick={callPeer}>
          <Icon name="phone" size={16} /> Call
        </button>
      </div>
      <div className="panel chat direct-chat panel-shine">
        <div className="messages">
          {messages.length === 0 && <p className="empty">Say hello to {peer.name}</p>}
          {messages.map((m) => (
            <div key={m.id} className={`msg ${m.mine ? "user" : "bot"}`}>
              <div className="bubble">{m.content}</div>
            </div>
          ))}
          <div ref={endRef} />
        </div>
        <form className="composer" onSubmit={send}>
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={`Message ${peer.name}…`} disabled={sending} />
          <button className="round active sm" type="submit" disabled={sending || !input.trim()}>
            <Icon name="send" size={18} />
          </button>
        </form>
      </div>
    </div>
  );
}
