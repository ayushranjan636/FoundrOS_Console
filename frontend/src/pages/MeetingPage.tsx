import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icons";
import SendButton from "../components/SendButton";
import { api, getToken, readJsonResponse } from "../api/client";
import { useToast } from "../components/Toast";
import { useVoiceRecorder } from "../hooks/useVoiceRecorder";
import { useAudioQueue } from "../hooks/useAudioQueue";

const PROVIDER_LABEL: Record<string, string> = {
  anthropic: "Claude",
  gemini: "Gemini",
  openai: "GPT",
};

interface Employee {
  id: string;
  name: string;
  role: string;
  avatar: string;
  color: string;
  provider: string;
}

interface Reply {
  id: string;
  name: string;
  text: string;
  audio: string | null;
}

export default function MeetingPage() {
  const { toast } = useToast();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [joined, setJoined] = useState(false);
  const [voiceReady, setVoiceReady] = useState(false);
  const [camOn, setCamOn] = useState(true);
  const [showPanel, setShowPanel] = useState(false);
  const [transcript, setTranscript] = useState<{ speaker: string; text: string; you?: boolean }[]>([]);
  const [typed, setTyped] = useState("");
  const [thinking, setThinking] = useState(false);
  const [caption, setCaption] = useState<{ speaker: string; text: string } | null>(null);
  const [error, setError] = useState("");
  const [clock, setClock] = useState("");
  const [minutes, setMinutes] = useState<{ id: string; title: string; minutes?: string; status: string }[]>([]);
  const [showMinutes, setShowMinutes] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const preVideoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const tEndRef = useRef<HTMLDivElement>(null);
  const voice = useVoiceRecorder();
  const speech = useAudioQueue();
  const stopSpeech = speech.stop;

  const activeEmployees = employees.filter((e) => selected.includes(e.id));
  const tileCount = 1 + activeEmployees.length;
  const listening = voice.recording;
  const aiSpeaking = speech.speaking;

  useEffect(() => {
    api<any>("/workspace/employees").then((d) => {
      setEmployees(d.employees);
      setSelected(d.employees.map((e: Employee) => e.id));
    });
    api<any>("/workspace/status").then((d) => setVoiceReady(d.voiceReady)).catch(() => {});
    api<any>("/workspace/automation/meetings").then((d) => setMinutes((d.items || []).filter((m: any) => m.minutes))).catch(() => {});
    const tick = () => setClock(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    tick();
    const iv = setInterval(tick, 30000);
    return () => {
      clearInterval(iv);
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    if (!joined && !streamRef.current) previewCamera();
  }, [joined]);

  useEffect(() => {
    tEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [transcript]);

  useEffect(() => () => { stopSpeech(); }, [stopSpeech]);

  async function previewCamera() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      streamRef.current = stream;
      if (preVideoRef.current) preVideoRef.current.srcObject = stream;
      return true;
    } catch {
      setError("Camera/mic access denied — you can still type in the meeting.");
      return false;
    }
  }

  function join() {
    if (!selected.length) {
      setError("Select at least one AI teammate.");
      return;
    }
    setError("");
    setJoined(true);
    setCamOn(streamRef.current?.getVideoTracks()[0]?.enabled ?? true);
    requestAnimationFrame(() => {
      if (videoRef.current && streamRef.current) videoRef.current.srcObject = streamRef.current;
    });
  }

  function leave() {
    speech.stop();
    if (voice.recording) voice.stop();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setJoined(false);
    setCaption(null);
  }

  function toggleCam() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (track) {
      track.enabled = !track.enabled;
      setCamOn(track.enabled);
    }
  }

  async function postMeeting(form: FormData) {
    form.append("participantIds", JSON.stringify(selected));
    const res = await fetch("/api/v1/workspace/meetings/speak", {
      method: "POST",
      headers: { Authorization: `Bearer ${getToken()}` },
      body: form,
    });
    const d = await readJsonResponse(res);
    if (!res.ok) throw new Error(typeof d.detail === "string" ? d.detail : "Meeting failed");
    const replies = (d.replies as Reply[]) || [];
    setTranscript((t) => [
      ...t,
      { speaker: "You", text: String(d.userText ?? ""), you: true },
      ...replies.map((r) => ({ speaker: r.name, text: r.text })),
    ]);
    if (Array.isArray(d.tasksCreated) && d.tasksCreated.length) {
      toast(`Captured ${d.tasksCreated.length} action item(s)`);
    }
    // If the founder is already talking again, don't talk over them.
    if (voice.recording) return;
    await speech.play(
      replies.map((r) => ({ id: r.id, name: r.name, text: r.text, audio: r.audio })),
      (clip) => setCaption({ speaker: clip.name, text: clip.text })
    );
    setCaption(null);
  }

  async function sendTurn(form: FormData) {
    setThinking(true);
    setError("");
    try {
      await postMeeting(form);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setThinking(false);
    }
  }

  async function sendText(e: React.FormEvent) {
    e.preventDefault();
    if (!typed.trim() || thinking) return;
    const text = typed.trim();
    setTyped("");
    speech.stop();
    const form = new FormData();
    form.append("text", text);
    await sendTurn(form);
  }

  async function toggleMic() {
    if (voice.recording) {
      const blob = await voice.stop();
      if (blob) {
        const form = new FormData();
        form.append("audio", blob, "speech.webm");
        await sendTurn(form);
      }
      return;
    }
    // Barge-in: cut off any AI that's currently speaking, then start listening.
    speech.stop();
    setCaption(null);
    const ok = await voice.start();
    if (!ok) setError("Microphone access denied.");
  }

  function statusText() {
    if (listening) return "Listening — tap to send";
    if (thinking) return "Thinking…";
    if (aiSpeaking) return "Speaking — tap mic to jump in";
    return "Tap mic to speak";
  }

  if (!joined) {
    return (
      <div className="meeting-layout page-enter">
        <div className="lobby">
          <div className="lobby-preview">
            <video ref={preVideoRef} autoPlay playsInline muted />
            <div className="lobby-chip">You</div>
          </div>
          <div className="panel panel-shine lobby-info">
            <span className="lg-edge" aria-hidden="true" />
            <p className="text-label">Live room</p>
            <h2 className="text-headline" style={{ marginTop: 8 }}>Start a meeting</h2>
            <p className="text-body" style={{ marginTop: 8 }}>
              Speak naturally — only the teammates who are relevant will answer, one at a time. Tap the mic any time to jump in, even while someone's talking.
            </p>
            <div className="meet-picker">
              <div className="picker-head">
                <span>Who's in the room</span>
                <button type="button" className="picker-link" onClick={() => setSelected(employees.map((e) => e.id))}>
                  Select all
                </button>
              </div>
              <div className="picker-grid">
                {employees.map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    className={`picker-item ${selected.includes(e.id) ? "picked" : ""}`}
                    onClick={() =>
                      setSelected((s) =>
                        s.includes(e.id) ? (s.length > 1 ? s.filter((x) => x !== e.id) : s) : [...s, e.id]
                      )
                    }
                  >
                    <img src={e.avatar} alt={e.name} />
                    <span className="picker-name">{e.name}</span>
                    <span className="picker-role">{e.role}</span>
                  </button>
                ))}
              </div>
            </div>
            {error && <div className="banner">{error}</div>}
            <button className="btn join-btn" type="button" disabled={!selected.length} onClick={join}>
              Join with selected ({selected.length})
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="meet">
      <div className="meet-stage">
        {!voiceReady && (
          <div className="meet-note">Add a Sarvam key in Settings for speech-to-text and lifelike voices.</div>
        )}
        {error && <div className="meet-note err">{error}</div>}

        <div className={`meet-grid g-${Math.min(tileCount, 6)}`}>
          <div className={`m-tile you ${listening ? "live" : ""}`}>
            <video ref={videoRef} autoPlay playsInline muted style={{ display: camOn ? "block" : "none" }} />
            {!camOn && (
              <div className="m-avatar-fallback">
                <Icon name="user" size={40} />
              </div>
            )}
            <div className="m-name">
              You {listening && <span className="rec-dot" />}
            </div>
            {!camOn && <span className="m-mic-off">cam off</span>}
          </div>

          {activeEmployees.map((e) => {
            const isSpeaking = speech.activeId === e.id;
            return (
              <div key={e.id} className={`m-tile ${isSpeaking ? "speaking" : ""} ${aiSpeaking && !isSpeaking ? "muted-tile" : ""}`}>
                <img className="m-ava" src={e.avatar} alt={e.name} />
                {isSpeaking && (
                  <div className="m-bars">
                    <span /><span /><span /><span />
                  </div>
                )}
                <div className="m-name">
                  {e.name}
                  <span className="m-provider">{PROVIDER_LABEL[e.provider] || e.provider}</span>
                </div>
              </div>
            );
          })}
        </div>

        {(caption || thinking) && (
          <div className="meet-caption">
            {thinking && !caption ? (
              <span className="dots"><i /><i /><i /> thinking</span>
            ) : (
              <>
                <strong>{caption!.speaker}</strong> {caption!.text}
              </>
            )}
          </div>
        )}

        {aiSpeaking && (
          <button type="button" className="meet-interrupt" onClick={() => { speech.stop(); setCaption(null); }}>
            <Icon name="stop" size={15} /> Interrupt
          </button>
        )}
      </div>

      {showMinutes && minutes.length > 0 && (
        <div className="meet-minutes panel panel-shine">
          <div className="meet-panel-head">
            <span>Recent meeting minutes</span>
            <button className="icon-x" type="button" onClick={() => setShowMinutes(false)} aria-label="Close">
              <Icon name="close" size={18} />
            </button>
          </div>
          {minutes.slice(0, 3).map((m) => (
            <div key={m.id} className="minutes-block">
              <strong>{m.title}</strong>
              <pre className="minutes-text">{m.minutes}</pre>
            </div>
          ))}
        </div>
      )}

      {showPanel && (
        <div className="meet-panel">
          <div className="meet-panel-head">
            <span>In-call transcript</span>
            <button className="icon-x" type="button" onClick={() => setShowPanel(false)} aria-label="Close">
              <Icon name="close" size={18} />
            </button>
          </div>
          <div className="meet-transcript">
            {transcript.length === 0 && <p className="empty">Say hello to get started.</p>}
            {transcript.map((l, i) => (
              <div key={i} className={`mt-line ${l.you ? "you" : ""}`}>
                <div className="mt-sp">{l.speaker}</div>
                <div>{l.text}</div>
              </div>
            ))}
            <div ref={tEndRef} />
          </div>
          <form className="meet-type" onSubmit={sendText}>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type a message…" disabled={thinking} />
            <SendButton disabled={thinking} loading={thinking} />
          </form>
        </div>
      )}

      <div className="meet-bar">
        <div className="bar-left">
          <span className="bar-clock">{clock}</span>
          <span className="bar-sep">|</span>
          <span className="bar-room">FoundrOS Meeting</span>
        </div>
        <div className="bar-center">
          <button
            type="button"
            className={`round ${listening ? "danger" : "active"}`}
            onClick={toggleMic}
            title={listening ? "Stop and send" : aiSpeaking ? "Jump in" : "Microphone"}
          >
            <Icon name={listening ? "stop" : "mic"} size={22} />
          </button>
          <button type="button" className={`round ${camOn ? "" : "off"}`} onClick={toggleCam} title="Camera">
            <Icon name={camOn ? "camera" : "camera-off"} size={22} />
          </button>
          <button
            type="button"
            className={`round ${showMinutes ? "active" : ""}`}
            onClick={() => setShowMinutes((s) => !s)}
            title="Meeting minutes"
          >
            <Icon name="drafts" size={22} />
          </button>
          <button
            type="button"
            className={`round ${showPanel ? "active" : ""}`}
            onClick={() => setShowPanel((s) => !s)}
            title="Transcript"
          >
            <Icon name="chat" size={22} />
          </button>
          <button type="button" className="round danger" onClick={leave} title="Leave meeting">
            <Icon name="phone" size={22} />
          </button>
        </div>
        <div className="bar-right">
          <span className={`meet-status ${listening ? "rec" : aiSpeaking ? "spk" : ""}`}>{statusText()}</span>
        </div>
      </div>
    </div>
  );
}
