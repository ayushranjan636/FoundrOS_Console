"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icons";

interface Employee {
  id: string;
  name: string;
  role: string;
  emoji: string;
  avatar: string;
  color: string;
  gender: "female" | "male";
  provider: "openai" | "anthropic" | "gemini";
  isManager: boolean;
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

interface Artifact {
  draftId: number;
  assignee: string;
  kind: string;
  title: string;
  body: string;
  image: string | null;
  imagePending?: boolean;
}

interface OrgMember {
  id: string;
  name: string;
  email: string;
  role: string;
  isYou: boolean;
}

const PROVIDER_LABEL: Record<string, string> = {
  anthropic: "Claude",
  gemini: "Gemini",
  openai: "GPT",
};

export default function MeetingPage() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [voiceReady, setVoiceReady] = useState(true);
  const [joined, setJoined] = useState(false);
  const [camOn, setCamOn] = useState(true);
  const [recording, setRecording] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [caption, setCaption] = useState<Line | null>(null);
  const [transcript, setTranscript] = useState<Line[]>([]);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [showPanel, setShowPanel] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [clock, setClock] = useState("");
  const [selectedAi, setSelectedAi] = useState<string[]>([]);
  const [invitedUsers, setInvitedUsers] = useState<string[]>([]);
  const [orgMembers, setOrgMembers] = useState<OrgMember[]>([]);
  const [meetingTitle, setMeetingTitle] = useState("");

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
        const list = d.employees || [];
        setEmployees(list);
        setSelectedAi(list.map((e: Employee) => e.id));
      });
    fetch("/api/status").then((r) => r.json()).then((d) => setVoiceReady(d.voiceReady));
    fetch("/api/org/members")
      .then((r) => (r.ok ? r.json() : { members: [] }))
      .then((d) => setOrgMembers(d.members || []))
      .catch(() => {});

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
  }, []);

  useEffect(() => {
    tEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [transcript]);

  // Poll Drafts to fill in visuals that are still generating in the background.
  useEffect(() => {
    const pending = artifacts.some((a) => a.imagePending && !a.image);
    if (!pending) return;
    const iv = setInterval(async () => {
      try {
        const d = await (await fetch("/api/drafts")).json();
        const byId = new Map<number, string | null>(
          (d.items || []).map((x: any) => [x.id, x.image])
        );
        setArtifacts((prev) =>
          prev.map((a) =>
            a.imagePending && !a.image && byId.get(a.draftId)
              ? { ...a, image: byId.get(a.draftId) as string, imagePending: false }
              : a
          )
        );
      } catch {
        /* ignore */
      }
    }, 4000);
    return () => clearInterval(iv);
  }, [artifacts]);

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
      setError("Couldn't access your camera/mic. Check browser permissions — you can still type.");
      return false;
    }
  }

  // Lazily warm up the camera for the lobby preview.
  useEffect(() => {
    if (!joined && !streamRef.current) previewCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleAi(id: string) {
    setSelectedAi((s) => {
      if (s.includes(id)) {
        if (s.length <= 1) return s;
        return s.filter((x) => x !== id);
      }
      return [...s, id];
    });
  }

  function toggleUser(id: string) {
    setInvitedUsers((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }

  function selectAllAi() {
    setSelectedAi(employees.map((e) => e.id));
  }

  const activeEmployees = employees.filter((e) => selectedAi.includes(e.id));
  const invitedMembers = orgMembers.filter((m) => invitedUsers.includes(m.id) && !m.isYou);

  function join() {
    if (!selectedAi.length) {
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
    stopAllSpeech();
    stopStream();
    setJoined(false);
    setRecording(false);
    setSpeakingId(null);
    setCaption(null);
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
    setSpeakingId(null);
  }

  function startRecording() {
    if (!streamRef.current) return;
    stopAllSpeech(); // barge-in: interrupt whoever is talking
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
      await postMeeting(form);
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
      await postMeeting(form);
    } finally {
      setThinking(false);
    }
  }

  async function postMeeting(form: FormData) {
    interruptRef.current = false;
    form.append("participantIds", JSON.stringify(selectedAi));
    try {
      const r = await fetch("/api/meeting/speak", { method: "POST", body: form });
      const d = await r.json();
      if (!r.ok) {
        setError(d.error || "Something went wrong.");
        return;
      }
      const youLine = { speaker: "You", text: d.userText, you: true };
      setTranscript((t) => [...t, youLine]);
      setCaption(youLine);
      for (const reply of d.replies as Reply[]) {
        if (interruptRef.current) break;
        const line = { speaker: reply.name, text: reply.text, you: false };
        setTranscript((t) => [...t, line]);
        setCaption(line);
        await speak(reply);
      }
      if (d.artifacts?.length) {
        setArtifacts((a) => [...(d.artifacts as Artifact[]), ...a]);
      }
    } catch (err: any) {
      setError(err.message || "Network error.");
    }
  }

  function speak(reply: Reply): Promise<void> {
    return new Promise((resolve) => {
      if (interruptRef.current) return resolve();
      setSpeakingId(reply.id);
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        if (currentAudioRef.current) currentAudioRef.current = null;
        setSpeakingId((cur) => (cur === reply.id ? null : cur));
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

  function pickVoice(gender: "female" | "male"): SpeechSynthesisVoice | undefined {
    const voices = voicesRef.current;
    if (!voices.length) return undefined;

    // Prefer native Hindi voices (fallback when Sarvam audio is blocked).
    const hindi = voices.filter(
      (v) =>
        v.lang.startsWith("hi") ||
        /hindi|हिन्दी|lekha|heera|veena|kajal|neel|pallavi|ananya/i.test(v.name)
    );
    if (hindi.length) {
      const femaleHi = /(lekha|kajal|veena|neel|pallavi|ananya|female|woman)/i;
      const maleHi = /(heera|male|man|purush)/i;
      const rx = gender === "female" ? femaleHi : maleHi;
      return (
        hindi.find((v) => rx.test(v.name)) ||
        hindi.find((v) => v.lang.startsWith("hi-IN")) ||
        hindi[0]
      );
    }

    const female = /(female|woman|samantha|victoria|karen|veena|zira|aria|jenny)/i;
    const male = /(male|man|daniel|alex|fred|david|mark|oliver)/i;
    const rx = gender === "female" ? female : male;
    const en = voices.filter((v) => /en(-|_)/i.test(v.lang) || /english/i.test(v.name));
    return (
      en.find((v) => rx.test(v.name)) ||
      voices.find((v) => rx.test(v.name)) ||
      en.find((v) => /IN/i.test(v.lang)) ||
      en[0] ||
      voices[0]
    );
  }

  function browserTTS(text: string, gender: "female" | "male", done: () => void) {
    if (typeof window === "undefined" || !window.speechSynthesis) {
      setTimeout(done, 1000);
      return;
    }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "hi-IN";
    const v = pickVoice(gender);
    if (v) u.voice = v;
    u.rate = 0.92;
    u.pitch = gender === "female" ? 1.05 : 0.95;
    u.onend = done;
    u.onerror = done;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  }

  const tileCount = activeEmployees.length + 1 + invitedMembers.length;

  // ----------------------------- Lobby ----------------------------- //
  if (!joined) {
    return (
      <div className="lobby">
        <div className="lobby-preview">
          <video ref={preVideoRef} autoPlay playsInline muted />
          <div className="lobby-chip">You</div>
        </div>
        <div className="lobby-info">
          <h2>Schedule a meeting</h2>
          <p>
            Choose who joins — pick AI teammates and invite human org members. Only selected AI
            will speak in the room.
          </p>

          <div className="meet-picker">
            <div className="picker-head">
              <span>AI teammates</span>
              <button type="button" className="picker-link" onClick={selectAllAi}>Select all</button>
            </div>
            <div className="picker-grid">
              {employees.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  className={`picker-item ${selectedAi.includes(e.id) ? "picked" : ""}`}
                  onClick={() => toggleAi(e.id)}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={e.avatar} alt={e.name} />
                  <span className="picker-name">{e.name}</span>
                  <span className="picker-role">{e.role}</span>
                </button>
              ))}
            </div>
          </div>

          {orgMembers.length > 0 && (
            <div className="meet-picker">
              <div className="picker-head">
                <span>Human teammates</span>
                <span className="picker-hint">Local mode — invite list only</span>
              </div>
              <div className="picker-grid users">
                {orgMembers.filter((m) => !m.isYou).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`picker-item user ${invitedUsers.includes(m.id) ? "picked" : ""}`}
                    onClick={() => toggleUser(m.id)}
                  >
                    <span className="picker-initial">{m.name[0]?.toUpperCase()}</span>
                    <span className="picker-name">{m.name}</span>
                    <span className="picker-role">{m.role}</span>
                  </button>
                ))}
              </div>
              <p className="picker-note">
                Live multi-user voice needs WebRTC (planned). For now only you join the call;
                invited teammates can be added when you deploy with LiveKit or similar.
              </p>
            </div>
          )}

          <div className="field" style={{ marginTop: 16 }}>
            <label>Meeting title (optional)</label>
            <input
              value={meetingTitle}
              onChange={(e) => setMeetingTitle(e.target.value)}
              placeholder="Weekly standup, campaign review…"
            />
          </div>

          <p className="lobby-summary">
            {selectedAi.length} AI · {invitedMembers.length + 1} human{invitedMembers.length ? "s" : ""} in room
          </p>
          {error && <div className="banner">{error}</div>}
          <button className="btn join-btn" disabled={!selectedAi.length} onClick={join}>
            Join with selected
          </button>
        </div>
      </div>
    );
  }

  // ----------------------------- Room ------------------------------ //
  return (
    <div className="meet">
      <div className="meet-stage">
        {meetingTitle && <div className="meet-note">{meetingTitle}</div>}
        {!voiceReady && (
          <div className="meet-note">
            Sarvam voice isn&apos;t set — using your browser voice. Add a Sarvam key in Settings for
            real speech-to-text + lifelike voices.
          </div>
        )}
        {error && <div className="meet-note err">{error}</div>}

        <div className={`meet-grid g-${Math.min(tileCount, 6)}`}>
          <div className={`m-tile you ${recording ? "live" : ""}`}>
            <video ref={videoRef} autoPlay playsInline muted style={{ display: camOn ? "block" : "none" }} />
            {!camOn && <div className="m-avatar-fallback"><Icon name="user" size={40} /></div>}
            <div className="m-name">
              You {recording && <span className="rec-dot" />}
            </div>
            {!camOn && <span className="m-mic-off">cam off</span>}
          </div>

          {activeEmployees.map((e) => (
            <div key={e.id} className={`m-tile ${speakingId === e.id ? "speaking" : ""}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="m-ava" src={e.avatar} alt={e.name} />
              {speakingId === e.id && (
                <div className="m-bars">
                  <span /><span /><span /><span />
                </div>
              )}
              <div className="m-name">
                {e.name}
                <span className="m-provider">{PROVIDER_LABEL[e.provider]}</span>
              </div>
            </div>
          ))}

          {invitedMembers.map((m) => (
            <div key={m.id} className="m-tile invited">
              <div className="m-avatar-fallback">{m.name[0]?.toUpperCase()}</div>
              <div className="m-name">
                {m.name}
                <span className="m-provider">Invited</span>
              </div>
            </div>
          ))}
        </div>

        {artifacts.length > 0 && (
          <div className="meet-deliverables">
            <div className="deliv-head">Saved to drafts ({artifacts.length})</div>
            <div className="deliv-list">
              {artifacts.map((a, i) => (
                <div className="deliv-card" key={`${a.draftId}-${i}`}>
                  {a.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={a.image} alt={a.title} />
                  ) : a.imagePending ? (
                    <div className="deliv-imgpending">Generating visual…</div>
                  ) : null}
                  <div className="deliv-body">
                    <div className="deliv-kind">
                      {a.kind.replace(/_/g, " ")} · {a.assignee}
                    </div>
                    <div className="deliv-title">{a.title}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {(caption || thinking) && (
          <div className="meet-caption">
            {thinking ? (
              <span className="dots"><i /><i /><i /> the team is thinking</span>
            ) : (
              <>
                <strong>{caption!.speaker}</strong> {caption!.text}
              </>
            )}
          </div>
        )}
      </div>

      {showPanel && (
        <div className="meet-panel">
          <div className="meet-panel-head">
            <span>In-call transcript</span>
            <button className="icon-x" onClick={() => setShowPanel(false)} aria-label="Close panel">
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
          <form className="meet-type" onSubmit={sendTyped}>
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="Type a message…"
              disabled={thinking}
            />
            <button className="btn" disabled={thinking}>Send</button>
          </form>
        </div>
      )}

      <div className="meet-bar">
        <div className="bar-left">
          <span className="bar-clock">{clock}</span>
          <span className="bar-sep">|</span>
          <span className="bar-room">FoundrOS Standup</span>
        </div>

        <div className="bar-center">
          <button
            className={`round ${recording ? "danger" : "active"}`}
            onClick={toggleMic}
            disabled={thinking}
            title={recording ? "Stop and send" : "Microphone"}
          >
            <Icon name={recording ? "stop" : "mic"} size={22} />
          </button>
          <button className={`round ${camOn ? "" : "off"}`} onClick={toggleCam} title="Camera">
            <Icon name={camOn ? "camera" : "camera-off"} size={22} />
          </button>
          <button
            className={`round ${showPanel ? "active" : ""}`}
            onClick={() => setShowPanel((s) => !s)}
            title="Transcript"
          >
            <Icon name="chat" size={22} />
          </button>
          <button className="round danger" onClick={leave} title="Leave meeting">
            <Icon name="phone" size={22} />
          </button>
        </div>

        <div className="bar-right">
          {recording ? "Listening — tap to send" : thinking ? "Processing…" : "Tap mic to speak"}
        </div>
      </div>
    </div>
  );
}
