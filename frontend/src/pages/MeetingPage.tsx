import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Icon } from "../components/Icons";
import SendButton from "../components/SendButton";
import { api, getToken, readJsonResponse } from "../api/client";
import { useToast } from "../components/Toast";
import { useAudioQueue } from "../hooks/useAudioQueue";
import { useLiveVoiceCall } from "../hooks/useLiveVoiceCall";
import { useRoomWebRTC } from "../hooks/useRoomWebRTC";
import RemoteMedia from "../components/RemoteMedia";
import { blessSpeechAudioSync, beginSpeechSession } from "../lib/audioUnlock";
import { useAuth } from "../auth/AuthContext";
import { useRealtime } from "../realtime/RealtimeProvider";
import { nowTimeIST } from "../lib/formatTime";
import { MEETING_TEMPLATES } from "../lib/meetingTemplates";
import { enqueueBlob, flushQueue, loadQueue } from "../lib/meetingOfflineQueue";

const PROVIDER_LABEL: Record<string, string> = {
  anthropic: "Claude",
  gemini: "Gemini",
  openai: "GPT",
  grok: "Grok",
};

interface Employee {
  id: string;
  name: string;
  role: string;
  avatar: string;
  color: string;
  provider: string;
}

interface OrgMember {
  id: string;
  name: string;
  email: string;
  role: string;
  isYou: boolean;
}

interface Reply {
  id: string;
  name: string;
  text: string;
  audio: string | null;
}

