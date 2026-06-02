"use client";

import { useEffect, useState } from "react";

export default function BillingPage() {
  const [data, setData] = useState<any>(null);

  useEffect(() => {
    fetch("/api/billing")
      .then((r) => r.json())
      .then(setData)
      .catch(() => {});
  }, []);

  if (!data) return <p className="empty">Loading usage…</p>;

  return (
    <div>
      <div className="page-head">
        <h2>API Billing Calculator</h2>
        <p>Estimated spend on LLM, TTS, STT, and image generation for your organization.</p>
      </div>

      <div className="bill-grid">
        <div className="bill-total panel">
          <h3>Total estimated</h3>
          <div className="bill-amt">₹{data.totalInr?.toFixed(2) || "0.00"}</div>
          <div className="bill-sub">${data.totalUsd?.toFixed(4) || "0.0000"} USD</div>
        </div>
        {Object.entries(data.byService || {}).map(([svc, v]: [string, any]) => (
          <div className="panel" key={svc}>
            <h3>{svc.toUpperCase()}</h3>
            <div>₹{v.costInr.toFixed(2)} · ${v.costUsd.toFixed(4)}</div>
            <div className="hint">{v.count} events</div>
          </div>
        ))}
      </div>

      <div className="panel" style={{ marginTop: 20 }}>
        <h3>Recent usage</h3>
        {!data.events?.length && <p className="empty">No usage logged yet. Chat and meetings will appear here.</p>}
        <div className="usage-list">
          {(data.events || []).slice(0, 20).map((e: any) => (
            <div className="usage-row" key={e.id}>
              <span>{e.service} · {e.provider}</span>
              <span>{e.units} {e.unitType}</span>
              <span>₹{e.costInr.toFixed(2)}</span>
              <span className="hint">{new Date(e.createdAt).toLocaleString()}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
