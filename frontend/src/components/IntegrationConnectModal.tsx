import { useEffect, useState } from "react";
import { Icon } from "./Icons";
import { api } from "../api/client";

type ResourceItem = { id: string; label: string; type: string; selected?: boolean; meta?: string };

type Props = {
  provider: string;
  label: string;
  connectType: "oauth" | "api_key";
  open: boolean;
  account?: string | null;
  onClose: () => void;
  onDone: () => void;
};

export default function IntegrationConnectModal({ provider, label, connectType, open, account, onClose, onDone }: Props) {
  const [step, setStep] = useState<"pick" | "keys">("pick");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [items, setItems] = useState<ResourceItem[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [keyId, setKeyId] = useState("");
  const [keySecret, setKeySecret] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    if (connectType === "api_key") {
      setStep("keys");
      return;
    }
    setStep("pick");
    setLoading(true);
    api<any>(`/workspace/integrations/${provider}/resources`)
      .then((d) => {
        const list: ResourceItem[] = d.items || [];
        setItems(list);
        const pre = new Set<string>(list.filter((i) => i.selected).map((i) => i.id));
        if (!pre.size && list.length) pre.add(list[0].id);
        setSelected(pre);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [open, provider, connectType]);

  if (!open) return null;

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function saveSelection() {
    setSaving(true);
    setError("");
    try {
      await api(`/workspace/integrations/${provider}/resources`, {
        method: "POST",
        body: JSON.stringify({ selectedIds: Array.from(selected) }),
      });
      onDone();
      onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function saveApiKey(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api(`/workspace/integrations/${provider}/api-key`, {
        method: "POST",
        body: JSON.stringify({ keyId, keySecret: keySecret || undefined }),
      });
      onDone();
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="int-modal-backdrop" onClick={onClose}>
      <div className="int-modal panel panel-shine" onClick={(e) => e.stopPropagation()}>
        <div className="int-modal-head">
          <div>
            <h3>{label}</h3>
            <p className="text-caption">{account ? `Connected as ${account}` : "Choose what to link"}</p>
          </div>
          <button type="button" className="icon-x" onClick={onClose} aria-label="Close">
            <Icon name="close" size={18} />
          </button>
        </div>

        {error && <div className="banner">{error}</div>}

        {step === "keys" ? (
          <form onSubmit={saveApiKey} className="int-modal-body">
            <p className="text-body">Paste your Razorpay API credentials. They are stored encrypted in your org database.</p>
            <div className="field"><label>Key ID</label><input value={keyId} onChange={(e) => setKeyId(e.target.value)} required /></div>
            <div className="field"><label>Key secret</label><input type="password" value={keySecret} onChange={(e) => setKeySecret(e.target.value)} /></div>
            <button className="btn btn-block" disabled={saving}>{saving ? "Saving…" : "Connect"}</button>
          </form>
        ) : loading ? (
          <div className="int-modal-body"><p className="empty">Loading accounts…</p></div>
        ) : items.length === 0 ? (
          <div className="int-modal-body">
            <p className="text-body">Account linked. You're ready to use {label}.</p>
            <button className="btn btn-block" onClick={() => { onDone(); onClose(); }}>Done</button>
          </div>
        ) : (
          <div className="int-modal-body">
            <p className="text-caption" style={{ marginBottom: 12 }}>Select the mailboxes, pages, channels, or files this team can use:</p>
            <ul className="int-resource-list">
              {items.map((it) => (
                <li key={it.id}>
                  <label className={`int-resource ${selected.has(it.id) ? "picked" : ""}`}>
                    <input type="checkbox" checked={selected.has(it.id)} onChange={() => toggle(it.id)} />
                    <span className="int-resource-label">{it.label}</span>
                    <span className="int-resource-type">{it.type}</span>
                  </label>
                </li>
              ))}
            </ul>
            <button className="btn btn-block" disabled={saving || !selected.size} onClick={saveSelection}>
              {saving ? "Saving…" : `Connect ${selected.size} item${selected.size === 1 ? "" : "s"}`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
