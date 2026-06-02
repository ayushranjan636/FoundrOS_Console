"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icons";

interface Employee {
  id: string;
  name: string;
  role: string;
  avatar: string;
  color: string;
  gender: "female" | "male";
}

interface Reply {
  id: string;
  name: string;
  role: string;
  avatar: string;
  color: string;
  gender: "female" | "male";
  text: string;
  audio: string | null;
}

interface Line {
  speaker: string;
  text: string;
  you: boolean;
}

export default function DirectCallPage() {
  const params = useParams();
  const router = useRouter();
  const employeeId = String(params.id);
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [voiceReady, setVoiceReady] = useState(true);
  const [joined, setJoined] = useState(false);
  const [camOn, setCamOn] = useState(true);
  const [recording, setRecording] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [caption, setCaption] = useState<Line | null>(null);
  const [transcript, setTranscript] = useState<Line[]>([]);
  const [showPanel, setShowPanel] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [clock, setClock] = useState("");

  const videoRef = useRef<HTMLVideoElement>(null);
  const preVideoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const tEndRef = useRef<HTMLDivElement>(null);
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const interruptRef = useRef(false);

  useEffect(() => {
    fetch("/api/employees")
      .then((r) => r.json())
      .then((d) => {
        const emp = (d.employees || []).find((e: Employee) => e.id === employeeId);
        if (!emp) router.replace("/");
        else setEmployee(emp);
      })
      .catch(() => router.replace("/"));
    fetch("/api/status").then((r) => r.json()).then((d) => setVoiceReady(d.voiceReady));

    const loadVoices = () => {
      voicesRef.current = window.speechSynthesis?.getVoices() || [];
    };
    loadVoices();
    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }

    const tick = () =>
      setClock(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    tick();
    const iv = setInterval(tick, 30000);

    return () => {
      clearInterval(iv);
      stopStream();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employeeId, router]);

  useEffect(() => {
    tEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [transcript]);

  function stopStream() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }

  async function previewCamera() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      streamRef.current = stream;
      if (preVideoRef.current) preVideoRef.current.srcObject = stream;
      return true;
    } catch {
      setError("Couldn't access camera/mic. Check browser permissions — you can still type.");
      return false;
    }
  }

  useEffect(() => {
    if (!joined && !streamRef.current) previewCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function join() {
    setError("");
    setJoined(true);
    setCamOn(streamRef.current?.getVideoTracks()[0]?.enabled ?? true);
    requestAnimationFrame(() => {
      if (videoRef.current && streamRef.current) videoRef.current.srcObject = streamRef.current;
    });
  }

  function leave() {
    stopAllSpeech();
    stopStream();
    router.push(employee ? `/chat/${employee.id}` : "/");
  }

  function toggleCam() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (track) {
      track.enabled = !track.enabled;
      setCamOn(track.enabled);
    }
  }

  function stopAllSpeech() {
    interruptRef.current = true;
    if (currentAudioRef.current) {
      currentAudioRef.current.pause();
      currentAudioRef.current = null;
    }
    if (typeof window !== "undefined" && window.speechSynthesis) window.speechSynthesis.cancel();
    setSpeaking(false);
  }

  function startRecording() {
    if (!streamRef.current) return;
    stopAllSpeech();
    const audioStream = new MediaStream(streamRef.current.getAudioTracks());
    const mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
    const rec = new MediaRecorder(audioStream, mime ? { mimeType: mime } : undefined);
    chunksRef.current = [];
    rec.ondataavailable = (e) => e.data.size > 0 && chunksRef.current.push(e.data);
    rec.onstop = () => sendAudio(new Blob(chunksRef.current, { type: "audio/webm" }));
    rec.start();
    recorderRef.current = rec;
    setRecording(true);
  }

  function stopRecording() {
    recorderRef.current?.stop();
    setRecording(false);
  }

  function toggleMic() {
    if (recording) stopRecording();
    else startRecording();
  }

  async function sendAudio(blob: Blob) {
    setThinking(true);
    setError("");
    try {
      const form = new FormData();
      form.append("audio", blob, "speech.webm");
      form.append("employeeId", employeeId);
      await postCall(form);
    } finally {
      setThinking(false);
    }
  }

  async function sendTyped(e: React.FormEvent) {
    e.preventDefault();
    const text = typed.trim();
    if (!text || thinking) return;
    setTyped("");
    stopAllSpeech();
    setThinking(true);
    setError("");
    try {
      const form = new FormData();
      form.append("text", text);
      form.append("employeeId", employeeId);
      await postCall(form);
    } finally {
      setThinking(false);
    }
  }

  async function postCall(form: FormData) {
    interruptRef.current = false;
    try {
      const r = await fetch("/api/call/speak", { method: "POST", body: form });
      const d = await r.json();
      if (!r.ok) {
        setError(d.error || "Something went wrong.");
        return;
      }
      const youLine = { speaker: "You", text: d.userText, you: true };
      setTranscript((t) => [...t, youLine]);
      setCaption(youLine);
      const reply = d.reply as Reply;
      const line = { speaker: reply.name, text: reply.text, you: false };
      setTranscript((t) => [...t, line]);
      setCaption(line);
      await speak(reply);
    } catch (err: any) {
      setError(err.message || "Network error.");
    }
  }

  function speak(reply: Reply): Promise<void> {
    return new Promise((resolve) => {
      if (interruptRef.current) return resolve();
      setSpeaking(true);
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        if (currentAudioRef.current) currentAudioRef.current = null;
        setSpeaking(false);
        resolve();
      };
      if (reply.audio) {
        const audio = new Audio(reply.audio);
        currentAudioRef.current = audio;
        audio.onended = done;
        audio.onerror = () => browserTTS(reply.text, reply.gender, done);
        const p = audio.play();
        if (p && typeof p.catch === "function") {
          p.catch(() => browserTTS(reply.text, reply.gender, done));
        }
      } else {
        browserTTS(reply.text, reply.gender, done);
      }
    });
  }

  function browserTTS(text: string, gender: "female" | "male", done: () => void) {
    if (typeof window === "undefined" || !window.speechSynthesis) {
      setTimeout(done, 1000);
      return;
    }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "hi-IN";
    const voices = voicesRef.current;
    const hindi = voices.filter((v) => v.lang.startsWith("hi"));
    if (hindi.length) u.voice = hindi[0];
    u.rate = 0.92;
    u.pitch = gender === "female" ? 1.05 : 0.95;
    u.onend = done;
    u.onerror = done;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  }

  if (!employee) {
    return <p className="empty">Loading call…</p>;
  }

  if (!joined) {
    return (
      <div className="lobby call-lobby">
        <div className="lobby-preview">
          <video ref={preVideoRef} autoPlay playsInline muted />
          <div className="lobby-chip">You</div>
        </div>
        <div className="lobby-info">
          <Link href={`/chat/${employee.id}`} className="back-link">
            <Icon name="chevron-left" size={18} /> Back to chat
          </Link>
          <h2>Voice call with {employee.name}</h2>
          <p className="lobby-sub">{employee.role} · 1:1 private call</p>
          {!voiceReady && (
            <p className="hint">Add Sarvam API key in Settings for best Hindi voice quality.</p>
          )}
          {error && <div className="banner">{error}</div>}
          <button className="btn join-btn" onClick={join}>
            Start call
          </button>
        </div>
        <div className="lobby-guests">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={employee.avatar} alt={employee.name} />
          <span>{employee.name}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="meet call-meet">
      <div className="meet-top">
        <span className="meet-title">{employee.name} · {clock}</span>
        <Link href={`/chat/${employee.id}`} className="back-link subtle">
          <Icon name="chat" size={16} /> Chat
        </Link>
      </div>

      {error && <div className="banner meet-banner">{error}</div>}

      <div className="meet-stage call-stage">
        <div className={`tile you ${camOn ? "" : "cam-off"}`}>
          <video ref={videoRef} autoPlay playsInline muted />
          {!camOn && <div className="m-avatar-fallback"><Icon name="user" size={40} /></div>}
          <div className="tile-label">You</div>
        </div>
        <div className={`tile guest ${speaking ? "speaking" : ""}`} style={{ borderColor: employee.color }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={employee.avatar} alt={employee.name} />
          <div className="tile-label">{employee.name}</div>
        </div>
        {caption && (
          <div className="caption-bar">
            <strong>{caption.speaker}:</strong> {caption.text}
          </div>
        )}
      </div>

      {showPanel && (
        <div className="meet-panel">
          <div className="meet-panel-head">
            Transcript
            <button className="icon-x" onClick={() => setShowPanel(false)} aria-label="Close">
              <Icon name="close" size={18} />
            </button>
          </div>
          <div className="meet-transcript">
            {transcript.map((l, i) => (
              <div key={i} className={`mt-line ${l.you ? "you" : ""}`}>
                <div className="mt-sp">{l.speaker}</div>
                {l.text}
              </div>
            ))}
            <div ref={tEndRef} />
          </div>
          <form className="meet-type" onSubmit={sendTyped}>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type a message…" disabled={thinking} />
            <button className="btn" disabled={thinking || !typed.trim()}>Send</button>
          </form>
        </div>
      )}

      <div className="meet-bar">
        <div className="bar-left">
          {recording ? "Listening — tap to send" : thinking ? "Processing…" : "Tap mic to speak"}
        </div>
        <div className="bar-center">
          <button className={`round ${recording ? "danger" : "active"}`} onClick={toggleMic} disabled={thinking} title="Microphone">
            <Icon name={recording ? "stop" : "mic"} size={22} />
          </button>
          <button className={`round ${camOn ? "" : "off"}`} onClick={toggleCam} title="Camera">
            <Icon name={camOn ? "camera" : "camera-off"} size={22} />
          </button>
          <button className={`round ${showPanel ? "active" : ""}`} onClick={() => setShowPanel((s) => !s)} title="Transcript">
            <Icon name="chat" size={22} />
          </button>
          <button className="round danger" onClick={leave} title="End call">
            <Icon name="phone" size={22} />
          </button>
        </div>
        <div className="bar-right"><span className="bar-clock">{clock}</span></div>
      </div>
    </div>
  );
}
