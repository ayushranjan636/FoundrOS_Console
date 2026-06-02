import { Link, useParams } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icons";
import { api } from "../api/client";
import ChatComposer, { type PendingAttachment } from "../components/ChatComposer";
import { ChatAttachments } from "../components/ChatAttachments";

type ChatMsg = { role: string; text: string; attachments?: PendingAttachment[] };

export default function ChatPage() {
  const { id } = useParams();
  const [employee, setEmployee] = useState<any>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!id) return;
    Promise.all([
      api<any>("/workspace/employees"),
      api<any>(`/workspace/chat/history?employeeId=${id}`),
    ]).then(([empData, histData]) => {
      const emp = empData.employees.find((e: any) => e.id === id);
      setEmployee(emp);
      if (histData.messages?.length) {
        setMessages(histData.messages);
      } else if (emp) {
        setMessages([{ role: "bot", text: `Hi, I'm ${emp.name}. How can I help?` }]);
      }
    }).catch(() => {});
  }, [id]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  function onSent(userText: string, reply: string, attachments: PendingAttachment[]) {
    setMessages((m) => [
      ...m,
      { role: "user", text: userText, attachments: attachments.length ? attachments : undefined },
      { role: "bot", text: reply },
    ]);
  }

  if (!employee) return <p className="empty">Loading…</p>;

  return (
    <div>
      <div className="page-head chat-head">
        <div className="chat-head-left">
          <Link to="/" className="back-link"><Icon name="chevron-left" size={18} /> Office</Link>
          <img className="chat-head-ava" src={employee.avatar} alt="" />
          <div><h2>{employee.name}</h2><p>{employee.role}</p></div>
        </div>
        <Link to={`/call/${id}`} className="btn call-btn"><Icon name="phone" size={16} /> Voice call</Link>
      </div>
      <div className="panel chat direct-chat panel-shine">
        <div className="messages">
          {messages.map((m, i) => (
            <div key={i} className={`msg ${m.role}`}>
              {m.role === "bot" && <img className="mini-ava" src={employee.avatar} alt="" />}
              <div className="bubble">
                {m.text && m.text !== "(attachment)" && <div>{m.text}</div>}
                {m.attachments && <ChatAttachments attachments={m.attachments} />}
              </div>
            </div>
          ))}
          <div ref={endRef} />
        </div>
        <ChatComposer
          placeholder={`Message ${employee.name}…`}
          employeeId={id}
          onSent={onSent}
          onError={(msg) => setMessages((m) => [...m, { role: "bot", text: msg }])}
        />
      </div>
    </div>
  );
}
