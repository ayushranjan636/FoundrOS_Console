import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useToast } from "../components/Toast";
import IntegrationConnectModal from "../components/IntegrationConnectModal";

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

const LLM_PROVIDERS = ["openai", "anthropic", "gemini", "ollama"];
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
  const validTabs = ["company", "team", "plugins", "agents", "automation", "integrations", "health"] as const;
  type Tab = (typeof validTabs)[number];
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [company, setCompany] = useState({ name: "", description: "", website: "", product: "", whatWeDo: "", enableVisuals: true, budgetInr: 0, logo: "" });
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

  useEffect(() => {
    api<any>("/orgs/settings")
      .then((d) => {
        setCompany({
          name: d.companyName || "",
          description: d.companyDescription || "",
          website: d.website || "",
          product: d.product || "",
          whatWeDo: d.whatWeDo || "",
          enableVisuals: d.enableVisuals ?? true,
          budgetInr: d.budgetInr || 0,
          logo: d.companyLogo || "",
        });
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
      .finally(() => setLoading(false));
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
  }, [toast]);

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
    const providers = plugins
      .filter((p) => p.type !== "integration")
      .map((p) => {
      const k = pluginKey(p);
      return {
        type: p.type,
        provider: p.provider,
        model: models[k] || p.models[0],
        apiKey: keys[k] || undefined,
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
      toast(`Settings saved — ${res.training.agentsUpdated} agents trained on your company`);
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
      toast(`${item.label} OAuth is not configured on the server yet. Add credentials to backend/.env`, "err");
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
    const reader = new FileReader();
    reader.onload = () => setCompany((c) => ({ ...c, logo: String(reader.result) }));
    reader.readAsDataURL(file);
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
        {(["company", "team", "plugins", "agents", "automation", "integrations", "health"] as const).map((t) => (
          <button key={t} type="button" className={`settings-tab ${tab === t ? "active" : ""}`} onClick={() => setTab(t)}>
            {t === "company" ? "Company" : t === "team" ? "Team" : t === "plugins" ? "API Plugins" : t === "agents" ? "AI Mappings" : t === "automation" ? "Automation" : t === "integrations" ? "Integrations" : "Health"}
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
              <p className="banner ok" style={{ marginBottom: 16 }}>
                AI team last trained on company profile: {new Date(companyTrainedAt).toLocaleString()}
              </p>
            )}
            <div className="field"><label>Company name</label><input value={company.name} onChange={(e) => setCompany({ ...company, name: e.target.value })} /></div>
            <div className="field"><label>Description</label><textarea value={company.description} onChange={(e) => setCompany({ ...company, description: e.target.value })} rows={3} /></div>
            <div className="field row2">
              <div className="field"><label>Website</label><input value={company.website} onChange={(e) => setCompany({ ...company, website: e.target.value })} placeholder="https://" /></div>
              <div className="field"><label>Product</label><input value={company.product} onChange={(e) => setCompany({ ...company, product: e.target.value })} /></div>
            </div>
            <div className="field"><label>What we do</label><textarea value={company.whatWeDo} onChange={(e) => setCompany({ ...company, whatWeDo: e.target.value })} rows={2} /></div>
            <div className="field"><label>Monthly AI budget (INR)</label><input type="number" min={0} value={company.budgetInr} onChange={(e) => setCompany({ ...company, budgetInr: Number(e.target.value) })} /><span className="hint">Used for cost guardrails on Billing page.</span></div>
            <label className="toggle-row"><input type="checkbox" checked={company.enableVisuals} onChange={(e) => setCompany({ ...company, enableVisuals: e.target.checked })} /><span>Enable visual generation</span></label>
            <p className="hint" style={{ marginTop: 12 }}>Saving company details automatically researches your company and trains all active AI agents.</p>
          </>
        )}

        {tab === "team" && (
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
                      <label>{p.provider === "ollama" ? "Base URL (optional)" : "API key"}</label>
                      <input type="password" placeholder={p.provider === "ollama" ? "Uses OLLAMA_BASE_URL from server .env" : keySet[k] ? "Leave blank to keep existing" : "Paste key…"} value={keys[k] || ""} onChange={(e) => setKeys({ ...keys, [k]: e.target.value })} disabled={p.provider === "ollama"} />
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
                      <label>Voice (Sarvam)</label>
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
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => connectIntegration(g)}
                                disabled={googleBusy || (g.connectType === "oauth" && !configured)}
                              >
                                {configured || g.connectType === "api_key" ? "Connect" : "Not configured"}
                              </button>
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
              <p className="text-caption">Last outbound: {webhook.lastStatus} {webhook.lastAt ? `· ${new Date(webhook.lastAt).toLocaleString()}` : ""}</p>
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
                <p className="text-caption" style={{ marginTop: 16 }}>Disk free: {health.diskFreeGb} GB · Checked {health.checkedAt ? new Date(health.checkedAt).toLocaleString() : ""}</p>
              </>
            )}
          </>
        )}

        {tab !== "automation" && tab !== "integrations" && tab !== "health" && (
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
