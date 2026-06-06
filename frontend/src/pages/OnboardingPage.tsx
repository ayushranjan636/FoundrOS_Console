import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, setToken } from "../api/client";

type Step = "choose" | "create" | "join" | "invite" | "team" | "providers" | "profile" | "done";

export default function OnboardingPage() {
  const nav = useNavigate();
  const [searchParams] = useSearchParams();
  const inviteToken = searchParams.get("invite") || "";
  const [step, setStep] = useState<Step>(inviteToken ? "invite" : "choose");
  const [error, setError] = useState("");
  const [orgName, setOrgName] = useState("");
  const [orgCode, setOrgCode] = useState("");
  const [createdCode, setCreatedCode] = useState("");
  const [catalog, setCatalog] = useState<any[]>([]);
  const [selected, setSelected] = useState<string[]>(["maya", "riya"]);
  const [profile, setProfile] = useState({ name: "", description: "", website: "", product: "", whatWeDo: "" });
  const [openaiKey, setOpenaiKey] = useState("");

  useEffect(() => {
    api<any>("/orgs/catalog").then((d) => setCatalog(d.catalog || []));
    if (inviteToken) return;
    api<any>("/orgs/me")
      .then((d) => {
        if (d.org.onboardingDone) nav("/");
        else if (d.org.onboardingStep >= 1) setStep(d.org.onboardingStep === 1 ? "team" : d.org.onboardingStep === 2 ? "providers" : "profile");
        setProfile((p) => ({ ...p, name: d.org.name || p.name }));
      })
      .catch(() => {});
  }, [nav, inviteToken]);

  async function acceptInvite() {
    setError("");
    try {
      const d = await api<any>("/orgs/join", { method: "POST", body: JSON.stringify({ inviteToken }) });
      if (d.token) setToken(d.token);
      if (d.onboardingDone) nav("/");
      else setError("This organization is still being set up. Ask the owner to finish onboarding.");
    } catch (e: any) {
      setError(e.message || "Could not accept invite.");
    }
  }

  async function createOrg() {
    setError("");
    const d = await api<any>("/orgs/create", { method: "POST", body: JSON.stringify({ name: orgName }) });
    if (d.token) setToken(d.token);
    setCreatedCode(d.orgCode);
    setStep("team");
  }

  async function joinOrg() {
    setError("");
    const d = await api<any>("/orgs/join", { method: "POST", body: JSON.stringify({ orgCode }) });
    if (d.token) setToken(d.token);
    if (d.onboardingDone) nav("/");
    else setError("Organization setup not complete yet.");
  }

  async function saveTeam() {
    await api("/orgs/onboarding/team", { method: "POST", body: JSON.stringify({ templateIds: selected }) });
    setStep("providers");
  }

  async function saveProviders() {
    await api("/orgs/onboarding/providers", {
      method: "POST",
      body: JSON.stringify({
        providers: [
          { type: "llm", provider: "openai", model: "gpt-4o-mini", apiKey: openaiKey, isDefault: true },
          { type: "tts", provider: "sarvam", model: "bulbul:v2", apiKey: "", isDefault: true },
        ],
      }),
    });
    setStep("profile");
  }

  async function saveProfile() {
    await api("/orgs/onboarding/profile", { method: "POST", body: JSON.stringify(profile) });
    setStep("done");
  }

  return (
    <div className="onboard">
      <div className="onboard-card lg-surface panel-shine page-enter">
        <div className="auth-brand" style={{ marginBottom: 20 }}>
          <div className="brand-mark">F</div>
        </div>
        {error && <div className="banner">{error}</div>}
        {step === "choose" && (
          <>
            <h1>Welcome</h1>
            <p className="ob-sub">Create or join an organization. Everything is stored in the database.</p>
            <div className="ob-actions">
              <button className="btn" onClick={() => setStep("create")}>Create organization</button>
              <button className="btn ghost" onClick={() => setStep("join")}>Join with Org ID</button>
            </div>
          </>
        )}
        {step === "create" && (
          <>
            <h2>Create organization</h2>
            <div className="field"><label>Name</label><input value={orgName} onChange={(e) => setOrgName(e.target.value)} /></div>
            <div className="ob-actions"><button className="btn ghost" onClick={() => setStep("choose")}>Back</button><button className="btn" onClick={createOrg}>Continue</button></div>
          </>
        )}
        {step === "invite" && (
          <>
            <h2>Team invite</h2>
            <p className="ob-sub">You were invited to join a workspace on FoundrOS. Sign in with the email that received the invite, then accept below.</p>
            <div className="ob-actions">
              <button className="btn" onClick={acceptInvite}>Accept invite</button>
              <button className="btn ghost" onClick={() => setStep("choose")}>Create or join another org</button>
            </div>
          </>
        )}
        {step === "join" && (
          <>
            <h2>Join organization</h2>
            <div className="field"><label>Org ID</label><input value={orgCode} onChange={(e) => setOrgCode(e.target.value.toUpperCase())} /></div>
            <div className="ob-actions"><button className="btn ghost" onClick={() => setStep("choose")}>Back</button><button className="btn" onClick={joinOrg}>Join</button></div>
          </>
        )}
        {step === "team" && (
          <>
            <h2>Pick your AI team</h2>
            {createdCode && <p className="ob-code">Org ID: <strong>{createdCode}</strong></p>}
            <div className="ob-team stagger">
              {catalog.map((e) => (
                <div key={e.templateId} className={`ob-member ${selected.includes(e.templateId) ? "picked" : ""}`} onClick={() => setSelected((s) => s.includes(e.templateId) ? s.filter((x) => x !== e.templateId) : [...s, e.templateId])}>
                  <img src={e.avatar} alt={e.name} />
                  <div><div className="ob-name">{e.name}</div><div className="ob-role">{e.role}</div></div>
                </div>
              ))}
            </div>
            <button className="btn" onClick={saveTeam}>Continue</button>
          </>
        )}
        {step === "providers" && (
          <>
            <h2>API keys</h2>
            <div className="field"><label>OpenAI key</label><input type="password" value={openaiKey} onChange={(e) => setOpenaiKey(e.target.value)} placeholder="sk-..." /></div>
            <div className="ob-actions"><button className="btn ghost" onClick={() => setStep("team")}>Back</button><button className="btn" onClick={saveProviders}>Continue</button></div>
          </>
        )}
        {step === "profile" && (
          <>
            <h2>Company profile</h2>
            {(["name", "description", "website", "product", "whatWeDo"] as const).map((k) => (
              <div className="field" key={k}><label>{k}</label><input value={profile[k]} onChange={(e) => setProfile({ ...profile, [k]: e.target.value })} /></div>
            ))}
            <button className="btn" onClick={saveProfile}>Finish</button>
          </>
        )}
        {step === "done" && (
          <>
            <h2>Setup complete</h2>
            <button className="btn" onClick={() => nav("/")}>Go to office</button>
          </>
        )}
      </div>
    </div>
  );
}
