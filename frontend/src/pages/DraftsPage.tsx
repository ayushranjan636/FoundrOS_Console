import { useEffect, useState } from "react";
import { api } from "../api/client";

export default function DraftsPage() {
  const [drafts, setDrafts] = useState<any[]>([]);
  const load = () => api<any>("/workspace/drafts").then((d) => setDrafts(d.items)).catch(() => {});
  useEffect(() => { load(); }, []);

  async function act(id: number, action: string) {
    await api(`/workspace/drafts/${id}`, { method: "POST", body: JSON.stringify({ action }) });
    load();
  }

  return (
    <div>
      <div className="page-head"><h2>Drafts</h2></div>
      <div className="drafts">
        {drafts.map((d) => (
          <div className="draft" key={d.id}>
            <span className="kind">{d.kind.replace(/_/g, " ")}</span>
            <h3>{d.title}</h3>
            {d.meta?.url && (
              <p className="text-caption" style={{ marginBottom: 8 }}>
                <a href={d.meta.url} target="_blank" rel="noreferrer">Open in Google ↗</a>
              </p>
            )}
            <pre>{d.body}</pre>
            <span className={`status-pill ${d.status}`}>{d.status}</span>
            {d.status === "pending" && (
              <div className="actions">
                <button className="btn green" onClick={() => act(d.id, "approve")}>Approve</button>
                <button className="btn danger" onClick={() => act(d.id, "reject")}>Reject</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
