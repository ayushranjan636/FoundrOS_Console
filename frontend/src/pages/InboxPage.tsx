import { useEffect, useState } from "react";
import { api } from "../api/client";
import { useToast } from "../components/Toast";

export default function InboxPage() {
  const { toast } = useToast();
  const [items, setItems] = useState<any[]>([]);

  const load = () => api<any>("/workspace/inbox").then((d) => setItems(d.items)).catch(() => {});

  useEffect(() => { load(); }, []);

  async function act(id: number, action: string) {
    await api(`/workspace/drafts/${id}`, { method: "POST", body: JSON.stringify({ action }) });
    toast(action === "approve" ? "Draft approved" : "Draft rejected");
    load();
  }

  return (
    <div>
      <div className="page-head">
        <p className="text-label">Approvals</p>
        <h2 className="text-headline" style={{ marginTop: 8 }}>Inbox</h2>
        <p className="text-body" style={{ marginTop: 8 }}>{items.length} items awaiting your review</p>
      </div>
      <div className="drafts">
        {items.length === 0 && <div className="panel"><p className="empty">No pending drafts. Your AI team will create drafts as they work.</p></div>}
        {items.map((d) => (
          <div className="draft panel panel-shine lg-card-elevated" key={d.id}>
            <span className="lg-edge" aria-hidden="true" />
            <span className="kind">{d.kind}</span>
            <h3>{d.title}</h3>
            <p className="draft-meta">By {d.author} · {new Date(d.ts).toLocaleString()}</p>
            <pre className="draft-body">{d.body}</pre>
            {d.image && <img className="draft-img" src={d.image} alt="" />}
            <div className="actions">
              <button className="btn btn-sm green" type="button" onClick={() => act(d.id, "approve")}>Approve</button>
              <button className="btn btn-sm btn-secondary" type="button" onClick={() => act(d.id, "reject")}>Reject</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
