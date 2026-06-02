"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icons";

interface Employee {
  id: string;
  name: string;
  role: string;
  department: string;
  avatar: string;
  provider: string;
  isManager: boolean;
}

interface ChatMsg {
  role: "user" | "bot";
  text: string;
}

const PROVIDER_LABEL: Record<string, string> = {
  anthropic: "Claude",
  gemini: "Gemini",
  openai: "GPT",
};

export default function DirectChatPage() {
  const params = useParams();
  const router = useRouter();
  const employeeId = String(params.id);
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const msgEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/api/employees")
      .then((r) => r.json())
      .then((d) => {
        const emp = (d.employees || []).find((e: Employee) => e.id === employeeId);
        if (!emp) {
          router.replace("/");
          return;
        }
        setEmployee(emp);
        setMessages([
          {
            role: "bot",
            text: `Hi, I'm ${emp.name}, ${emp.role}. What can I help you with today?`,
          },
        ]);
      })
      .catch(() => router.replace("/"));
  }, [employeeId, router]);

  useEffect(() => {
    msgEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || sending || !employee) return;
    setMessages((m) => [...m, { role: "user", text }]);
    setInput("");
    setSending(true);
    try {
      const r = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, employeeId: employee.id }),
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

  if (!employee) {
    return <p className="empty">Loading chat…</p>;
  }

  return (
    <div>
      <div className="page-head chat-head">
        <div className="chat-head-left">
          <Link href="/" className="back-link">
            <Icon name="chevron-left" size={18} /> Office
          </Link>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="chat-head-ava" src={employee.avatar} alt={employee.name} />
          <div>
            <h2>{employee.name}</h2>
            <p>
              {employee.role} · {PROVIDER_LABEL[employee.provider] || employee.provider}
            </p>
          </div>
        </div>
        <Link href={`/call/${employee.id}`} className="btn call-btn">
          <Icon name="phone" size={16} /> Voice call
        </Link>
      </div>

      <div className="panel chat direct-chat">
        <div className="messages">
          {messages.map((m, i) => (
            <div key={i} className={`msg ${m.role}`}>
              {m.role === "bot" && (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="mini-ava" src={employee.avatar} alt={employee.name} />
              )}
              <div className="bubble">{m.text}</div>
            </div>
          ))}
          {sending && (
            <div className="msg bot">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="mini-ava" src={employee.avatar} alt={employee.name} />
              <div className="bubble typing">{employee.name} is typing…</div>
            </div>
          )}
          <div ref={msgEndRef} />
        </div>
        <form className="composer" onSubmit={send}>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={`Message ${employee.name}…`}
            disabled={sending}
          />
          <button className="btn" disabled={sending}>
            Send
          </button>
        </form>
      </div>
    </div>
  );
}
