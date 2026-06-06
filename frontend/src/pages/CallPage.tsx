import { Link, useParams, useNavigate } from "react-router-dom";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icons";
import { api, getToken, readJsonResponse } from "../api/client";
import { useAudioQueue } from "../hooks/useAudioQueue";
import { useLiveVoiceCall } from "../hooks/useLiveVoiceCall";
import { blessSpeechAudioSync } from "../lib/audioUnlock";

const PROVIDER_LABEL: Record<string, string> = {
  anthropic: "Claude",
  gemini: "Gemini",
  openai: "GPT",
};

function fmt(seconds: number) {
  const m = Math.floor(seconds / 60).toString().padStart(2, "0");
  const s = Math.floor(seconds % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

export default function CallPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const [employee, setEmployee] = useState<any>(null);
  const [lines, setLines] = useState<{ speaker: string; text: string; you?: boolean }[]>([]);
  const [caption, setCaption] = useState<string>("");
  const [typed, setTyped] = useState("");
  const [showType, setShowType] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [voiceReady, setVoiceReady] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const speech = useAudioQueue();
  const stopSpeech = speech.stop;
  const employeeId = id ?? "";

  const aiSpeaking = speech.speaking;

  const postSpeak = useCallback(
    async (form: FormData) => {
      setThinking(true);
      setError("");
      try {
        const res = await fetch("/api/v1/workspace/calls/speak", {
          method: "POST",
          headers: { Authorization: `Bearer ${getToken()}` },
          body: form,
        });
        const d = await readJsonResponse(res);
        if (!res.ok) throw new Error(typeof d.detail === "string" ? d.detail : "Call failed");
        const reply = d.reply as { id: string; name: string; text: string; audio: string | null };
        setLines((l) => [
          ...l,
          { speaker: "You", text: String(d.userText ?? ""), you: true },
          { speaker: reply.name, text: reply.text },
        ]);
        if (!reply.audio) {
          setError("No audio in response — check Sarvam key in Settings.");
        }
        await speech.play(
          [{ id: reply.id, name: reply.name, text: reply.text, audio: reply.audio }],
          (clip) => setCaption(clip.text),
        );
        setCaption("");
      } catch (err: any) {
        setError(err.message);
      } finally {
        setThinking(false);
      }
    },
    [speech],
  );

  const handleUtterance = useCallback(
    async (blob: Blob) => {
      const form = new FormData();
      form.append("audio", blob, "speech.webm");
      form.append("employeeId", employeeId);
      await postSpeak(form);
    },
    [employeeId, postSpeak],
  );

  const handleBargeIn = useCallback(() => {
    speech.stop();
    setCaption("");
  }, [speech]);

  const live = useLiveVoiceCall({
    enabled: !!employee,
    aiSpeaking,
    processing: thinking,
    onUtterance: handleUtterance,
    onBargeIn: handleBargeIn,
  });
  const stopLiveRef = useRef(live.stop);
  stopLiveRef.current = live.stop;

  useEffect(() => {
    if (!id) return;
    Promise.all([
      api<any>("/workspace/employees"),
      api<any>(`/workspace/chat/history?employeeId=${id}`),
      api<any>("/workspace/status").catch(() => ({ voiceReady: false })),
    ])
      .then(([empData, histData, status]) => {
        const emp = empData.employees.find((e: any) => e.id === id);
        setEmployee(emp);
        setVoiceReady(!!status.voiceReady);
        if (histData.messages?.length) {
          setLines(
            histData.messages.map((m: any) => ({
              speaker: m.role === "user" ? "You" : emp?.name || "AI",
              text: m.text,
              you: m.role === "user",
            })),
          );
        }
      })
      .catch(() => {});
  }, [id]);

  useEffect(() => {
    const iv = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(iv);
  }, []);

  useEffect(
    () => () => {
      stopSpeech();
      stopLiveRef.current();
    },
    [stopSpeech],
  );

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [lines, showType]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!typed.trim() || thinking) return;
    blessSpeechAudioSync();
    const text = typed.trim();
    setTyped("");
    speech.stop();
    setCaption("");
    const form = new FormData();
    form.append("text", text);
    form.append("employeeId", id!);
    await postSpeak(form);
  }

  function endCall() {
    speech.stop();
    live.stop();
    nav(`/chat/${id}`);
  }

  if (!employee) return <p className="empty">Loading…</p>;

  const lastAi = [...lines].reverse().find((l) => !l.you);
  const captionText = caption || (aiSpeaking ? lastAi?.text : "");
  const statusLabel = !live.connected
    ? "Connecting…"
    : !live.micOn
      ? "Muted"
      : live.userSpeaking
        ? "You're speaking…"
        : thinking
          ? "Thinking…"
          : aiSpeaking
            ? "Speaking…"
            : "Live";

  const statusClass = live.userSpeaking ? "rec" : aiSpeaking ? "spk" : live.connected && live.micOn ? "live" : "";

  return (
    <div className="call-screen page-enter">
      <div className="call-top">
        <Link to={`/chat/${id}`} className="call-back" onClick={() => speech.stop()}>
          <Icon name="chevron-left" size={18} /> Chat
        </Link>
        <span className="call-timer">{fmt(elapsed)}</span>
        <span className="call-provider-chip">{PROVIDER_LABEL[employee.provider] || employee.provider}</span>
      </div>

      <div className="call-hero">
        <div
          className={`call-avatar-wrap ${aiSpeaking ? "speaking" : ""} ${live.userSpeaking ? "listening" : ""}`}
        >
          <span className="call-ring r1" />
          <span className="call-ring r2" />
          <img
            className="call-avatar"
            src={employee.avatar}
            alt={employee.name}
            style={{ borderColor: employee.color }}
          />
        </div>
        <h2 className="call-name">{employee.name}</h2>
        <p className="call-role">{employee.role}</p>
        <span className={`call-status ${statusClass}`}>{statusLabel}</span>
      </div>

      {!voiceReady && (
        <div className="call-hint">Add a Sarvam key in Settings to hear {employee.name}'s voice.</div>
      )}
      {live.connected && live.micOn && !thinking && !aiSpeaking && (
        <div className="call-hint">Just talk — {employee.name} listens automatically.</div>
      )}
      {error && <div className="banner call-banner">{error}</div>}

      {captionText && <div className="call-caption">{captionText}</div>}

      {showType && (
        <div className="call-history">
          {lines.slice(-8).map((l, i) => (
            <div key={i} className={`call-line ${l.you ? "you" : ""}`}>
              <span className="call-line-sp">{l.you ? "You" : employee.name}</span>
              <span>{l.text}</span>
            </div>
          ))}
          <div ref={endRef} />
          <form className="call-type" onSubmit={send}>
            <input
              id="call-message"
              name="message"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={`Message ${employee.name}…`}
              disabled={thinking}
            />
            <button className="round active sm" type="submit" disabled={thinking || !typed.trim()}>
              <Icon name="send" size={18} />
            </button>
          </form>
        </div>
      )}

      <div className="call-dock">
        <button
          type="button"
          className={`round lg ${live.micOn ? "active" : "off"}`}
          onClick={live.toggleMic}
          title={live.micOn ? "Mute" : "Unmute"}
        >
          <Icon name={live.micOn ? "mic" : "mic-off"} size={26} />
        </button>
        <button
          type="button"
          className={`round ${showType ? "active" : ""}`}
          onClick={() => setShowType((s) => !s)}
          title="Type instead"
        >
          <Icon name="chat" size={22} />
        </button>
        <button type="button" className="round lg danger" onClick={endCall} title="End call">
          <Icon name="phone" size={26} />
        </button>
      </div>
    </div>
  );
}
