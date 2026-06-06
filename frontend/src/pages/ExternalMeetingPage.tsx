import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Icon } from "../components/Icons";
import { api } from "../api/client";
import { useAudioQueue } from "../hooks/useAudioQueue";

type Session = {
  id: string;
  status: string;
  botStatus?: string;
  botError?: string | null;
  platform: string;
  meetingUrl?: string;
  hostSpeakerLabel: string;
  botToken: string;
  transcript: { speaker: string; text: string; is_host?: boolean; at?: string }[];
  lineCount: number;
};

type TurnResult = {
  mode: "listen" | "speak";
  triggered: boolean;
  reason?: string;
  target?: string;
  speak?: { id: string; name: string; text: string; audio: string | null };
  replies?: { id: string; name: string; text: string; audio: string | null }[];
};

const EXAMPLES = [
  "Maya, what's our pricing for schools?",
  "All — any objections to the timeline?",
  "We should ask Maya from accounting about the invoice.",
  "Okay team, let's sync on next steps.",
];

export default function ExternalMeetingPage() {
  const [session, setSession] = useState<Session | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [line, setLine] = useState("");
  const [busy, setBusy] = useState(false);
  const [lastResult, setLastResult] = useState<TurnResult | null>(null);
  const [error, setError] = useState("");
  const [meetingUrl, setMeetingUrl] = useState("");
  const logRef = useRef<HTMLDivElement>(null);
  const speech = useAudioQueue();

  useEffect(() => {
    api<{ enabled: boolean }>("/plugins/external-meeting/status")
      .then((d) => setEnabled(d.enabled))
      .catch(() => setEnabled(false));
  }, []);

  const refreshSession = useCallback(async (id: string) => {
    const s = await api<Session>(`/plugins/external-meeting/sessions/${id}`);
    setSession(s);
  }, []);

  const startSession = async () => {
    setError("");
    setBusy(true);
    try {
      const s = await api<Session>("/plugins/external-meeting/sessions", {
        method: "POST",
        body: JSON.stringify({
          meetingUrl: meetingUrl.trim() || null,
          platform: meetingUrl.includes("zoom") ? "zoom" : meetingUrl.includes("meet") ? "google_meet" : "simulate",
        }),
      });
      setSession(s);
      setLastResult(null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not start session");
    } finally {
      setBusy(false);
    }
  };

  const sendLine = async (text: string, forceSpeak = false) => {
    if (!session || !text.trim()) return;
    setError("");
    setBusy(true);
    try {
      const result = await api<TurnResult>("/plugins/external-meeting/simulate", {
        method: "POST",
        body: JSON.stringify({
          sessionId: session.id,
          speaker: session.hostSpeakerLabel || "Host",
          text: text.trim(),
          isHost: true,
          forceSpeak,
        }),
      });
      setLastResult(result);
      await refreshSession(session.id);

      if (result.mode === "speak" && result.replies?.length) {
        await speech.play(
          result.replies.map((r) => ({
            id: r.id,
            name: r.name,
            text: r.text,
            audio: r.audio,
          })),
        );
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Simulate failed");
    } finally {
      setBusy(false);
      setLine("");
    }
  };

  const endSession = async () => {
    if (!session) return;
    setBusy(true);
    try {
      const s = await api<Session>(`/plugins/external-meeting/sessions/${session.id}/end`, {
        method: "POST",
      });
      setSession(s);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not end session");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [session?.transcript.length]);

  if (enabled === false) {
    return (
      <div className="page external-meeting-page">
        <header className="page-header">
          <Link to="/meeting" className="back-link">
            <Icon name="arrow-left" /> Meeting
          </Link>
          <h1>External meeting bot</h1>
        </header>
        <p className="muted">
          Plugin is unplugged. Set <code>EXTERNAL_MEETING_ENABLED=true</code> in backend env and restart.
        </p>
      </div>
    );
  }

  return (
    <div className="page external-meeting-page">
      <header className="page-header">
        <Link to="/meeting" className="back-link">
          <Icon name="arrow-left" /> Meeting
        </Link>
        <h1>External meeting — Tier 2</h1>
        <p className="muted">
          Maya listens by default. Say <strong>Maya</strong> or <strong>all</strong> to invoke speech (host only).
          Or message Maya: &quot;Join my 3pm meet&quot; / &quot;Join now https://meet.google.com/…&quot;
        </p>
      </header>

      {!session ? (
        <section className="card glass-panel" style={{ maxWidth: 520 }}>
          <h2>Start bot session</h2>
          <p className="muted small">
            Paste a GMeet/Zoom link — Maya joins via self-hosted Playwright bot. Or use chat: &quot;Join my 3pm meet&quot;.
          </p>
          <input
            className="input"
            placeholder="https://meet.google.com/… or zoom.us/j/…"
            value={meetingUrl}
            onChange={(e) => setMeetingUrl(e.target.value)}
          />
          <button type="button" className="btn primary" disabled={busy} onClick={startSession}>
            {busy ? "Starting…" : "Start session"}
          </button>
        </section>
      ) : (
        <>
          <section className="card glass-panel external-meeting-status">
            <div className="row spread">
              <div>
                <span className={`pill ${session.status === "active" ? "pill-ok" : ""}`}>{session.status}</span>
                {session.botStatus && (
                  <span className={`pill ${session.botStatus === "in_meeting" ? "pill-ok" : ""}`} style={{ marginLeft: 6 }}>
                    bot: {session.botStatus}
                  </span>
                )}
                <span className="muted small"> · {session.platform}</span>
              </div>
              {session.status === "active" && (
                <button type="button" className="btn ghost small" disabled={busy} onClick={endSession}>
                  End session
                </button>
              )}
            </div>
            {session.botError && <p className="error-banner small">{session.botError}</p>}
            {session.meetingUrl && (
              <p className="small truncate" title={session.meetingUrl}>
                {session.meetingUrl}
              </p>
            )}
            <p className="small muted">
              Self-hosted bot — no Recall.ai. Chat Maya: &quot;Join my 3pm meet&quot;
            </p>
          </section>

          <section className="card glass-panel">
            <h2>Simulate host line</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendLine(line);
              }}
            >
              <input
                className="input"
                placeholder='Try: "Maya, draft next steps"'
                value={line}
                onChange={(e) => setLine(e.target.value)}
                disabled={busy || session.status !== "active"}
              />
              <div className="row gap" style={{ marginTop: 8, flexWrap: "wrap" }}>
                <button type="submit" className="btn primary" disabled={busy || !line.trim() || session.status !== "active"}>
                  {busy ? "Processing…" : "Send as host"}
                </button>
              </div>
            </form>
            <div className="example-chips" style={{ marginTop: 12 }}>
              {EXAMPLES.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  className="chip"
                  disabled={busy || session.status !== "active"}
                  onClick={() => sendLine(ex)}
                >
                  {ex.slice(0, 42)}…
                </button>
              ))}
            </div>
          </section>

          {lastResult && (
            <section className={`card glass-panel ${lastResult.mode === "speak" ? "speak-result" : ""}`}>
              <h3>{lastResult.mode === "speak" ? "Maya spoke" : "Listening"}</h3>
              {lastResult.reason && lastResult.mode === "listen" && (
                <p className="muted small">Reason: {lastResult.reason}</p>
              )}
              {lastResult.speak && <p>{lastResult.speak.text}</p>}
            </section>
          )}

          <section className="card glass-panel">
            <h2>Transcript ({session.lineCount})</h2>
            <div className="external-meeting-log" ref={logRef}>
              {session.transcript.length === 0 && <p className="muted">No lines yet.</p>}
              {session.transcript.map((row, i) => (
                <div key={i} className="log-line">
                  <strong>{row.speaker}</strong>: {row.text}
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {error && <p className="error-banner">{error}</p>}
    </div>
  );
}
