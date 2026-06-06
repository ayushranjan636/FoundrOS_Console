import { useEffect, useState } from "react";
import { api } from "../api/client";
import { useToast } from "../components/Toast";
import { formatDateIST } from "../lib/formatTime";

export default function BillingPage() {
  const { toast } = useToast();
  const [data, setData] = useState<any>(null);
  const [limit, setLimit] = useState("");
  const [saving, setSaving] = useState(false);

  const load = () => api<any>("/workspace/billing").then((d) => {
    setData(d);
    setLimit(String(d.budgetInr || ""));
  });

  useEffect(() => { load(); }, []);

  async function saveLimit(e: React.FormEvent) {
    e.preventDefault();
    const val = parseFloat(limit);
    if (Number.isNaN(val) || val < 0) {
      toast("Enter a valid amount", "err");
      return;
    }
    setSaving(true);
    try {
      await api("/workspace/billing/limit", { method: "POST", body: JSON.stringify({ budgetInr: val }) });
      toast("Spending limit updated");
      load();
    } catch (err: any) {
      toast(err.message, "err");
    } finally {
      setSaving(false);
    }
  }

  if (!data) return <p className="empty">Loading…</p>;

  const pct = data.budgetUsedPct || 0;
  const hasLimit = (data.budgetInr || 0) > 0;

  return (
    <div className="billing-page">
      <div className="page-head">
        <p className="text-label">Usage & limits</p>
        <h2 className="text-headline" style={{ marginTop: 8 }}>Billing</h2>
        <p className="text-body" style={{ marginTop: 8 }}>Track AI spend and set a monthly INR cap for your team.</p>
      </div>

      {data.limitReached && (
        <div className="banner warn panel-spaced">Spending limit reached — AI usage may be restricted. Increase your limit below.</div>
      )}
      {data.nearLimit && !data.limitReached && (
        <div className="banner panel-spaced">Approaching spending limit ({pct}% used).</div>
      )}

      <div className="bill-grid panel-spaced">
        <div className="panel bill-total panel-shine lg-card-elevated">
          <span className="lg-edge" aria-hidden="true" />
          <p className="text-label">Total spend (recent)</p>
          <div className="bill-amt">₹{data.totalInr?.toFixed(2) || "0.00"}</div>
          <p className="bill-sub">${data.totalUsd?.toFixed(4) || "0.00"} USD estimated</p>
          {hasLimit && (
            <>
              <div className="budget-bar">
                <div
                  className={`budget-bar-fill ${pct > 90 ? "over" : pct > 70 ? "warn" : ""}`}
                  style={{ width: `${Math.min(pct, 100)}%` }}
                />
              </div>
              <div className="bill-limit-row">
                <span className="text-caption">{pct}% of ₹{data.budgetInr?.toLocaleString()} limit</span>
                <span className="text-caption">Remaining: ₹{(data.remainingInr ?? 0).toFixed(2)}</span>
              </div>
            </>
          )}
        </div>

        <div className="panel bill-limit-card panel-shine">
          <h3>Monthly spending limit</h3>
          <p className="text-caption" style={{ marginBottom: 12 }}>Set max INR your org can spend on AI APIs this month.</p>
          <form className="limit-form" onSubmit={saveLimit}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Limit (INR)</label>
              <input
                type="number"
                min={0}
                step={100}
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
                placeholder="e.g. 5000"
              />
            </div>
            <button className="btn btn-sm" type="submit" disabled={saving}>{saving ? "Saving…" : "Save limit"}</button>
          </form>
          {!hasLimit && <p className="hint" style={{ marginTop: 10 }}>No limit set — usage is uncapped.</p>}
        </div>

        {Object.entries(data.byService || {}).map(([svc, amt]) => (
          <div className="panel stat panel-shine" key={svc}>
            <div className="num">₹{(amt as number).toFixed(0)}</div>
            <div className="lbl">{svc}</div>
          </div>
        ))}
      </div>

      <div className="panel panel-shine">
        <h3>Recent usage</h3>
        <div className="usage-list">
          {(data.events || []).length === 0 && <p className="empty">No usage recorded yet.</p>}
          {(data.events || []).map((e: any) => (
            <div className="usage-row" key={e.id}>
              <span className="usage-svc">{e.service}</span>
              <span>{e.provider}</span>
              <span>{e.units?.toFixed(0)} {e.unitType}</span>
              <span className="usage-cost">₹{e.costInr?.toFixed(3)}</span>
              <span className="text-caption">{formatDateIST(e.createdAt)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
