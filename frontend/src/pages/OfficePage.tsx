import { Link, useNavigate } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icons";
import { api } from "../api/client";
import ChatComposer, { type PendingAttachment } from "../components/ChatComposer";
import { ChatAttachments } from "../components/ChatAttachments";

interface Employee {
  id: string;
  name: string;
  role: string;
  department: string;
  avatar: string;
  provider: string;
  gender: string;
  isManager: boolean;
}

const ACTIVITY_PREVIEW = 5;

export default function OfficePage() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [activity, setActivity] = useState<any[]>([]);
  const [status, setStatus] = useState<{ aiReady: boolean; voiceReady: boolean; model: string } | null>(null);
  const [messages, setMessages] = useState<{ role: string; text: string; attachments?: PendingAttachment[] }[]>([
    { role: "bot", text: "Hi! I'm your AI manager. Tell me what you need and I'll coordinate the team." },
  ]);
  const [briefing, setBriefing] = useState<string>("");
  const [inboxCount, setInboxCount] = useState(0);
  const [searchQ, setSearchQ] = useState("");
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const sinceRef = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<any>("/workspace/employees").then((d) => setEmployees(d.employees)).catch(() => {});
    api<any>("/workspace/status").then(setStatus).catch(() => {});
    api<any>("/workspace/briefing").then((d) => setBriefing(d.briefing)).catch(() => {});
    api<any>("/workspace/inbox").then((d) => setInboxCount(d.count || 0)).catch(() => {});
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
  const navigate = useNavigate();

  function searchHref(r: { type: string; href?: string }) {
    return r.href || (r.type === "task" ? "/tasks" : r.type === "draft" ? "/inbox" : "/");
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
          <Link to="/inbox" className="btn btn-secondary"><Icon name="drafts" size={16} /> Inbox{inboxCount > 0 ? ` (${inboxCount})` : ""}</Link>
        </div>
        <div className="hero-stat-row">
          <span className="hero-stat">
            <span className={`dot ${status?.aiReady ? "" : "off"}`} />
            {status?.aiReady ? status.model : "Connect API keys"}
          </span>
          <span className="hero-stat">
            <span className={`dot ${status?.voiceReady ? "" : "off"}`} />
            {status?.voiceReady ? "Voice ready" : "Voice pending"}
          </span>
          <span className="hero-stat">{employees.length} team members</span>
        </div>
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
        <div className="team-grid stagger">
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
            <Link to="/analytics" className="activity-view-all">View all</Link>
          </div>
          <div className="feed activity-feed">
            {activity.length === 0 && <p className="empty">Activity will appear here as your team works.</p>}
            {activity.slice(0, ACTIVITY_PREVIEW).map((a) => (
              <div key={a.id} className={`event ${a.kind}`}>
                <span className="time">{new Date(a.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                <span className="who">{a.actor}</span>
                <div className="body">{a.content.slice(0, 120)}{a.content.length > 120 ? "…" : ""}</div>
              </div>
            ))}
          </div>
          {activity.length > ACTIVITY_PREVIEW && (
            <Link to="/analytics" className="activity-view-all activity-view-all-foot">View all activity →</Link>
          )}
        </div>
      </div>
    </div>
  );
}
