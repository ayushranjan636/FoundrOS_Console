"use client";

import { useEffect, useState } from "react";

interface Draft {
  id: number;
  ts: string;
  author: string;
  kind: string;
  title: string;
  body: string;
  image?: string | null;
  meta: Record<string, any>;
  status: "pending" | "approved" | "rejected";
}

export default function DraftsPage() {
  const [drafts, setDrafts] = useState<Draft[]>([]);

  const load = () =>
    fetch("/api/drafts")
      .then((r) => r.json())
      .then((d) => setDrafts(d.items))
      .catch(() => {});

  useEffect(() => {
    load();
  }, []);

  async function act(id: number, action: "approve" | "reject") {
    await fetch(`/api/drafts/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    load();
  }

  return (
    <div>
      <div className="page-head">
        <h2>Drafts for review</h2>
        <p>Everything your team has produced. Approve what you love.</p>
      </div>

      {drafts.length === 0 ? (
        <p className="empty">No drafts yet. Ask the team to create some content!</p>
      ) : (
        <div className="drafts">
          {drafts.map((d) => (
            <div className="draft" key={d.id}>
              <span className="kind">{d.kind.replace(/_/g, " ")}</span>
              <h3 style={{ fontSize: 15 }}>{d.title}</h3>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>
                by {d.author}
                {d.meta?.to ? ` · to ${d.meta.to}` : ""}
              </div>
              {d.image && (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="draft-img" src={d.image} alt={d.title} />
              )}
              <pre>{d.body}</pre>
              <span className={`status-pill ${d.status}`}>{d.status}</span>
              {d.status === "pending" && (
                <div className="actions">
                  <button className="btn green" onClick={() => act(d.id, "approve")}>
                    Approve
                  </button>
                  <button className="btn danger" onClick={() => act(d.id, "reject")}>
                    Reject
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