export default function MeetingPage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const { joinRoom, leaveRoom, updateRoomMedia, roomParticipants, acceptCall } = useRealtime();
  const [searchParams] = useSearchParams();
  const [roomId, setRoomId] = useState<string | null>(searchParams.get("room"));
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [orgMembers, setOrgMembers] = useState<OrgMember[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [invitedUsers, setInvitedUsers] = useState<string[]>([]);
  const [joined, setJoined] = useState(false);
  const [voiceReady, setVoiceReady] = useState(false);
  const [camOn, setCamOn] = useState(true);
  const [screenSharing, setScreenSharing] = useState(false);
  const [teamMicOn, setTeamMicOn] = useState(true);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [showPanel, setShowPanel] = useState(false);
  const [transcript, setTranscript] = useState<{ speaker: string; text: string; you?: boolean }[]>([]);
  const [typed, setTyped] = useState("");
  const [thinking, setThinking] = useState(false);
  const [caption, setCaption] = useState<{ speaker: string; text: string } | null>(null);
  const [error, setError] = useState("");
  const [clock, setClock] = useState("");
  const [minutes, setMinutes] = useState<{ id: string; title: string; minutes?: string; status: string }[]>([]);
  const [showMinutes, setShowMinutes] = useState(false);
  const [queuedCount, setQueuedCount] = useState(0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const preVideoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraTrackRef = useRef<MediaStreamTrack | null>(null);
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  const tEndRef = useRef<HTMLDivElement>(null);
  const speech = useAudioQueue();
  const stopSpeech = speech.stop;
  const isCapturingRef = useRef<() => boolean>(() => false);

  const activeEmployees = employees.filter((e) => selected.includes(e.id));
  const invitedMembers = orgMembers.filter((m) => invitedUsers.includes(m.id) && !m.isYou);
  const liveHumans = roomParticipants.filter((p) => p.userId !== user?.id);
  const pendingHumans = invitedMembers.filter((m) => !liveHumans.some((p) => p.userId === m.id));
  const hasLiveHumans = liveHumans.length > 0;
  const { getRemoteStreams, remoteVersion } = useRoomWebRTC(joined ? roomId : null, user?.id, localStream);
  const tileCount = 1 + activeEmployees.length + liveHumans.length + pendingHumans.length;
  const aiSpeaking = speech.speaking;

  const sendTurn = useCallback(
    async (form: FormData) => {
      setThinking(true);
      setError("");
      try {
        form.append("participantIds", JSON.stringify(selected));
        const res = await fetch("/api/v1/workspace/meetings/speak", {
          method: "POST",
          headers: { Authorization: `Bearer ${getToken()}` },
          body: form,
        });
        const d = await readJsonResponse(res);
        if (!res.ok) {
          const msg =
            typeof d.detail === "string"
              ? d.detail
              : Array.isArray(d.detail)
                ? d.detail[0]?.msg
                : "Meeting failed";
          throw new Error(msg || "Meeting failed");
        }
        const replies = (d.replies as Reply[]) || [];
        setTranscript((t) => [
          ...t,
          { speaker: "You", text: String(d.userText ?? ""), you: true },
          ...replies.map((r) => ({ speaker: r.name, text: r.text })),
        ]);
        if (Array.isArray(d.tasksCreated) && d.tasksCreated.length) {
          toast(`Captured ${d.tasksCreated.length} action item(s)`);
        }
        if (d.meetingRecap) {
          toast(String(d.meetingRecap));
        }
        if (isCapturingRef.current()) return;
        if (d.voiceReady === false) {
          toast("Add Deepgram or Sarvam API key in Settings for AI voice", "err");
        } else if (d.ttsOk === false && replies.length) {
          toast("Voice synthesis failed — check Deepgram/Sarvam keys in Settings", "err");
        }
        await beginSpeechSession();
        await speech.play(
          replies.map((r) => ({ id: r.id, name: r.name, text: r.text, audio: r.audio })),
          (clip) => setCaption({ speaker: clip.name, text: clip.text }),
        );
        setCaption(null);
      } catch (err: any) {
        setError(err.message);
      } finally {
        setThinking(false);
      }
    },
    [selected, speech, toast],
  );

  const handleUtterance = useCallback(
    async (blob: Blob) => {
      if (!navigator.onLine) {
        await enqueueBlob(blob);
        setQueuedCount(loadQueue().length);
        toast("Offline — queued for sync when back online");
        return;
      }
      try {
        const form = new FormData();
        form.append("audio", blob, "speech.webm");
        await sendTurn(form);
      } catch {
        await enqueueBlob(blob);
        setQueuedCount(loadQueue().length);
        toast("Network error — queued for retry", "err");
      }
    },
    [sendTurn, toast],
  );

  const handleBargeIn = useCallback(() => {
    speech.stop();
    setCaption(null);
  }, [speech]);

  const live = useLiveVoiceCall({
    enabled: joined && selected.length > 0,
    aiSpeaking,
    processing: thinking,
    externalMic: true,
    sharedStream: localStream,
    micEnabled: teamMicOn,
    onUtterance: handleUtterance,
    onBargeIn: handleBargeIn,
  });
  isCapturingRef.current = live.isCapturing;

  const userSpeaking = live.userSpeaking;

  useEffect(() => {
    api<any>("/workspace/employees").then((d) => {
      const list = d.employees || [];
      setEmployees(list);
      setSelected(list.map((e: Employee) => e.id));
      setOrgMembers(d.members || []);
      const inviteId = searchParams.get("invite");
      if (inviteId) {
        setInvitedUsers((prev) => (prev.includes(inviteId) ? prev : [...prev, inviteId]));
      }
    });
    api<any>("/workspace/status").then((d) => setVoiceReady(d.voiceReady)).catch(() => {});
    api<any>("/workspace/automation/meetings").then((d) => setMinutes((d.items || []).filter((m: any) => m.minutes))).catch(() => {});
    const tick = () => setClock(nowTimeIST());
    tick();
    const iv = setInterval(tick, 30000);
    return () => {
      clearInterval(iv);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setLocalStream(null);
    };
  }, []);

  useEffect(() => {
    const rid = searchParams.get("room");
    const incoming = searchParams.get("incoming");
    if (!rid || joined) return;

    (async () => {
      setRoomId(rid);
      if (incoming) {
        try {
          await acceptCall(incoming);
        } catch {
          /* may already be accepted via overlay */
        }
      }
      await previewCamera();
      try {
        await joinRoom(rid, {
          camOn: streamRef.current?.getVideoTracks()[0]?.enabled ?? true,
          micOn: true,
          title: "FoundrOS Meeting",
        });
        setJoined(true);
        setCamOn(streamRef.current?.getVideoTracks()[0]?.enabled ?? true);
        setTeamMicOn(true);
        requestAnimationFrame(() => {
          if (videoRef.current && streamRef.current) videoRef.current.srcObject = streamRef.current;
        });
      } catch (err: any) {
        setError(err.message || "Could not join room");
      }
    })();
  }, [searchParams, joined, acceptCall, joinRoom]);

  useEffect(() => {
    if (!joined && !streamRef.current) previewCamera();
  }, [joined]);

  useEffect(() => {
    tEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [transcript]);

  useEffect(() => () => { stopSpeech(); }, [stopSpeech]);

  useEffect(() => {
    setQueuedCount(loadQueue().length);
    async function syncQueued() {
      const n = await flushQueue(async (blob) => {
        const form = new FormData();
        form.append("audio", blob, "speech.webm");
        await sendTurn(form);
      });
      setQueuedCount(loadQueue().length);
      if (n > 0) toast(`Synced ${n} queued message${n === 1 ? "" : "s"}`);
    }
    window.addEventListener("online", syncQueued);
    if (navigator.onLine && joined) syncQueued();
    return () => window.removeEventListener("online", syncQueued);
  }, [joined, sendTurn, toast]);

  function applyTemplate(agentIds: string[]) {
    const ids = employees.filter((e) => agentIds.includes(e.id)).map((e) => e.id);
    if (ids.length) setSelected(ids);
  }

  async function previewCamera() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      stream.getAudioTracks().forEach((t) => { t.enabled = true; });
      streamRef.current = stream;
      setLocalStream(stream);
      if (preVideoRef.current) preVideoRef.current.srcObject = stream;
      return true;
    } catch {
      setError("Camera/mic access denied — you can still type in the meeting.");
      return false;
    }
  }

  async function join() {
    if (!selected.length) {
      setError("Select at least one AI teammate.");
      return;
    }
    blessSpeechAudioSync();
    setError("");
    const id = roomId || crypto.randomUUID();
    setRoomId(id);
    try {
      await joinRoom(id, {
        inviteUserIds: invitedUsers,
        camOn: streamRef.current?.getVideoTracks()[0]?.enabled ?? false,
        micOn: true,
        title: "FoundrOS Meeting",
      });
    } catch (err: any) {
      setError(err.message || "Could not join room");
      return;
    }
    setJoined(true);
    setCamOn(streamRef.current?.getVideoTracks()[0]?.enabled ?? true);
    setTeamMicOn(true);
    requestAnimationFrame(() => {
      if (videoRef.current && streamRef.current) videoRef.current.srcObject = streamRef.current;
    });
  }

  async function leave() {
    speech.stop();
    live.stop();
    await stopScreenShare().catch(() => {});
    if (roomId) await leaveRoom(roomId).catch(() => {});
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    cameraTrackRef.current = null;
    setLocalStream(null);
    setJoined(false);
    setCaption(null);
    setScreenSharing(false);
  }

  function refreshLocalStream() {
    const stream = streamRef.current;
    if (!stream) return;
    setLocalStream(new MediaStream(stream.getTracks()));
  }

  async function stopScreenShare() {
    const stream = streamRef.current;
    if (!stream) return;
    screenTrackRef.current?.stop();
    screenTrackRef.current = null;
    for (const track of stream.getVideoTracks()) {
      if (track !== cameraTrackRef.current) {
        stream.removeTrack(track);
      }
    }
    const cam = cameraTrackRef.current;
    if (cam && !stream.getVideoTracks().includes(cam)) {
      cam.enabled = camOn;
      stream.addTrack(cam);
    }
    refreshLocalStream();
    setScreenSharing(false);
    if (roomId) updateRoomMedia(roomId, camOn, teamMicOn);
  }

  async function toggleScreenShare() {
    const stream = streamRef.current;
    if (!stream) return;
    if (screenSharing) {
      await stopScreenShare();
      return;
    }
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const screenTrack = display.getVideoTracks()[0];
      if (!screenTrack) return;
      screenTrackRef.current = screenTrack;
      screenTrack.onended = () => { void stopScreenShare(); };

      const currentVideo = stream.getVideoTracks()[0];
      if (currentVideo && currentVideo !== screenTrack) {
        if (!cameraTrackRef.current) cameraTrackRef.current = currentVideo;
        stream.removeTrack(currentVideo);
        currentVideo.enabled = false;
      }
      stream.addTrack(screenTrack);
      refreshLocalStream();
      setScreenSharing(true);
      setCamOn(true);
      if (roomId) updateRoomMedia(roomId, true, teamMicOn);
    } catch {
      /* user cancelled picker */
    }
  }

  function toggleCam() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (track) {
      track.enabled = !track.enabled;
      setCamOn(track.enabled);
      if (roomId) updateRoomMedia(roomId, track.enabled, teamMicOn);
    }
  }

  function toggleTeamMic() {
    blessSpeechAudioSync();
    const track = streamRef.current?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setTeamMicOn(track.enabled);
    if (roomId) updateRoomMedia(roomId, camOn, track.enabled);
  }

  async function sendText(e: React.FormEvent) {
    e.preventDefault();
    if (!typed.trim() || thinking) return;
    blessSpeechAudioSync();
    const text = typed.trim();
    setTyped("");
    speech.stop();
    setCaption(null);
    const form = new FormData();
    form.append("text", text);
    await sendTurn(form);
  }

  function statusText() {
    if (!teamMicOn) return "Muted";
    if (userSpeaking) return "You're speaking…";
    if (thinking) return "Thinking…";
    if (aiSpeaking) return "AI speaking — talk to interrupt";
    if (hasLiveHumans) return "Live with team · just talk to AI";
    return "Live · just talk to AI";
  }

  if (!joined) {
    return (
      <div className="meeting-layout page-enter voice-mobile">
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
              Pick AI teammates who will respond in the room, and invite human org members to join you.
            </p>
            <div className="meet-templates">
              <span className="picker-head">Templates</span>
              <div className="template-grid">
                {MEETING_TEMPLATES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className="template-card"
                    onClick={() => applyTemplate(t.agents)}
                  >
                    <strong>{t.label}</strong>
                    <span className="text-caption">{t.description}</span>
                  </button>
                ))}
              </div>
            </div>
            {queuedCount > 0 && (
              <p className="offline-queue-hint">{queuedCount} message{queuedCount === 1 ? "" : "s"} queued — will sync when online</p>
            )}
            <div className="meet-picker">
              <div className="picker-head">
                <span>AI teammates</span>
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

            {orgMembers.filter((m) => !m.isYou).length > 0 && (
              <div className="meet-picker">
                <div className="picker-head">
                  <span>Human teammates</span>
                  <span className="picker-hint">Shown in your meeting room</span>
                </div>
                <div className="picker-grid users">
                  {orgMembers.filter((m) => !m.isYou).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={`picker-item user ${invitedUsers.includes(m.id) ? "picked" : ""}`}
                      onClick={() =>
                        setInvitedUsers((s) =>
                          s.includes(m.id) ? s.filter((x) => x !== m.id) : [...s, m.id]
                        )
                      }
                    >
                      <span className="picker-initial">{m.name[0]?.toUpperCase()}</span>
                      <span className="picker-name">{m.name}</span>
                      <span className="picker-role">{m.role}</span>
                    </button>
                  ))}
                </div>
                <p className="picker-note">
                  Invited teammates get a ringing notification. When they accept, they appear live with camera in the room.
                </p>
              </div>
            )}

            <p className="lobby-summary">
              {selected.length} AI · {liveHumans.length + pendingHumans.length + 1} human{(liveHumans.length + pendingHumans.length) ? "s" : ""} in room
            </p>
            {error && <div className="banner">{error}</div>}
            <button className="btn join-btn" type="button" disabled={!selected.length} onClick={join}>
              Join with selected ({selected.length + liveHumans.length + pendingHumans.length + 1})
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="meet voice-mobile">
      <div className="meet-stage">
        {!voiceReady && (
          <div className="meet-note">Add Deepgram or Sarvam keys in Settings for speech-to-text and lifelike voices.</div>
        )}
        {joined && teamMicOn && live.connected && !thinking && !aiSpeaking && (
          <div className="meet-note">Just talk — AI teammates listen automatically.</div>
        )}
        {error && <div className="meet-note err">{error}</div>}

        <div className={`meet-grid g-${Math.min(tileCount, 6)}`}>
          <div className={`m-tile you ${userSpeaking ? "live" : ""}`}>
            <video ref={videoRef} autoPlay playsInline muted style={{ display: camOn || screenSharing ? "block" : "none" }} />
            {!camOn && !screenSharing && (
              <div className="m-avatar-fallback">
                <Icon name="user" size={40} />
              </div>
            )}
            <div className="m-name">
              You {userSpeaking && <span className="rec-dot" />}
            </div>
            {!camOn && !screenSharing && <span className="m-mic-off">cam off</span>}
            {screenSharing && <span className="m-mic-off">sharing screen</span>}
            {!teamMicOn && <span className="m-mic-off">muted</span>}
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

          {liveHumans.map((m) => {
            const remote = getRemoteStreams().get(m.userId);
            const name = orgMembers.find((x) => x.id === m.userId)?.name || m.name;
            return (
              <div key={`${m.userId}-${remoteVersion}`} className={`m-tile human-live ${m.camOn || m.micOn ? "live" : ""}`}>
                {remote && <RemoteMedia stream={remote} className="m-ava human-video" showVideo={m.camOn} />}
                {!m.camOn && (
                  <div className="m-avatar-fallback">{name[0]?.toUpperCase()}</div>
                )}
                <div className="m-name">
                  {name}
                  <span className="m-provider live-tag">{m.micOn ? "Live" : "Muted"}</span>
                </div>
              </div>
            );
          })}

          {pendingHumans.map((m) => (
            <div key={m.id} className="m-tile invited ringing">
              <div className="m-avatar-fallback">{m.name[0]?.toUpperCase()}</div>
              <div className="m-name">
                {m.name}
                <span className="m-provider">Ringing…</span>
              </div>
            </div>
          ))}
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
            className={`round ${teamMicOn ? "active" : "off"}`}
            onClick={toggleTeamMic}
            title={teamMicOn ? "Mute mic" : "Unmute mic"}
          >
            <Icon name={teamMicOn ? "mic" : "mic-off"} size={22} />
          </button>
          <button type="button" className={`round ${camOn && !screenSharing ? "" : "off"}`} onClick={toggleCam} title="Camera" disabled={screenSharing}>
            <Icon name={camOn && !screenSharing ? "camera" : "camera-off"} size={22} />
          </button>
          <button
            type="button"
            className={`round ${screenSharing ? "active" : ""}`}
            onClick={() => void toggleScreenShare()}
            title={screenSharing ? "Stop sharing" : "Share screen"}
          >
            <Icon name={screenSharing ? "screen-off" : "screen"} size={22} />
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
          <Link to="/meeting/external" className="bar-link small" title="GMeet/Zoom bot (Tier 2)">
            External
          </Link>
          <span className={`meet-status ${userSpeaking ? "rec" : aiSpeaking ? "spk" : teamMicOn && live.connected ? "live" : ""}`}>
            {statusText()}
          </span>
        </div>
      </div>
    </div>
  );
}
