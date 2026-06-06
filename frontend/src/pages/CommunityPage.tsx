import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Icon } from "../components/Icons";
import SendButton from "../components/SendButton";
import RichMessage from "../components/RichMessage";
import { formatTimeIST } from "../lib/formatTime";
import { api, getToken, readJsonResponse } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { useToast } from "../components/Toast";
import { ChatAttachments } from "../components/ChatAttachments";
import type { PendingAttachment } from "../components/ChatComposer";

type Participant = {
  id: string;
  type: "user" | "ai";
  name: string;
  handle: string;
  role: string;
  avatar?: string;
  color?: string;
  isManager?: boolean;
};

type CommMsg = {
  id: string;
  authorType: string;
  authorId: string;
  authorName: string;
  authorAvatar?: string;
  content: string;
  mentions?: { type: string; id: string; name: string }[];
  attachments?: PendingAttachment[];
  ts: string;
};

function renderContent(text: string) {
  return <RichMessage text={text} />;
}

const AGENT_NAMES: Record<string, string> = { veer: "Veer", tara: "Tara", kabir: "Kabir", riya: "Riya", maya: "Maya" };

export default function CommunityPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [messages, setMessages] = useState<CommMsg[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [pending, setPending] = useState<PendingAttachment[]>([]);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionFilter, setMentionFilter] = useState("");
  const [mentionIdx, setMentionIdx] = useState(0);
  const [workingAgents, setWorkingAgents] = useState<string[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastIdRef = useRef<string | null>(null);

  useEffect(() => {
    Promise.all([
      api<any>("/workspace/community/participants"),
      api<any>("/workspace/community/messages"),
    ]).then(([p, m]) => {
      setParticipants(p.participants || []);
      const msgs = m.messages || [];
      setMessages(msgs);
      if (msgs.length) lastIdRef.current = msgs[msgs.length - 1].id;
      const mention = searchParams.get("mention");
      if (mention) {
        setInput((prev) => (prev ? prev : `@${mention} `));
        const next = new URLSearchParams(searchParams);
        next.delete("mention");
        setSearchParams(next, { replace: true });
        requestAnimationFrame(() => inputRef.current?.focus());
      }
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const ms = workingAgents.length > 0 ? 3000 : 5000;
    const iv = setInterval(() => {
      const after = lastIdRef.current;
      if (!after) return;
      api<any>(`/workspace/community/messages?after=${after}`)
        .then((d) => {
          if (d.workingAgents?.length) {
            setWorkingAgents(d.workingAgents);
          }
          if (d.messages?.length) {
            setMessages((prev) => [...prev, ...d.messages]);
            lastIdRef.current = d.messages[d.messages.length - 1].id;
            setWorkingAgents((prev) =>
              prev.filter((id) => {
                const done = d.messages.some(
                  (m: CommMsg) =>
                    m.authorId === id &&
                    (m.content.includes("Done,") || m.content.includes("I'm done") || m.content.includes("draft #"))
                );
                return !done;
              })
            );
          }
        })
        .catch(() => {});
    }, ms);
    return () => clearInterval(iv);
  }, [workingAgents.length]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const mentionCandidates = [
    { id: "everyone", type: "ai" as const, name: "everyone", handle: "everyone", role: "Notify all" },
    ...participants.filter((p) =>
      !mentionFilter || p.name.toLowerCase().includes(mentionFilter.toLowerCase()) || p.handle.includes(mentionFilter.toLowerCase())
    ),
  ].slice(0, 8);

  function onInputChange(val: string) {
    setInput(val);
    const match = val.slice(0, inputRef.current?.selectionStart || val.length).match(/@([\w.-]*)$/);
    if (match) {
      setMentionOpen(true);
      setMentionFilter(match[1]);
      setMentionIdx(0);
    } else {
      setMentionOpen(false);
    }
  }

  function insertMention(p: { name: string; handle?: string }) {
    const el = inputRef.current;
    const pos = el?.selectionStart || input.length;
    const before = input.slice(0, pos).replace(/@([\w.-]*)$/, "");
    const after = input.slice(pos);
    const tag = `@${p.handle || p.name.split(" ")[0]} `;
    setInput(before + tag + after);
    setMentionOpen(false);
    el?.focus();
  }

  async function uploadFile(file: File) {
    const fd = new FormData();
    fd.append("file", file);
    const token = getToken();
    const res = await fetch("/api/v1/workspace/chat/attachments", {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: fd,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Upload failed");
    const item: PendingAttachment = { ...data };
    if (data.isImage) item.preview = URL.createObjectURL(file);
    setPending((p) => [...p, item]);
  }

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    if (sending || (!input.trim() && !pending.length)) return;
    setSending(true);
    const text = input.trim();
    setInput("");
    setMentionOpen(false);
    const sentAtt = [...pending];
    setPending([]);

    const fd = new FormData();
    if (text) fd.append("message", text);
    if (sentAtt.length) fd.append("attachmentIds", JSON.stringify(sentAtt.map((a) => a.id)));

    try {
      const token = getToken();
      const res = await fetch("/api/v1/workspace/community/messages", {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const data = await readJsonResponse(res) as {
        detail?: string;
        message?: CommMsg;
        replies?: CommMsg[];
        tasksCreated?: unknown[];
        workingAgents?: string[];
      };
      if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Send failed");
      const newMsgs = [data.message, ...(data.replies || [])].filter(Boolean) as CommMsg[];
      setMessages((prev) => [...prev, ...newMsgs.map((m: CommMsg, i: number) =>
        i === 0 && sentAtt.length ? { ...m, attachments: sentAtt } : m
      )]);
      if (newMsgs.length) lastIdRef.current = newMsgs[newMsgs.length - 1].id;
      if (data.workingAgents?.length) {
        setWorkingAgents((prev) => [...new Set([...prev, ...data.workingAgents!])]);
      }
      if (data.tasksCreated?.length) toast(`${data.tasksCreated.length} task(s) created from discussion`);
    } catch (err: any) {
      setInput(text);
      setPending(sentAtt);
      toast(err.message, "err");
    } finally {
      setSending(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (mentionOpen && mentionCandidates.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setMentionIdx((i) => (i + 1) % mentionCandidates.length); }
      if (e.key === "ArrowUp") { e.preventDefault(); setMentionIdx((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length); }
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); insertMention(mentionCandidates[mentionIdx]); return; }
      if (e.key === "Escape") { setMentionOpen(false); return; }
    }
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  }

  const aiCount = participants.filter((p) => p.type === "ai").length;
  const userCount = participants.filter((p) => p.type === "user").length;

  return (
    <div className="community-page">
      <div className="page-head">
        <p className="text-label">Team space</p>
        <h2 className="text-headline" style={{ marginTop: 8 }}>Community</h2>
        <p className="text-body" style={{ marginTop: 8, maxWidth: 560 }}>
          Group chat with your whole team — tag anyone with @name or @everyone to bring them into the conversation.
        </p>
      </div>

      <div className="community-layout panel panel-shine voice-mobile">
        <aside className="community-sidebar">
          <h4>Online — {participants.length}</h4>
          <p className="text-caption">{userCount} people · {aiCount} AI teammates</p>
          <div className="community-roster">
            {participants.map((p) => (
              <button
                key={`${p.type}-${p.id}`}
                type="button"
                className="roster-item"
                onClick={() => insertMention(p)}
                title={`Tag @${p.handle || p.name.split(" ")[0]}`}
              >
                {p.avatar ? (
                  <img src={p.avatar} alt="" className="roster-ava" />
                ) : (
                  <span className="roster-ava user-ava">{p.name[0]}</span>
                )}
                <div className="roster-info">
                  <strong>{p.name}</strong>
                  <span className="text-caption">{p.role}{p.isManager ? " · Lead" : ""}</span>
                </div>
                <span className={`roster-badge ${p.type}`}>
                  {p.type === "ai" ? "AI" : p.id === user?.id ? "You" : "Member"}
                </span>
              </button>
            ))}
          </div>
          <div className="community-hints">
            <p className="text-caption"><strong>Tips</strong></p>
            <p className="text-caption">@everyone — all AI teammates reply</p>
            <p className="text-caption">@Maya — tag by first name</p>
            <p className="text-caption">Shift+Enter — new line</p>
          </div>
        </aside>

        <div className="community-main">
          <div className="community-channel-bar">
            <Icon name="community" size={18} />
            <strong># general</strong>
            <span className="text-caption">Everyone participates</span>
          </div>

          <div className="community-feed">
            {workingAgents.length > 0 && (
              <div className="agent-working-banner">
                {workingAgents.map((id) => (
                  <span key={id} className="working-pill">
                    <span className="working-dot" />
                    {AGENT_NAMES[id] || id} is working…
                  </span>
                ))}
              </div>
            )}
            {messages.length === 0 && (
              <div className="community-welcome">
                <p>Welcome to Community! Say hello and @everyone to kick off a team discussion.</p>
              </div>
            )}
            {messages.map((m) => (
              <div key={m.id} className={`comm-msg ${m.authorType} ${m.authorId === user?.id ? "mine" : ""}`}>
                {m.authorAvatar ? (
                  <img src={m.authorAvatar} alt="" className="comm-ava" />
                ) : (
                  <span className="comm-ava user-ava">{m.authorName[0]}</span>
                )}
                <div className="comm-body">
                  <div className="comm-meta">
                    <strong>{m.authorName}</strong>
                    {m.authorType === "ai" && <span className="ai-pill">AI</span>}
                    <span className="text-caption">{formatTimeIST(m.ts)}</span>
                  </div>
                  <div className="comm-text">{renderContent(m.content)}</div>
                  {m.attachments && <ChatAttachments attachments={m.attachments} />}
                </div>
              </div>
            ))}
            <div ref={endRef} />
          </div>

          {pending.length > 0 && (
            <div className="composer-pending">
              {pending.map((p) => (
                <div key={p.id} className="pending-att">
                  {p.preview ? <img src={p.preview} alt="" className="pending-thumb" /> : <span className="pending-name">{p.filename}</span>}
                  <button type="button" className="pending-rm" onClick={() => setPending((x) => x.filter((a) => a.id !== p.id))}>×</button>
                </div>
              ))}
            </div>
          )}

          <form className="community-composer" onSubmit={send}>
            {mentionOpen && mentionCandidates.length > 0 && (
              <div className="mention-menu">
                {mentionCandidates.map((p, i) => (
                  <button
                    key={`${p.type}-${p.id}`}
                    type="button"
                    className={`mention-opt ${i === mentionIdx ? "active" : ""}`}
                    onMouseDown={(e) => { e.preventDefault(); insertMention(p); }}
                  >
                    {p.avatar ? <img src={p.avatar} alt="" /> : <span className="user-ava sm">{p.name[0]}</span>}
                    <span>@{p.handle || p.name.split(" ")[0]}</span>
                    <span className="text-caption">{p.role}</span>
                  </button>
                ))}
              </div>
            )}
            <button type="button" className="attach-btn" onClick={() => fileRef.current?.click()} disabled={sending}>
              <Icon name="attach" size={20} />
            </button>
            <input ref={fileRef} type="file" hidden multiple accept="image/*,.pdf,.txt,.md,.doc,.docx" onChange={(e) => {
              Array.from(e.target.files || []).forEach((f) => uploadFile(f).catch((err) => toast(err.message, "err")));
              e.target.value = "";
            }} />
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => onInputChange(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder="Message #general — use @ to tag teammates…"
              rows={1}
              disabled={sending}
            />
            <SendButton disabled={sending} loading={sending} />
          </form>
        </div>
      </div>
    </div>
  );
}
