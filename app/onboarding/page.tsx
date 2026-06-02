"use client";

import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

interface CatalogItem {
  templateId: string;
  name: string;
  role: string;
  department: string;
  emoji: string;
  isManager: boolean;
  roleDescription: string;
  bestFor: string[];
  avatar: string;
  color: string;
  gender: string;
  defaultProvider: string;
}

type Step = "choose" | "create" | "join" | "team" | "providers" | "profile" | "done";

export default function OnboardingPage() {
  const { data: session, update } = useSession();
  const router = useRouter();
  const [step, setStep] = useState<Step>("choose");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [orgName, setOrgName] = useState("");
  const [orgCode, setOrgCode] = useState("");
  const [createdCode, setCreatedCode] = useState("");
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [selected, setSelected] = useState<string[]>(["maya", "riya"]);
  const [descOpen, setDescOpen] = useState<string | null>(null);
  const [providers, setProviders] = useState([
    { type: "llm", provider: "openai", model: "gpt-4o-mini", apiKey: "", isDefault: true },
    { type: "llm", provider: "anthropic", model: "claude-3-5-sonnet-latest", apiKey: "", isDefault: false },
    { type: "llm", provider: "gemini", model: "gemini-1.5-flash", apiKey: "", isDefault: false },
    { type: "tts", provider: "sarvam", model: "bulbul:v3", apiKey: "", isDefault: true },
    { type: "stt", provider: "sarvam", model: "saarika:v2.5", apiKey: "", isDefault: true },
  ]);
  const [profile, setProfile] = useState({
    name: "",
    website: "",
    description: "",
    product: "",
    whatWeDo: "",
    logo: "",
  });

  useEffect(() => {
    fetch("/api/catalog")
      .then((r) => r.json())
      .then((d) => setCatalog(d.catalog || []));
    fetch("/api/org/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        if (d.org.onboardingDone) {
          router.push("/");
          return;
        }
        setProfile((p) => ({ ...p, name: d.org.name || p.name }));
        if (d.org.onboardingStep >= 1) setStep(d.org.onboardingStep === 1 ? "team" : d.org.onboardingStep === 2 ? "providers" : "profile");
      })
      .catch(() => {});
  }, [router]);

  async function refreshSession(orgId: string, orgCode: string, role: string, onboardingDone: boolean) {
    await update({ orgId, orgCode, orgRole: role, onboardingDone });
    router.refresh();
  }

  async function createOrg() {
    setLoading(true);
    setError("");
    try {
      const r = await fetch("/api/org/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: orgName }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(d.error || "Could not create organization. Please try again.");
        return;
      }
      setCreatedCode(d.orgCode);
      setProfile((p) => ({ ...p, name: d.name }));
      await refreshSession(d.orgId, d.orgCode, "owner", false);
      setStep("team");
    } catch {
      setError("Network error. Is the dev server running?");
    } finally {
      setLoading(false);
    }
  }

  async function joinOrg() {
    setLoading(true);
    setError("");
    try {
      const r = await fetch("/api/org/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orgCode }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(d.error || "Could not join organization.");
        return;
      }
      await refreshSession(d.orgId, d.orgCode, "member", d.onboardingDone);
      if (d.onboardingDone) {
        router.push("/");
      } else {
        setError("This organization hasn't finished setup yet. Ask the owner to complete onboarding.");
      }
    } catch {
      setError("Network error. Is the dev server running?");
    } finally {
      setLoading(false);
    }
  }

  async function saveTeam() {
    setLoading(true);
    const r = await fetch("/api/onboarding/team", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ templateIds: selected }),
    });
    const d = await r.json();
    setLoading(false);
    if (!r.ok) return setError(d.error);
    setStep("providers");
  }

  async function saveProviders() {
    setLoading(true);
    const r = await fetch("/api/onboarding/providers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providers: providers.filter((p) => p.apiKey || p.isDefault) }),
    });
    const d = await r.json();
    setLoading(false);
    if (!r.ok) return setError(d.error);
    setStep("profile");
  }

  async function saveProfile() {
    setLoading(true);
    const r = await fetch("/api/onboarding/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile),
    });
    const d = await r.json();
    setLoading(false);
    if (!r.ok) return setError(d.error);
    await refreshSession(session?.orgId || "", session?.orgCode || createdCode, "owner", true);
    setStep("done");
  }

  function toggle(id: string) {
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }

  return (
    <div className="onboard">
      <div className="onboard-card">
        <div className="onboard-steps">
          {["choose", "team", "providers", "profile", "done"].map((s, i) => (
            <span key={s} className={`ob-step ${step === s ? "active" : ""}`}>{i + 1}</span>
          ))}
        </div>

        {error && <div className="banner">{error}</div>}

        {step === "choose" && (
          <>
            <h1>Welcome{session?.user?.name ? `, ${session.user.name.split(" ")[0]}` : ""}</h1>
            <p className="ob-sub">Create a new organization or join an existing one with an Org ID. All data stays on this machine.</p>
            <div className="ob-actions">
              <button className="btn" onClick={() => setStep("create")}>Create organization</button>
              <button className="btn ghost" onClick={() => setStep("join")}>Join with Org ID</button>
            </div>
          </>
        )}

        {step === "create" && (
          <>
            <h2>Create your organization</h2>
            <div className="field">
              <label>Organization name</label>
              <input value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="FoundrOS" />
            </div>
            <div className="ob-actions">
              <button className="btn ghost" onClick={() => setStep("choose")}>Back</button>
              <button className="btn" disabled={loading || !orgName.trim()} onClick={createOrg}>
                {loading ? "Creating…" : "Continue"}
              </button>
            </div>
          </>
        )}

        {step === "join" && (
          <>
            <h2>Join organization</h2>
            <div className="field">
              <label>Organization ID</label>
              <input value={orgCode} onChange={(e) => setOrgCode(e.target.value.toUpperCase())} placeholder="SLATE-ABC123" />
            </div>
            <div className="ob-actions">
              <button className="btn ghost" onClick={() => setStep("choose")}>Back</button>
              <button className="btn" disabled={loading || !orgCode.trim()} onClick={joinOrg}>Join</button>
            </div>
          </>
        )}

        {step === "team" && (
          <>
            <h2>Pick your AI team</h2>
            <p className="ob-sub">Select managers & employees. Tap <strong>Describe role</strong> to see what each does.</p>
            {createdCode && <p className="ob-code">Your Org ID: <strong>{createdCode}</strong> — share this so teammates can join.</p>}
            <div className="ob-team">
              {catalog.map((e) => (
                <div
                  key={e.templateId}
                  className={`ob-member ${selected.includes(e.templateId) ? "picked" : ""}`}
                  onClick={() => toggle(e.templateId)}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={e.avatar} alt={e.name} />
                  <div>
                    <div className="ob-name">{e.name} {e.isManager && <span className="boss-tag">Manager</span>}</div>
                    <div className="ob-role">{e.role}</div>
                    <button
                      type="button"
                      className="ob-desc-btn"
                      onClick={(ev) => { ev.stopPropagation(); setDescOpen(descOpen === e.templateId ? null : e.templateId); }}
                    >
                      Describe role
                    </button>
                    {descOpen === e.templateId && (
                      <div className="ob-desc">{e.roleDescription}<br /><small>{e.bestFor.join(" · ")}</small></div>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <div className="ob-actions">
              <button className="btn" disabled={loading || selected.length < 1} onClick={saveTeam}>Continue</button>
            </div>
          </>
        )}

        {step === "providers" && (
          <>
            <h2>AI models & voice services</h2>
            <p className="ob-sub">Add API keys for LLM, TTS, and STT. You can map different models per employee later in Settings.</p>
            {providers.map((p, i) => (
              <div key={`${p.type}-${p.provider}`} className="field">
                <label>{p.type.toUpperCase()} · {p.provider} {p.model && `(${p.model})`}</label>
                <input
                  type="password"
                  placeholder="API key (optional now — add in Settings later)"
                  value={p.apiKey}
                  onChange={(e) => {
                    const next = [...providers];
                    next[i] = { ...p, apiKey: e.target.value };
                    setProviders(next);
                  }}
                />
              </div>
            ))}
            <div className="ob-actions">
              <button className="btn ghost" onClick={() => setStep("team")}>Back</button>
              <button className="btn" disabled={loading} onClick={saveProviders}>Continue</button>
            </div>
          </>
        )}

        {step === "profile" && (
          <>
            <h2>About your company</h2>
            {[
              ["name", "Company name"],
              ["website", "Website"],
              ["product", "Product"],
              ["description", "Description"],
              ["whatWeDo", "What you do"],
              ["logo", "Logo URL"],
            ].map(([k, label]) => (
              <div className="field" key={k}>
                <label>{label}</label>
                {k === "description" || k === "whatWeDo" ? (
                  <textarea
                    value={(profile as any)[k]}
                    onChange={(e) => setProfile({ ...profile, [k]: e.target.value })}
                    rows={3}
                  />
                ) : (
                  <input
                    value={(profile as any)[k]}
                    onChange={(e) => setProfile({ ...profile, [k]: e.target.value })}
                  />
                )}
              </div>
            ))}
            <div className="ob-actions">
              <button className="btn ghost" onClick={() => setStep("providers")}>Back</button>
              <button className="btn" disabled={loading} onClick={saveProfile}>Finish setup</button>
            </div>
          </>
        )}

        {step === "done" && (
          <>
            <h2>Setup complete</h2>
            <p className="ob-sub">Org ID: <strong>{createdCode || session?.orgCode}</strong></p>
            <p>Your AI team is ready. Invite teammates with the Org ID, then start chatting or hop into a meeting.</p>
            <button className="btn" onClick={() => router.push("/")}>Go to office</button>
          </>
        )}
      </div>
    </div>
  );
}
