"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./components/Icons";

interface Employee {
  id: string;
  name: string;
  role: string;
  department: string;
  emoji: string;
  gender: "female" | "male";
  provider: "openai" | "anthropic" | "gemini";
  avatar: string;
  color: string;
  isManager: boolean;
}

const PROVIDER_LABEL: Record<string, string> = {
  anthropic: "Claude",
  gemini: "Gemini",
  openai: "GPT",
};

interface ActivityItem {
  id: number;
  ts: string;
  kind: string;
  actor: string;
  target?: string;
  content: string;
}

interface ChatMsg {
  role: "user" | "bot";
  text: string;
}

export default function OfficePage() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [activeNames, setActiveNames] = useState<Set<string>>(new Set());
  const [messages, setMessages] = useState<ChatMsg[]>([
    {
      role: "bot",
      text: "Hi founder! I'm Maya, your Chief of Staff. Tell me what you need — social posts, school outreach, marketing, sales — and I'll get the team on it.",
    },
  ]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const sinceRef = useRef(0);
  const msgEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/api/employees")
      .then((r) => r.json())
      .then((d) => setEmployees(d.employees))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let stop = false;
    async function poll() {
      try {
        const r = await fetch(`/api/activity?since=${sinceRef.current}`);
        const d = await r.json();
        if (d.items?.length) {
          sinceRef.current = d.items[d.items.length - 1].id;
          setActivity((prev) => [...d.items.reverse(), ...prev].slice(0, 60));
          const names = d.items.map((i: ActivityItem) => i.target || i.actor);
          setActiveNames(new Set(names));
          setTimeout(() => setActiveNames(new Set()), 2000);
        }
      } catch {
        /* ignore */
      }
      if (!stop) setTimeout(poll, 1500);
    }
    poll();
    return () => {
      stop = true;
    };
  }, []);

  useEffect(() => {
    msgEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const employeeByName = (name?: string) =>
    employees.find((e) => e.name === name);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || sending) return;
    setMessages((m) => [...m, { role: "user", text }]);
    setInput("");
    setSending(true);
    try {
      const r = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
      });
      const d = await r.json();
      setMessages((m) => [
        ...m,
        { role: "bot", text: d.reply || `Error: ${d.error || "Something went wrong."}` },
      ]);
    } catch (err: any) {
      setMessages((m) => [...m, { role: "bot", text: `Error: ${err.message}` }]);
    } finally {
      setSending(false);
    }
  }

  const maya = employees.find((e) => e.isManager);

  return (
    <div>
      <div className="page-head">
        <h2>Welcome back</h2>
        <p>Your AI team is in the office and ready to work.</p>
      </div>

      <div className="panel" style={{ marginBottom: 18 }}>
        <h3>The Team · click to chat or call</h3>
        <div className="team-grid">
          {employees.map((e) => (
            <div
              key={e.id}
              className={`emp emp-clickable ${activeNames.has(e.name) ? "active" : ""}`}
            >
              {e.isManager && <span className="boss-tag">Manager</span>}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="ava" src={e.avatar} alt={e.name} />
              <div className="name">{e.name}</div>
              <div className="role">{e.role}</div>
              <div className="tags">
                <span className="dept">{e.department}</span>
                <span className={`gender-tag ${e.gender}`}>
                  {e.gender === "female" ? "Female" : "Male"}
                </span>
                <span className={`brain-tag ${e.provider}`}>{PROVIDER_LABEL[e.provider]}</span>
              </div>
              <div className="emp-actions">
                <Link href={`/chat/${e.id}`} className="emp-action" title={`Chat with ${e.name}`}>
                  <Icon name="chat" size={15} /> Chat
                </Link>
                <Link href={`/call/${e.id}`} className="emp-action call" title={`Call ${e.name}`}>
                  <Icon name="phone" size={15} /> Call
                </Link>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "1fr 360px" }}>
        <div className="panel chat">
          <h3>Chat with {maya?.name || "Maya"} (Manager)</h3>
          <div className="messages">
            {messages.map((m, i) => (
              <div key={i} className={`msg ${m.role}`}>
                {m.role === "bot" && maya && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="mini-ava" src={maya.avatar} alt="Maya" />
                )}
                <div className="bubble">{m.text}</div>
              </div>
            ))}
            {sending && (
              <div className="msg bot">
                {maya && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="mini-ava" src={maya.avatar} alt="Maya" />
                )}
                <div className="bubble typing">Maya is briefing the team…</div>
              </div>
            )}
            <div ref={msgEndRef} />
          </div>
          <form className="composer" onSubmit={send}>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="e.g. Draft 3 Instagram posts and an outreach email to local schools"
              disabled={sending}
            />
            <button className="btn" disabled={sending}>
              Send
            </button>
          </form>
        </div>

        <div className="panel">
          <h3>Live activity</h3>
          <div className="feed">
            {activity.length === 0 && (
              <p className="empty">No activity yet. Give Maya a task!</p>
            )}
            {activity.map((a) => {
              const emp = employeeByName(a.actor);
              return (
                <div key={a.id} className={`event ${a.kind}`}>
                  <span className="time">
                    {new Date(a.ts).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  <span className="who">{a.actor}</span>
                  {a.target && (
                    <>
                      <span className="arrow">→</span>
                      <span className="who">{a.target}</span>
                    </>
                  )}
                  <div className="body">
                    {a.content.length > 220
                      ? a.content.slice(0, 220) + "…"
                      : a.content}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
