"use client";

import { useEffect, useState } from "react";

interface SettingsInfo {
  openaiKeySet: boolean;
  openaiKeyMasked: string;
  anthropicKeySet: boolean;
  anthropicKeyMasked: string;
  geminiKeySet: boolean;
  geminiKeyMasked: string;
  sarvamKeySet: boolean;
  sarvamKeyMasked: string;
  openaiModel: string;
  anthropicModel: string;
  geminiModel: string;
  sarvamSttModel: string;
  sarvamTtsModel: string;
  sarvamLanguage: string;
  companyName: string;
  companyDescription: string;
  enableVisuals: boolean;
}

export default function SettingsPage() {
  const [info, setInfo] = useState<SettingsInfo | null>(null);
  const [openaiApiKey, setOpenaiApiKey] = useState("");
  const [anthropicApiKey, setAnthropicApiKey] = useState("");
  const [geminiApiKey, setGeminiApiKey] = useState("");
  const [sarvamApiKey, setSarvamApiKey] = useState("");
  const [openaiModel, setOpenaiModel] = useState("");
  const [anthropicModel, setAnthropicModel] = useState("");
  const [geminiModel, setGeminiModel] = useState("");
  const [sarvamSttModel, setSarvamSttModel] = useState("");
  const [sarvamTtsModel, setSarvamTtsModel] = useState("");
  const [sarvamLanguage, setSarvamLanguage] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [companyDescription, setCompanyDescription] = useState("");
  const [enableVisuals, setEnableVisuals] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  function hydrate(d: SettingsInfo) {
    setInfo(d);
    setOpenaiModel(d.openaiModel);
    setAnthropicModel(d.anthropicModel);
    setGeminiModel(d.geminiModel);
    setSarvamSttModel(d.sarvamSttModel);
    setSarvamTtsModel(d.sarvamTtsModel);
    setSarvamLanguage(d.sarvamLanguage);
    setCompanyName(d.companyName);
    setCompanyDescription(d.companyDescription);
    setEnableVisuals(d.enableVisuals);
  }

  useEffect(() => {
    fetch("/api/settings").then((r) => r.json()).then(hydrate).catch(() => {});
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    try {
      await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          openaiApiKey,
          anthropicApiKey,
          geminiApiKey,
          sarvamApiKey,
          openaiModel,
          anthropicModel,
          geminiModel,
          sarvamSttModel,
          sarvamTtsModel,
          sarvamLanguage,
          companyName,
          companyDescription,
          enableVisuals,
        }),
      });
      setOpenaiApiKey("");
      setAnthropicApiKey("");
      setGeminiApiKey("");
      setSarvamApiKey("");
      const fresh = await fetch("/api/settings").then((r) => r.json());
      hydrate(fresh);
      setSaved(true);
      setTimeout(() => setSaved(false), 4000);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="page-head">
        <h2>Settings</h2>
        <p>Add your API keys here — no file editing needed. Keys are stored locally on your machine.</p>
      </div>

      {saved && <div className="banner ok">Saved successfully.</div>}

      <form className="settings" onSubmit={save}>
        {/* AI Brains — multi-provider */}
        <div className="panel">
          <h3>AI providers</h3>
          <p style={{ color: "var(--muted)", fontSize: 13, marginTop: -6, marginBottom: 14 }}>
            Different employees run on different models. <strong>Maya</strong> (Chief) uses
            Anthropic Claude · <strong>Riya &amp; Tara</strong> use Gemini · <strong>Kabir &amp; Veer</strong>{" "}
            use OpenAI. Add at least one key — others fall back to it automatically.
          </p>

          {/* Anthropic */}
          <div className="field">
            <label>
              Anthropic (Claude) API Key{" "}
              <span className={`key-status ${info?.anthropicKeySet ? "set" : "unset"}`}>
                {info?.anthropicKeySet ? `Set · ${info.anthropicKeyMasked}` : "Not set"}
              </span>
            </label>
            <input
              type="password"
              value={anthropicApiKey}
              onChange={(e) => setAnthropicApiKey(e.target.value)}
              placeholder={info?.anthropicKeySet ? "Enter a new key to replace it" : "sk-ant-..."}
              autoComplete="off"
            />
            <div className="row2">
              <span className="hint">
                Powers Maya. Get one at{" "}
                <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">
                  console.anthropic.com
                </a>
              </span>
              <input value={anthropicModel} onChange={(e) => setAnthropicModel(e.target.value)} placeholder="claude-3-5-sonnet-latest" />
            </div>
          </div>

          {/* Gemini */}
          <div className="field">
            <label>
              Google Gemini API Key{" "}
              <span className={`key-status ${info?.geminiKeySet ? "set" : "unset"}`}>
                {info?.geminiKeySet ? `Set · ${info.geminiKeyMasked}` : "Not set"}
              </span>
            </label>
            <input
              type="password"
              value={geminiApiKey}
              onChange={(e) => setGeminiApiKey(e.target.value)}
              placeholder={info?.geminiKeySet ? "Enter a new key to replace it" : "AIza..."}
              autoComplete="off"
            />
            <div className="row2">
              <span className="hint">
                Powers Riya &amp; Tara. Get one at{" "}
                <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer">
                  aistudio.google.com
                </a>
              </span>
              <input value={geminiModel} onChange={(e) => setGeminiModel(e.target.value)} placeholder="gemini-1.5-flash" />
            </div>
          </div>

          {/* OpenAI */}
          <div className="field">
            <label>
              OpenAI API Key{" "}
              <span className={`key-status ${info?.openaiKeySet ? "set" : "unset"}`}>
                {info?.openaiKeySet ? `Set · ${info.openaiKeyMasked}` : "Not set"}
              </span>
            </label>
            <input
              type="password"
              value={openaiApiKey}
              onChange={(e) => setOpenaiApiKey(e.target.value)}
              placeholder={info?.openaiKeySet ? "Enter a new key to replace it" : "sk-..."}
              autoComplete="off"
            />
            <div className="row2">
              <span className="hint">
                Powers Kabir &amp; Veer. Get one at{" "}
                <a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">
                  platform.openai.com
                </a>
              </span>
              <input value={openaiModel} onChange={(e) => setOpenaiModel(e.target.value)} placeholder="gpt-4o-mini" />
            </div>
          </div>
        </div>

        {/* Voice */}
        <div className="panel">
          <h3>Voice — Sarvam AI</h3>
          <div className="field">
            <label>
              Sarvam API Key{" "}
              <span className={`key-status ${info?.sarvamKeySet ? "set" : "unset"}`}>
                {info?.sarvamKeySet ? `Set · ${info.sarvamKeyMasked}` : "Not set"}
              </span>
            </label>
            <input
              type="password"
              value={sarvamApiKey}
              onChange={(e) => setSarvamApiKey(e.target.value)}
              placeholder={info?.sarvamKeySet ? "Enter a new key to replace the saved one" : "Your Sarvam key"}
              autoComplete="off"
            />
            <span className="hint">
              Get one at{" "}
              <a href="https://dashboard.sarvam.ai" target="_blank" rel="noreferrer">
                dashboard.sarvam.ai
              </a>
              . Without it, the meeting falls back to your browser&apos;s voice + typing.
            </span>
          </div>
          <div className="field">
            <div className="row2">
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Speech-to-Text model</label>
                <input value={sarvamSttModel} onChange={(e) => setSarvamSttModel(e.target.value)} placeholder="saarika:v2.5" />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Text-to-Speech model</label>
                <input value={sarvamTtsModel} onChange={(e) => setSarvamTtsModel(e.target.value)} placeholder="bulbul:v3" />
              </div>
            </div>
          </div>
          <div className="field">
            <label>Language</label>
            <input value={sarvamLanguage} onChange={(e) => setSarvamLanguage(e.target.value)} placeholder="hi-IN" />
            <span className="hint">hi-IN gives the best Hindi voice. Also en-IN, ta-IN, te-IN…</span>
          </div>
        </div>

        {/* Cost controls */}
        <div className="panel">
          <h3>Cost controls</h3>
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={enableVisuals}
              onChange={(e) => setEnableVisuals(e.target.checked)}
            />
            <span>
              <strong>Generate visuals for posts</strong>
              <span className="hint">
                When the team confirms a social post, generate an AI image (saved to Drafts).
                Costs per image — turn this off to run meetings text-only and save money.
              </span>
            </span>
          </label>
        </div>

        {/* Company */}
        <div className="panel">
          <h3>Company identity</h3>
          <div className="field">
            <label>Company name</label>
            <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="Your Company" />
          </div>
          <div className="field">
            <label>What does your company do?</label>
            <textarea
              rows={3}
              value={companyDescription}
              onChange={(e) => setCompanyDescription(e.target.value)}
              placeholder="A one-line description your AI team uses as context."
            />
            <span className="hint">Updating company info takes effect for new chats after a server restart.</span>
          </div>
        </div>

        <div className="save-bar">
          <button className="btn" disabled={saving}>
            {saving ? "Saving…" : "Save settings"}
          </button>
          {saved && <span style={{ color: "var(--green)", fontSize: 14 }}>Saved</span>}
        </div>
      </form>
    </div>
  );
}
