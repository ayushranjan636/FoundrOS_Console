import { Link, useNavigate } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icons";
import { api } from "../api/client";
import ChatComposer, { type PendingAttachment } from "../components/ChatComposer";
import { ChatAttachments } from "../components/ChatAttachments";
import { useRealtime } from "../realtime/RealtimeProvider";
import { useToast } from "../components/Toast";
import { formatTimeIST } from "../lib/formatTime";

interface Employee {
  id: string;
  type?: "ai";
  name: string;
  role: string;
  department: string;
  avatar: string;
  provider: string;
  gender: string;
  isManager: boolean;
}

interface OrgMember {
  id: string;
  type: "user";
  name: string;
  email: string;
  role: string;
  handle: string;
  isYou: boolean;
}

const ACTIVITY_PREVIEW = 5;

export default function OfficePage() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [members, setMembers] = useState<OrgMember[]>([]);
  const { inviteCall } = useRealtime();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [activity, setActivity] = useState<any[]>([]);
  const [messages, setMessages] = useState<{ role: string; text: string; attachments?: PendingAttachment[] }[]>([
    { role: "bot", text: "Hi! I'm your AI manager. Tell me what you need and I'll coordinate the team." },
  ]);
  const [briefing, setBriefing] = useState<string>("");
  const [notifCount, setNotifCount] = useState(0);
  const [searchQ, setSearchQ] = useState("");
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const sinceRef = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<any>("/workspace/employees").then((d) => {
      setEmployees(d.employees || []);
      setMembers((d.members || []).filter((m: OrgMember) => !m.isYou));
    }).catch(() => {});
    api<any>("/workspace/briefing").then((d) => setBriefing(d.briefing)).catch(() => {});
    api<any>("/workspace/notifications").then((d) => setNotifCount(d.count || 0)).catch(() => {});
    api<any>("/workspace/chat/history").then((d) => {
      if (d.messages?.length) setMessages(d.messages);
      else setMessages([{ role: "bot", text: "Hi! I'm your AI manager. Tell me what you need and I'll coordinate the team." }]);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!searchQ.trim()) { setSearchResults([]); return; }
    const t = setTimeout(() => {
      api<any>(`/workspace/search?q=${encodeURIComponent(searchQ)}`).then((d) => setSearchResults(d.results || [])).catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [searchQ]);

  useEffect(() => {
    let stop = false;
    async function poll() {
      try {
        const d = await api<any>(`/workspace/activity?since=${sinceRef.current}`);
        if (d.items?.length) {
          sinceRef.current = d.items[d.items.length - 1].id;
          setActivity((prev) => [...d.items.reverse(), ...prev].slice(0, 20));
        }
      } catch { /* ignore */ }
      if (!stop) setTimeout(poll, 2000);
    }
    poll();
    return () => { stop = true; };
  }, []);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  function onTeamChatSent(userText: string, reply: string, attachments: PendingAttachment[]) {
    setMessages((m) => [
      ...m,
      { role: "user", text: userText, attachments: attachments.length ? attachments : undefined },
      { role: "bot", text: reply },
    ]);
  }

  const manager = employees.find((e) => e.isManager);

  function searchHref(r: { type: string; href?: string }) {
    return r.href || (r.type === "task" ? "/tasks" : r.type === "draft" ? "/drafts" : "/notifications");
  }

  return (
    <div className="office-layout">
      <section className="hero page-enter">
        <div className="hero-glow" aria-hidden="true" />
        <p className="text-label">Your AI Office</p>
        <h1 className="text-display" style={{ marginTop: 8 }}>Welcome back</h1>
        <p className="text-body" style={{ marginTop: 12, maxWidth: 520 }}>
          Your team is online and ready. Coordinate work, run meetings, and ship deliverables — all from one place.
        </p>
        <div className="hero-actions">
          <Link to="/meeting" className="btn"><Icon name="meeting" size={16} /> Start meeting</Link>
          <Link to="/tasks" className="btn btn-secondary"><Icon name="tasks" size={16} /> View tasks</Link>
          <Link to="/notifications" className="btn btn-secondary"><Icon name="drafts" size={16} /> Notifications{notifCount > 0 ? ` (${notifCount})` : ""}</Link>
        </div>
        <p className="text-caption hero-team-count">
          {employees.length + members.length + 1} team members online
        </p>
      </section>

      {briefing && (
        <div className="panel panel-shine panel-spaced briefing-card">
          <span className="lg-edge" aria-hidden="true" />
          <h3>Morning briefing</h3>
          <p className="briefing-text">{briefing}</p>
        </div>
      )}

      <div className="search-bar panel-spaced">
        <input className="lg-input" value={searchQ} onChange={(e) => setSearchQ(e.target.value)} placeholder="Search tasks, drafts, activity…" />
        {searchResults.length > 0 && (
          <div className="search-results panel">
            {searchResults.map((r, i) => (
              <button key={i} type="button" className="search-hit" onClick={() => { navigate(searchHref(r)); setSearchQ(""); setSearchResults([]); }}>
                <span className="text-label">{r.type}</span>
                <strong>{r.title}</strong>
                <span className="text-caption">{r.subtitle}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="panel panel-shine panel-spaced lg-card-elevated">
        <span className="lg-edge" aria-hidden="true" />
        <h3>The Team</h3>
        <p className="text-caption" style={{ marginBottom: 12 }}>
          {members.length > 0
            ? `${members.length} teammate${members.length === 1 ? "" : "s"} · ${employees.length} AI`
            : `${employees.length} AI teammates`}
        </p>
        <div className="team-grid stagger">
          {members.map((m) => (
            <div key={m.id} className="emp emp-clickable human">
              <span className="human-tag">Teammate</span>
              <span className="ava user-ava">{m.name[0]?.toUpperCase()}</span>
              <div className="name">{m.name}</div>
              <div className="role">{m.role}</div>
              <div className="emp-actions">
                <Link to={`/chat/u/${m.id}`} className="emp-action">
                  <Icon name="chat" size={15} /> Message
                </Link>
                <button
                  type="button"
                  className="emp-action call"
                  onClick={async () => {
                    try {
                      const res = await inviteCall(m.id, "direct");
                      toast(`Calling ${m.name}…`);
                      navigate(`/call/u/${m.id}?room=${res.roomId}&outgoing=${res.callId}`);
                    } catch (err: any) {
                      toast(err.message || "Call failed", "err");
                    }
                  }}
                >
                  <Icon name="phone" size={15} /> Call
                </button>
                <Link to={`/meeting?invite=${m.id}`} className="emp-action">
                  <Icon name="meeting" size={15} /> Meet
                </Link>
              </div>
            </div>
          ))}
          {employees.map((e) => (
            <div key={e.id} className="emp emp-clickable">
              {e.isManager && <span className="boss-tag">Manager</span>}
              <img className="ava" src={e.avatar} alt={e.name} />
              <div className="name">{e.name}</div>
              <div className="role">{e.role}</div>
              <div className="emp-actions">
                <Link to={`/chat/${e.id}`} className="emp-action"><Icon name="chat" size={15} /> Chat</Link>
                <Link to={`/call/${e.id}`} className="emp-action call"><Icon name="phone" size={15} /> Call</Link>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid office-grid">
        <div className="panel chat panel-shine lg-card-elevated">
          <span className="lg-edge" aria-hidden="true" />
          <h3>Chat with {manager?.name || "Manager"}</h3>
          <div className="messages">
            {messages.map((m, i) => (
              <div key={i} className={`msg ${m.role}`}>
                {m.role === "bot" && manager && <img className="mini-ava" src={manager.avatar} alt="" />}
                <div className="bubble">
                  {m.text && m.text !== "(attachment)" && <div>{m.text}</div>}
                  {m.attachments && <ChatAttachments attachments={m.attachments} />}
                </div>
              </div>
            ))}
            <div ref={endRef} />
          </div>
          <ChatComposer
            placeholder="Ask the team for work…"
            onSent={onTeamChatSent}
            onError={(msg) => setMessages((m) => [...m, { role: "bot", text: `Error: ${msg}` }])}
          />
        </div>
        <div className="panel panel-shine lg-card-elevated activity-panel">
          <span className="lg-edge" aria-hidden="true" />
          <div className="activity-panel-head">
            <h3>Live activity</h3>
            <Link to="/activity" className="activity-view-all">View all</Link>
          </div>
          <div className="feed activity-feed">
            {activity.length === 0 && <p className="empty">Activity will appear here as your team works.</p>}
            {activity.slice(0, ACTIVITY_PREVIEW).map((a) => (
              <div key={a.id} className={`event ${a.kind}`}>
                <span className="time">{formatTimeIST(a.ts)}</span>
                <span className="who">{a.actor}</span>
                <div className="body">{a.content.slice(0, 120)}{a.content.length > 120 ? "…" : ""}</div>
              </div>
            ))}
          </div>
          {activity.length > ACTIVITY_PREVIEW && (
            <Link to="/activity" className="activity-view-all activity-view-all-foot">View all activity →</Link>
          )}
        </div>
      </div>
    </div>
  );
}
