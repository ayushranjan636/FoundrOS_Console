import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useToast } from "../components/Toast";
import IntegrationConnectModal from "../components/IntegrationConnectModal";
import { formatDateTimeIST } from "../lib/formatTime";
import { compressLogoFile } from "../lib/compressLogo";

type Plugin = { type: string; provider: string; label: string; models: string[]; keySet?: boolean };
type EmployeeMapping = {
  templateId: string;
  name: string;
  role: string;
  avatar: string;
  provider: string;
  llmModel: string;
  voice: string;
  isManager: boolean;
};

type TeamMember = {
  templateId: string;
  name: string;
  role: string;
  department: string;
  avatar: string;
  isManager: boolean;
  roleDescription: string;
  bestFor: string[];
  enabled: boolean;
};

const LLM_PROVIDERS = ["openai", "anthropic", "gemini", "grok"];
const VOICES = ["priya", "suhani", "shubh", "ritu", "ashutosh", "kavya", "maitri"];
const GOOGLE_PROVIDERS = new Set(["google_sheets", "google_docs", "google_drive", "gmail", "youtube"]);

type CatalogItem = {
  provider: string;
  label: string;
  category: string;
  description: string;
  oauthConfigured?: boolean;
  connectType?: "oauth" | "api_key";
  status?: string;
  account?: string | null;
};

export default function SettingsPage() {
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabFromUrl = searchParams.get("tab");
  const validTabs = ["company", "team", "ai-team", "plugins", "agents", "automation", "integrations", "health"] as const;
  type Tab = (typeof validTabs)[number];
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [company, setCompany] = useState({
    name: "",
    description: "",
    website: "",
    product: "",
    whatWeDo: "",
    tagline: "",
    shortPitch: "",
    oneLiner: "",
    enableVisuals: true,
    budgetInr: 0,
    logo: "",
  });
  const [retrainBusy, setRetrainBusy] = useState(false);
  const [companyTrainedAt, setCompanyTrainedAt] = useState<string | null>(null);
  const [teamCatalog, setTeamCatalog] = useState<TeamMember[]>([]);
  const [plugins, setPlugins] = useState<Plugin[]>([]);
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [models, setModels] = useState<Record<string, string>>({});
  const [keySet, setKeySet] = useState<Record<string, boolean>>({});
  const [mappings, setMappings] = useState<EmployeeMapping[]>([]);
  const [tab, setTab] = useState<Tab>(validTabs.includes(tabFromUrl as Tab) ? (tabFromUrl as Tab) : "company");
  const [automation, setAutomation] = useState({
    standupTime: "20:00",
    standupEnabled: true,
    autopilotStandup: true,
    proactiveIdeasEnabled: true,
  });
  const [google, setGoogle] = useState<{
    oauthConfigured: boolean;
    connected: boolean;
    email: string | null;
  }>({ oauthConfigured: false, connected: false, email: null });
  const [googleBusy, setGoogleBusy] = useState(false);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [connectModal, setConnectModal] = useState<{
    provider: string;
    label: string;
    connectType: "oauth" | "api_key";
    account?: string | null;
  } | null>(null);
  const [categories, setCategories] = useState<Record<string, string>>({});
  const [webhook, setWebhook] = useState({
    enabled: false,
    outboundUrl: "",
    outboundSecret: "",
    inboundUrl: "",
    events: ["chat", "task", "standup", "meeting"],
    lastStatus: null as string | null,
    lastAt: null as string | null,
  });
  const [health, setHealth] = useState<any>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [humanTeam, setHumanTeam] = useState<{
    orgCode: string;
    orgName: string;
    canManage: boolean;
    yourRole: string;
    yourPermissions: string[];
    members: { id: string; name: string; email: string; role: string; isYou: boolean; permissions: string[] }[];
    invites: { id: string; email: string; role: string; inviteLink: string; invitedBy: string }[];
    roles: { id: string; label: string; permissions: string[] }[];
  } | null>(null);
  const [teamLoading, setTeamLoading] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("member");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [lastInviteLink, setLastInviteLink] = useState("");

  useEffect(() => {
    let cancelled = false;
    const timeout = window.setTimeout(() => {
      if (!cancelled) {
        setLoading(false);
        toast("Settings load timed out — try refreshing", "err");
      }
    }, 25_000);

    api<any>("/orgs/settings")
      .then(async (d) => {
        if (cancelled) return;
        let logo = d.companyLogo || "";
        if (!logo && d.hasLogo) {
          try {
            const lg = await api<any>("/orgs/logo");
            logo = lg.companyLogo || "";
          } catch {
            /* logo optional */
          }
        }
        if (cancelled) return;
        setCompany({
          name: d.companyName || "",
          description: d.companyDescription || "",
          website: d.website || "",
          product: d.product || "",
          whatWeDo: d.whatWeDo || "",
          tagline: d.tagline || "",
          shortPitch: d.shortPitch || "",
          oneLiner: d.oneLiner || "",
          enableVisuals: d.enableVisuals ?? true,
          budgetInr: d.budgetInr || 0,
          logo,
        });
        if (d.logoTooLarge && !logo) {
          toast("Logo loaded separately — re-save to compress it for faster loads", "err");
        }
        setCompanyTrainedAt(d.companyTrainedAt || null);
        setTeamCatalog(d.teamCatalog || []);
        setPlugins(d.availablePlugins || []);
        const ks: Record<string, boolean> = {};
        const ms: Record<string, string> = {};
        for (const p of d.providers || []) {
          const k = `${p.type}:${p.provider}`;
          ks[k] = p.keySet;
          if (p.model) ms[k] = p.model;
        }
        setKeySet(ks);
        setModels(ms);
        setMappings(d.employeeMappings || []);
      })
      .catch((e) => toast(e.message, "err"))
      .finally(() => {
        cancelled = true;
        window.clearTimeout(timeout);
        setLoading(false);
      });
    api<any>("/workspace/automation/settings")
      .then((d) => {
        setAutomation({
          standupTime: d.standupTime || "20:00",
          standupEnabled: d.standupEnabled ?? true,
          autopilotStandup: d.autopilotStandup ?? true,
          proactiveIdeasEnabled: d.proactiveIdeasEnabled ?? true,
        });
      })
      .catch(() => {});
    loadIntegrations();

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, []);

  function loadIntegrations() {
    api<any>("/workspace/integrations")
      .then((d) => {
        setCatalog(d.catalog || []);
        setCategories(d.categories || {});
        if (d.google) {
          setGoogle({
            oauthConfigured: !!d.google.oauthConfigured,
            connected: !!d.google.connected,
            email: d.google.email || null,
          });
        }
        if (d.webhook) {
          setWebhook((w) => ({
            ...w,
            enabled: d.webhook.enabled,
            outboundUrl: d.webhook.outboundUrl || "",
            inboundUrl: d.webhook.inboundUrl || "",
            events: d.webhook.events || w.events,
            lastStatus: d.webhook.lastStatus,
            lastAt: d.webhook.lastAt,
          }));
        }
      })
      .catch(() => {});
  }

  async function loadHumanTeam() {
    setTeamLoading(true);
    try {
      const d = await api<any>("/orgs/team");
      setHumanTeam(d);
    } catch (e: any) {
      toast(e.message, "err");
    } finally {
      setTeamLoading(false);
    }
  }

  useEffect(() => {
    if (tab === "team") loadHumanTeam();
  }, [tab]);

  async function sendInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setInviteBusy(true);
    try {
      const d = await api<any>("/orgs/team/invite", {
        method: "POST",
        body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }),
      });
      setLastInviteLink(d.inviteLink || "");
      toast(d.emailSent ? `Invite emailed to ${d.email}` : `Invite created — copy the link for ${d.email}`);
      setInviteEmail("");
      loadHumanTeam();
    } catch (err: any) {
      toast(err.message, "err");
    } finally {
      setInviteBusy(false);
    }
  }

  async function changeMemberRole(userId: string, role: string) {
    try {
      await api(`/orgs/team/members/${userId}`, { method: "PATCH", body: JSON.stringify({ role }) });
      toast("Role updated");
      loadHumanTeam();
    } catch (err: any) {
      toast(err.message, "err");
    }
  }

  async function removeTeamMember(userId: string, name: string) {
    if (!confirm(`Remove ${name} from the team?`)) return;
    try {
      await api(`/orgs/team/members/${userId}`, { method: "DELETE" });
      toast(`${name} removed`);
      loadHumanTeam();
    } catch (err: any) {
      toast(err.message, "err");
    }
  }

  async function revokeInvite(inviteId: string) {
    try {
      await api(`/orgs/team/invites/${inviteId}`, { method: "DELETE" });
      toast("Invite revoked");
      loadHumanTeam();
    } catch (err: any) {
      toast(err.message, "err");
    }
  }

  function copyText(text: string, label: string) {
    navigator.clipboard.writeText(text).then(() => toast(`${label} copied`)).catch(() => toast("Could not copy", "err"));
  }

  function roleLabel(role: string) {
    if (role === "owner") return "Owner";
    if (role === "admin") return "Admin";
    return "Member";
  }

  function permSummary(perms: string[]) {
    const labels: Record<string, string> = {
      workspace: "Use workspace",
      settings: "Edit settings",
      team: "Manage team",
      invite: "Send invites",
    };
    return perms.map((p) => labels[p] || p).join(" · ");
  }

  async function loadHealth() {
    setHealthLoading(true);
    try {
      const d = await api<any>("/workspace/integrations/health");
      setHealth(d);
    } catch (e: any) {
      toast(e.message, "err");
    } finally {
      setHealthLoading(false);
    }
  }

  useEffect(() => {
    if (tab === "health") loadHealth();
  }, [tab]);

  useEffect(() => {
    const g = searchParams.get("google");
    const integration = searchParams.get("integration");
    const status = searchParams.get("status");
    const picker = searchParams.get("picker");
    const account = searchParams.get("account");

    if (!g && !integration) return;
    setTab("integrations");

    if (g === "connected") {
      const email = searchParams.get("email");
      toast(`Google connected${email ? ` as ${decodeURIComponent(email)}` : ""}`);
      loadIntegrations();
      if (picker) {
        setConnectModal({
          provider: picker === "gmail" ? "gmail" : "google_drive",
          label: "Google Workspace",
          connectType: "oauth",
          account: email ? decodeURIComponent(email) : null,
        });
      }
    } else if (g === "error") {
      toast(`Google connection failed: ${searchParams.get("reason") || "unknown"}`, "err");
    }

    if (integration && status === "connected") {
      const label = catalog.find((c) => c.provider === integration)?.label || integration;
      toast(`${label} connected${account ? ` as ${decodeURIComponent(account)}` : ""}`);
      loadIntegrations();
      if (picker) {
        setConnectModal({
          provider: integration,
          label,
          connectType: "oauth",
          account: account ? decodeURIComponent(account) : null,
        });
      }
    } else if (integration && status === "error") {
      toast(`Connection failed: ${searchParams.get("reason") || "unknown"}`, "err");
    }

    const next = new URLSearchParams(searchParams);
    ["google", "email", "reason", "integration", "status", "account", "picker"].forEach((k) => next.delete(k));
    setSearchParams(next, { replace: true });
  }, []);

  function pluginKey(p: Plugin) {
    return `${p.type}:${p.provider}`;
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const sarvamKey = keys["tts:sarvam"] || keys["stt:sarvam"];
    const deepgramKey = keys["tts:deepgram"] || keys["stt:deepgram"];
    const providers = plugins
      .filter((p) => p.type !== "integration")
      .map((p) => {
      const k = pluginKey(p);
      let apiKey = keys[k] || undefined;
      if (p.provider === "sarvam") apiKey = apiKey || sarvamKey || undefined;
      if (p.provider === "deepgram") apiKey = apiKey || deepgramKey || undefined;
      return {
        type: p.type,
        provider: p.provider,
        model: models[k] || p.models[0],
        apiKey,
        isDefault: p.provider === "openai" && p.type === "llm",
      };
    }).filter((p) => p.apiKey || keySet[`${p.type}:${p.provider}`]);

    const teamTemplateIds = teamCatalog.filter((t) => t.enabled).map((t) => t.templateId);

    const res = await api<any>("/orgs/settings", {
      method: "POST",
      body: JSON.stringify({
        companyName: company.name,
        companyDescription: company.description,
        website: company.website,
        product: company.product,
        whatWeDo: company.whatWeDo,
        tagline: company.tagline,
        shortPitch: company.shortPitch,
        oneLiner: company.oneLiner,
        companyLogo: company.logo || null,
        enableVisuals: company.enableVisuals,
        budgetInr: company.budgetInr,
        teamTemplateIds,
        providers,
        employeeMappings: mappings.map((m) => ({
          templateId: m.templateId,
          provider: m.provider,
          llmModel: m.llmModel,
          voice: m.voice,
        })),
        trainAgents: true,
      }),
    });
    if (res.training?.trained) {
      toast(`Settings saved — ${res.training.agentsUpdated} agents trained on your company${res.training.websiteFetched ? " (website researched)" : ""}`);
      setCompanyTrainedAt(new Date().toISOString());
    } else {
      toast("Settings saved");
    }
    setSaved(true);
    const fresh = await api<any>("/orgs/settings");
    setMappings(fresh.employeeMappings || []);
    setTeamCatalog(fresh.teamCatalog || []);
    setTimeout(() => setSaved(false), 2000);
  }

  async function retrainAgents() {
    setRetrainBusy(true);
    try {
      const res = await api<any>("/orgs/settings/retrain", { method: "POST" });
      if (res.training?.trained) {
        toast(`Retrained ${res.training.agentsUpdated} agents on ${company.name || "your company"} profile${res.training.websiteFetched ? " + website" : ""}`);
        setCompanyTrainedAt(new Date().toISOString());
      } else {
        toast(res.training?.reason || "Retrain skipped — check API plugins", "err");
      }
    } catch (e: any) {
      toast(e.message, "err");
    } finally {
      setRetrainBusy(false);
    }
  }

  async function saveAutomation() {
    await api("/workspace/automation/settings", {
      method: "POST",
      body: JSON.stringify({
        standupTime: automation.standupTime,
        standupEnabled: automation.standupEnabled,
        autopilotStandup: automation.autopilotStandup,
        proactiveIdeasEnabled: automation.proactiveIdeasEnabled,
      }),
    });
    toast("Automation settings saved");
  }

  async function connectIntegration(item: CatalogItem) {
    if (item.connectType === "api_key") {
      setConnectModal({ provider: item.provider, label: item.label, connectType: "api_key" });
      return;
    }
    if (!item.oauthConfigured) {
      const envHint =
        item.provider === "zoho_mail" || item.provider === "zoho_crm"
          ? "Add ZOHO_CLIENT_ID and ZOHO_CLIENT_SECRET to backend.env, then restart the backend."
          : "Add OAuth client credentials for this provider to backend.env, then restart the backend.";
      toast(`${item.label}: ${envHint}`, "err");
      return;
    }
    setGoogleBusy(true);
    try {
      const d = await api<any>(`/workspace/integrations/${item.provider}/connect`, { method: "POST" });
      if (d.authUrl) {
        window.location.href = d.authUrl;
        return;
      }
      if (d.status === "needs_api_key") {
        setConnectModal({ provider: item.provider, label: item.label, connectType: "api_key" });
      }
    } catch (e: any) {
      toast(e.message, "err");
    } finally {
      setGoogleBusy(false);
    }
  }

  async function disconnectIntegration(provider: string, label: string) {
    setGoogleBusy(true);
    try {
      await api(`/workspace/integrations/${provider}/disconnect`, { method: "POST" });
      toast(`${label} disconnected`);
      loadIntegrations();
    } catch (e: any) {
      toast(e.message, "err");
    } finally {
      setGoogleBusy(false);
    }
  }

  function manageIntegration(item: CatalogItem) {
    setConnectModal({
      provider: item.provider,
      label: item.label,
      connectType: item.connectType || "oauth",
      account: item.account,
    });
  }

  async function saveWebhook() {
    await api("/workspace/integrations/webhook", {
      method: "POST",
      body: JSON.stringify({
        enabled: webhook.enabled,
        outboundUrl: webhook.outboundUrl,
        outboundSecret: webhook.outboundSecret || undefined,
        events: webhook.events,
      }),
    });
    toast("Webhook settings saved");
    loadIntegrations();
  }

  async function testWebhook() {
    try {
      await api("/workspace/integrations/webhook/test", { method: "POST" });
      toast("Test webhook sent successfully");
      loadIntegrations();
    } catch (e: any) {
      toast(e.message, "err");
    }
  }

  function modelsForProvider(provider: string) {
    const p = plugins.find((x) => x.type === "llm" && x.provider === provider);
    return p?.models || [];
  }

  function updateMapping(templateId: string, patch: Partial<EmployeeMapping>) {
    setMappings((m) =>
      m.map((x) => {
        if (x.templateId !== templateId) return x;
        const next = { ...x, ...patch };
        if (patch.provider && patch.provider !== x.provider) {
          const models = modelsForProvider(patch.provider);
          if (models.length) next.llmModel = models[0];
        }
        return next;
      })
    );
  }

  function toggleTeamMember(templateId: string) {
    setTeamCatalog((list) =>
      list.map((t) => {
        if (t.templateId !== templateId) return t;
        if (t.isManager && t.enabled) return t;
        return { ...t, enabled: !t.enabled };
      })
    );
  }

  function onLogoFile(file: File | null) {
    if (!file) return;
    compressLogoFile(file).then((dataUrl) => setCompany((c) => ({ ...c, logo: dataUrl }))).catch(() => toast("Could not process logo", "err"));
  }

  if (loading) return <p className="empty">Loading settings…</p>;

  return (
    <div>
      <div className="page-head">
        <p className="text-label">Configuration</p>
        <h2 className="text-headline" style={{ marginTop: 8 }}>Settings</h2>
        <p className="text-body" style={{ marginTop: 8 }}>API plugins, AI agent mappings, and org profile.</p>
      </div>

      <div className="settings-tabs">
        {(["company", "team", "ai-team", "plugins", "agents", "automation", "integrations", "health"] as const).map((t) => (
          <button key={t} type="button" className={`settings-tab ${tab === t ? "active" : ""}`} onClick={() => setTab(t)}>
            {t === "company" ? "Company" : t === "team" ? "Team" : t === "ai-team" ? "AI Team" : t === "plugins" ? "API Plugins" : t === "agents" ? "AI Mappings" : t === "automation" ? "Automation" : t === "integrations" ? "Integrations" : "Health"}
          </button>
        ))}
      </div>

      <form className="panel panel-shine settings" onSubmit={save}>
        <span className="lg-edge" aria-hidden="true" />

        {tab === "company" && (
          <>
            <h3>Company profile</h3>
            <div className="logo-upload-row">
              {company.logo ? <img src={company.logo} alt="" className="logo-preview" /> : <div className="logo-preview empty">Logo</div>}
              <div>
                <label className="btn btn-secondary btn-sm">
                  Upload logo
                  <input type="file" accept="image/*" hidden onChange={(e) => onLogoFile(e.target.files?.[0] || null)} />
                </label>
                {company.logo && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCompany({ ...company, logo: "" })}>Remove</button>
                )}
                <p className="hint">Shown in dashboard header (upper left).</p>
              </div>
            </div>
            {companyTrainedAt && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", marginBottom: 16 }}>
                <p className="banner ok" style={{ margin: 0, flex: 1 }}>
                  AI team last trained: {formatDateTimeIST(companyTrainedAt)}
                </p>
                <button type="button" className="btn btn-sm btn-secondary" disabled={retrainBusy} onClick={retrainAgents}>
                  {retrainBusy ? "Researching…" : "Retrain AI on profile"}
                </button>
              </div>
            )}
            {!companyTrainedAt && (
              <button type="button" className="btn btn-sm btn-secondary" style={{ marginBottom: 16 }} disabled={retrainBusy} onClick={retrainAgents}>
                {retrainBusy ? "Researching…" : "Research & train AI team"}
              </button>
            )}
            <div className="field"><label>Company name</label><input value={company.name} onChange={(e) => setCompany({ ...company, name: e.target.value })} /></div>
            <div className="field"><label>Tagline</label><input value={company.tagline} onChange={(e) => setCompany({ ...company, tagline: e.target.value })} placeholder="Safer Internet. Smarter Kids." /></div>
            <div className="field"><label>Description</label><textarea value={company.description} onChange={(e) => setCompany({ ...company, description: e.target.value })} rows={3} /></div>
            <div className="field row2">
              <div className="field"><label>Website</label><input value={company.website} onChange={(e) => setCompany({ ...company, website: e.target.value })} placeholder="https://" /></div>
              <div className="field"><label>Product</label><input value={company.product} onChange={(e) => setCompany({ ...company, product: e.target.value })} /></div>
            </div>
            <div className="field"><label>What we do</label><textarea value={company.whatWeDo} onChange={(e) => setCompany({ ...company, whatWeDo: e.target.value })} rows={2} /></div>
            <div className="field"><label>Short pitch</label><textarea value={company.shortPitch} onChange={(e) => setCompany({ ...company, shortPitch: e.target.value })} rows={2} placeholder="2–3 sentence summary for AI agents" /></div>
            <div className="field"><label>One-liner</label><input value={company.oneLiner} onChange={(e) => setCompany({ ...company, oneLiner: e.target.value })} placeholder="Single sentence elevator pitch" /></div>
            <div className="field"><label>Monthly AI budget (INR)</label><input type="number" min={0} value={company.budgetInr} onChange={(e) => setCompany({ ...company, budgetInr: Number(e.target.value) })} /><span className="hint">Used for cost guardrails on Billing page.</span></div>
            <label className="toggle-row"><input type="checkbox" checked={company.enableVisuals} onChange={(e) => setCompany({ ...company, enableVisuals: e.target.checked })} /><span>Enable visual generation</span></label>
            <p className="hint" style={{ marginTop: 12 }}>
              Saving researches your website and trains all AI agents on your profile. All agents default to your configured company and product.
            </p>
          </>
        )}

        {tab === "team" && (
          <>
            <h3>Human team</h3>
            <p className="text-caption" style={{ marginBottom: 16 }}>
              Invite teammates, set permissions, and manage access to {humanTeam?.orgName || "your workspace"}.
            </p>
            {teamLoading && !humanTeam ? (
              <p className="empty">Loading team…</p>
            ) : humanTeam ? (
              <>
                <div className="human-team-meta panel" style={{ marginBottom: 20, padding: 16 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
                    <div>
                      <strong>Org ID</strong>
                      <p className="text-caption" style={{ marginTop: 4 }}>{humanTeam.orgCode}</p>
                    </div>
                    <button type="button" className="btn btn-sm btn-secondary" onClick={() => copyText(humanTeam.orgCode, "Org ID")}>
                      Copy org ID
                    </button>
                  </div>
                  <p className="text-caption" style={{ marginTop: 12 }}>
                    Your role: <strong>{roleLabel(humanTeam.yourRole)}</strong>
                    {humanTeam.yourRole !== "member" && <> · {permSummary(humanTeam.yourPermissions)}</>}
                  </p>
                </div>

                {humanTeam.canManage && (
                  <div className="panel" style={{ marginBottom: 24, padding: 16 }}>
                    <h4 style={{ marginTop: 0 }}>Invite teammate</h4>
                    <div className="field row2" style={{ alignItems: "end" }}>
                      <div className="field" style={{ flex: 2 }}>
                        <label>Email</label>
                        <input
                          type="email"
                          value={inviteEmail}
                          onChange={(e) => setInviteEmail(e.target.value)}
                          placeholder="colleague@company.com"
                        />
                      </div>
                      <div className="field">
                        <label>Role</label>
                        <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
                          {humanTeam.roles.map((r) => (
                            <option key={r.id} value={r.id}>{r.label}</option>
                          ))}
                        </select>
                      </div>
                      <button type="button" className="btn" disabled={inviteBusy || !inviteEmail.trim()} onClick={sendInvite}>
                        {inviteBusy ? "Sending…" : "Send invite"}
                      </button>
                    </div>
                    {lastInviteLink && (
                      <div className="field" style={{ marginTop: 12 }}>
                        <label>Invite link (share if email not connected)</label>
                        <div style={{ display: "flex", gap: 8 }}>
                          <input readOnly value={lastInviteLink} onFocus={(e) => e.target.select()} />
                          <button type="button" className="btn btn-sm btn-secondary" onClick={() => copyText(lastInviteLink, "Invite link")}>Copy</button>
                        </div>
                      </div>
                    )}
                    <p className="hint" style={{ marginTop: 8 }}>
                      Invites email via Zoho/Gmail if connected, otherwise copy the link manually.
                    </p>
                  </div>
                )}

                <h4>Members ({humanTeam.members.length})</h4>
                <div className="human-team-list">
                  {humanTeam.members.map((m) => (
                    <div key={m.id} className="mapping-row panel human-team-row">
                      <div className="human-team-avatar">{m.name.charAt(0).toUpperCase()}</div>
                      <div className="mapping-info" style={{ flex: 1 }}>
                        <strong>{m.name}{m.isYou ? " (you)" : ""}</strong>
                        <span className="text-caption">{m.email}</span>
                        <span className="text-caption">{permSummary(m.permissions)}</span>
                      </div>
                      <div className="human-team-actions">
                        {humanTeam.canManage && !m.isYou && m.role !== "owner" ? (
                          <>
                            <select
                              value={m.role}
                              onChange={(e) => changeMemberRole(m.id, e.target.value)}
                              disabled={humanTeam.yourRole !== "owner" && m.role === "admin"}
                            >
                              <option value="member">Member</option>
                              <option value="admin">Admin</option>
                              {humanTeam.yourRole === "owner" && <option value="owner">Owner</option>}
                            </select>
                            <button type="button" className="btn btn-sm btn-ghost" onClick={() => removeTeamMember(m.id, m.name)}>Remove</button>
                          </>
                        ) : (
                          <span className="key-badge set">{roleLabel(m.role)}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {humanTeam.invites.length > 0 && (
                  <>
                    <h4 style={{ marginTop: 24 }}>Pending invites</h4>
                    <div className="human-team-list">
                      {humanTeam.invites.map((inv) => (
                        <div key={inv.id} className="mapping-row panel human-team-row">
                          <div className="mapping-info" style={{ flex: 1 }}>
                            <strong>{inv.email}</strong>
                            <span className="text-caption">{roleLabel(inv.role)} · invited by {inv.invitedBy}</span>
                          </div>
                          <div className="human-team-actions">
                            <button type="button" className="btn btn-sm btn-secondary" onClick={() => copyText(inv.inviteLink, "Invite link")}>Copy link</button>
                            {humanTeam.canManage && (
                              <button type="button" className="btn btn-sm btn-ghost" onClick={() => revokeInvite(inv.id)}>Revoke</button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}

                {!humanTeam.canManage && (
                  <p className="hint" style={{ marginTop: 16 }}>Only owners and admins can invite or remove teammates.</p>
                )}
              </>
            ) : (
              <p className="empty">Could not load team.</p>
            )}
          </>
        )}

        {tab === "ai-team" && (
          <>
            <h3>AI team roster</h3>
            <p className="text-caption" style={{ marginBottom: 16 }}>Add or remove characters. Manager (Maya) is required.</p>
            <div className="team-catalog">
              {teamCatalog.map((t) => (
                <button
                  key={t.templateId}
                  type="button"
                  className={`picker-item team-card ${t.enabled ? "picked" : ""}`}
                  onClick={() => toggleTeamMember(t.templateId)}
                  disabled={t.isManager && t.enabled}
                >
                  <img src={t.avatar} alt={t.name} />
                  <span className="picker-name">{t.name}</span>
                  <span className="picker-role">{t.role}</span>
                  <span className="text-caption">{t.roleDescription}</span>
                  {t.isManager && <span className="boss-tag">Required</span>}
                </button>
              ))}
            </div>
          </>
        )}

        {tab === "plugins" && (
          <>
            <h3>API plugins</h3>
            <p className="text-caption" style={{ marginBottom: 16 }}>Connect AI services. Keys are stored locally in your SQLite database.</p>
            <div className="plugin-grid">
              {plugins.filter((p) => p.type !== "integration").map((p) => {
                const k = pluginKey(p);
                return (
                  <div key={k} className="plugin-card lg-surface">
                    <div className="plugin-head">
                      <strong>{p.label}</strong>
                      <span className={`key-badge ${keySet[k] || keys[k] ? "set" : "unset"}`}>{keySet[k] || keys[k] ? "Connected" : "Not set"}</span>
                    </div>
                    <p className="text-caption">{p.type.toUpperCase()} · {p.provider}</p>
                    <div className="field" style={{ marginBottom: 8 }}>
                      <label>API key</label>
                      <input type="password" placeholder={keySet[k] ? "Leave blank to keep existing" : "Paste key…"} value={keys[k] || ""} onChange={(e) => setKeys({ ...keys, [k]: e.target.value })} />
                    </div>
                    <div className="field lg-select-wrap">
                      <label>Model</label>
                      <select value={models[k] || p.models[0]} onChange={(e) => setModels({ ...models, [k]: e.target.value })}>
                        {p.models.map((m) => <option key={m} value={m}>{m}</option>)}
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {tab === "agents" && (
          <>
            <h3>AI agent mappings</h3>
            <p className="text-caption" style={{ marginBottom: 16 }}>Choose which LLM provider and model each teammate uses.</p>
            <div className="mapping-list">
              {mappings.map((m) => (
                <div key={m.templateId} className="mapping-row panel">
                  <img src={m.avatar} alt="" className="mapping-ava" />
                  <div className="mapping-info">
                    <strong>{m.name}</strong>
                    <span className="text-caption">{m.role}{m.isManager ? " · Manager" : ""}</span>
                  </div>
                  <div className="mapping-fields">
                    <div className="field">
                      <label>LLM provider</label>
                      <select value={m.provider} onChange={(e) => updateMapping(m.templateId, { provider: e.target.value })}>
                        {LLM_PROVIDERS.map((p) => <option key={p} value={p}>{p}</option>)}
                      </select>
                    </div>
                    <div className="field lg-select-wrap">
                      <label>Model</label>
                      <select
                        value={m.llmModel || modelsForProvider(m.provider)[0] || ""}
                        onChange={(e) => updateMapping(m.templateId, { llmModel: e.target.value })}
                      >
                        {(modelsForProvider(m.provider).length ? modelsForProvider(m.provider) : [m.llmModel || "default"]).map((md) => (
                          <option key={md} value={md}>{md}</option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label>Voice (Sarvam / Deepgram)</label>
                      <select value={m.voice} onChange={(e) => updateMapping(m.templateId, { voice: e.target.value })}>
                        {VOICES.map((v) => <option key={v} value={v}>{v}</option>)}
                      </select>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {tab === "automation" && (
          <>
            <h3>Standup & AI autopilot</h3>
            <p className="text-caption" style={{ marginBottom: 16 }}>
              Schedule daily standups. If you're offline, AI asks permission to start without you — or auto-starts after 3 minutes when autopilot is on.
            </p>
            <div className="field row2">
              <div className="field">
                <label>Standup time (UTC)</label>
                <input type="time" value={automation.standupTime} onChange={(e) => setAutomation({ ...automation, standupTime: e.target.value })} />
              </div>
            </div>
            <label className="toggle-row"><input type="checkbox" checked={automation.standupEnabled} onChange={(e) => setAutomation({ ...automation, standupEnabled: e.target.checked })} /><span>Enable scheduled standups</span></label>
            <label className="toggle-row"><input type="checkbox" checked={automation.autopilotStandup} onChange={(e) => setAutomation({ ...automation, autopilotStandup: e.target.checked })} /><span>Autopilot — start without me after 3 min if I don't respond</span></label>
            <label className="toggle-row"><input type="checkbox" checked={automation.proactiveIdeasEnabled} onChange={(e) => setAutomation({ ...automation, proactiveIdeasEnabled: e.target.checked })} /><span>Daily proactive ideas from AI team (9 AM UTC)</span></label>
            <button type="button" className="btn btn-secondary" style={{ marginTop: 16 }} onClick={saveAutomation}>Save automation</button>
          </>
        )}

        {tab === "integrations" && (
          <>
            <h3>Connect your tools</h3>
            <p className="text-caption" style={{ marginBottom: 20 }}>
              One-click OAuth for Gmail, Outlook, Slack, Meta, and more. After you sign in, pick the mailboxes, pages, or channels your AI team can use.
            </p>

            {Object.entries(categories).map(([catId, catLabel]) => {
              const items = catalog.filter((c) => c.category === catId);
              if (!items.length) return null;
              return (
                <div key={catId} className="integration-section">
                  <h4 className="integration-cat">{catLabel}</h4>
                  <div className="plugin-grid">
                    {items.map((g) => {
                      const isGoogle = GOOGLE_PROVIDERS.has(g.provider);
                      const st = g.status || "disconnected";
                      const active = st === "connected" || (isGoogle && google.connected);
                      const configured = g.oauthConfigured ?? false;
                      const account = g.account || (isGoogle && google.connected ? google.email : null);
                      return (
                        <div key={g.provider} className="plugin-card lg-surface">
                          <div className="plugin-head">
                            <strong>{g.label}</strong>
                            <span className={`key-badge ${active ? "set" : configured || g.connectType === "api_key" ? "unset" : "unset"}`}>
                              {active ? "Connected" : configured || g.connectType === "api_key" ? "Ready" : "Setup needed"}
                            </span>
                          </div>
                          <p className="text-caption">{g.description}</p>
                          {account && <p className="text-caption" style={{ marginTop: 6 }}>Account: <strong>{account}</strong></p>}
                          <div className="int-card-actions">
                            {active ? (
                              <>
                                <button type="button" className="btn btn-sm btn-secondary" onClick={() => manageIntegration(g)} disabled={googleBusy}>
                                  Manage
                                </button>
                                <button type="button" className="btn btn-sm btn-ghost" onClick={() => disconnectIntegration(isGoogle ? "gmail" : g.provider, g.label)} disabled={googleBusy}>
                                  Disconnect
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className={`btn btn-sm${configured || g.connectType === "api_key" ? "" : " btn-secondary"}`}
                                  onClick={() => connectIntegration(g)}
                                  disabled={googleBusy}
                                >
                                  {configured || g.connectType === "api_key" ? "Connect" : "Setup on server"}
                                </button>
                                {!configured && g.connectType === "oauth" && (
                                  <p className="text-caption" style={{ marginTop: 8 }}>
                                    Server admin: add OAuth credentials to <code>backend.env</code> (see INTEGRATIONS.md).
                                  </p>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            <h3 style={{ marginTop: 32 }}>Webhooks</h3>
            <p className="text-caption" style={{ marginBottom: 12 }}>
              Outbound: FoundrOS POSTs events (chat, tasks, standups) to your URL. Inbound: external systems POST to the URL below.
            </p>
            <label className="toggle-row"><input type="checkbox" checked={webhook.enabled} onChange={(e) => setWebhook({ ...webhook, enabled: e.target.checked })} /><span>Enable outbound webhooks</span></label>
            <div className="field"><label>Outbound URL</label><input value={webhook.outboundUrl} onChange={(e) => setWebhook({ ...webhook, outboundUrl: e.target.value })} placeholder="https://your-server.com/webhook" /></div>
            <div className="field"><label>Signing secret (optional)</label><input type="password" value={webhook.outboundSecret} onChange={(e) => setWebhook({ ...webhook, outboundSecret: e.target.value })} placeholder="HMAC secret" /></div>
            {webhook.inboundUrl && (
              <div className="field">
                <label>Inbound URL (share with external systems)</label>
                <input readOnly value={`${window.location.origin}${webhook.inboundUrl}`} onFocus={(e) => e.target.select()} />
              </div>
            )}
            {webhook.lastStatus && (
              <p className="text-caption">Last outbound: {webhook.lastStatus} {webhook.lastAt ? `· ${formatDateTimeIST(webhook.lastAt)}` : ""}</p>
            )}
            <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
              <button type="button" className="btn btn-secondary" onClick={saveWebhook}>Save webhook</button>
              <button type="button" className="btn btn-ghost" onClick={testWebhook}>Send test</button>
            </div>
          </>
        )}

        {tab === "health" && (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <h3 style={{ margin: 0 }}>System health</h3>
              <button type="button" className="btn btn-sm btn-secondary" onClick={loadHealth} disabled={healthLoading}>
                {healthLoading ? "Checking…" : "Refresh"}
              </button>
            </div>
            {!health && !healthLoading && <p className="empty">Click Refresh to run checks.</p>}
            {health && (
              <>
                <p className={`banner ${health.ok ? "ok" : ""}`} style={{ marginBottom: 16 }}>
                  {health.ok ? "All critical systems operational" : "Some checks need attention"} · v{health.version}
                </p>
                <div className="health-grid">
                  {(health.checks || []).map((c: any) => (
                    <div key={c.name} className={`health-row ${c.ok ? "ok" : "bad"}`}>
                      <span className={`health-dot ${c.ok ? "ok" : "bad"}`} />
                      <div>
                        <strong>{c.name}</strong>
                        <span className="text-caption">{c.detail}</span>
                      </div>
                    </div>
                  ))}
                </div>
                <p className="text-caption" style={{ marginTop: 16 }}>Disk free: {health.diskFreeGb} GB · Checked {health.checkedAt ? formatDateTimeIST(health.checkedAt) : ""}</p>
              </>
            )}
          </>
        )}

        {tab !== "automation" && tab !== "integrations" && tab !== "health" && tab !== "team" && (
        <div className="save-bar" style={{ marginTop: 20 }}>
          <button className="btn" type="submit">Save settings</button>
          {saved && <span style={{ color: "var(--green)" }}>Saved</span>}
        </div>
        )}
      </form>

      {connectModal && (
        <IntegrationConnectModal
          provider={connectModal.provider}
          label={connectModal.label}
          connectType={connectModal.connectType}
          account={connectModal.account}
          open
          onClose={() => setConnectModal(null)}
          onDone={() => { loadIntegrations(); toast(`${connectModal.label} ready`); }}
        />
      )}
    </div>
  );
}
