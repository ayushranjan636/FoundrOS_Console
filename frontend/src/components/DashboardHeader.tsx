import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Icon } from "./Icons";
import { api } from "../api/client";

type Notif = {
  id: string;
  kind: string;
  title: string;
  subtitle?: string;
  href: string;
  ts?: string;
  requiresAction?: boolean;
  actionType?: string;
};

export default function DashboardHeader() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notif[]>([]);
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    loadNotifs();
    const iv = setInterval(loadNotifs, 60000);
    return () => clearInterval(iv);
  }, []);

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  function loadNotifs() {
    api<any>("/workspace/notifications").then((d) => {
      setItems(d.items || []);
      setCount(d.count || 0);
    }).catch(() => {});
  }

  async function markAllRead(e: React.MouseEvent) {
    e.preventDefault();
    setMarkingAll(true);
    try {
      await api("/workspace/notifications/read-all", { method: "POST" });
      setItems([]);
      setCount(0);
    } catch {
      loadNotifs();
    } finally {
      setMarkingAll(false);
    }
  }

  async function markOneRead(id: string) {
    if (id.startsWith("inbox") || id.startsWith("tasks")) return;
    try {
      const d = await api<any>(`/workspace/notifications/${id}/read`, { method: "POST" });
      setCount(d.count ?? 0);
      setItems((prev) => prev.filter((n) => n.id !== id));
    } catch {
      /* ignore */
    }
  }

  async function act(id: string, action: string, e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    setBusy(id);
    try {
      await api(`/workspace/automation/notifications/${id}/action`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      loadNotifs();
    } catch {
      /* ignore */
    } finally {
      setBusy(null);
    }
  }

  return (
    <header className="dash-header">
      <div className="dash-actions" ref={panelRef}>
        <button
          type="button"
          className={`notif-btn ${open ? "active" : ""} ${count > 0 ? "has-unread" : ""}`}
          aria-label="Notifications"
          onClick={() => { setOpen((o) => !o); if (!open) loadNotifs(); }}
        >
          <Icon name="bell" size={20} />
          {count > 0 && <span className="notif-badge">{count > 9 ? "9+" : count}</span>}
        </button>
        {open && (
          <div className="notif-panel panel panel-shine">
            <div className="notif-head">
              <strong>Notifications</strong>
              <div className="notif-head-actions">
                {items.length > 0 && (
                  <button
                    type="button"
                    className="notif-mark-all"
                    onClick={markAllRead}
                    disabled={markingAll}
                  >
                    {markingAll ? "Clearing…" : "Mark all read"}
                  </button>
                )}
                <Link to="/inbox" className="text-caption" onClick={() => setOpen(false)}>Inbox</Link>
              </div>
            </div>
            <div className="notif-list">
              {items.length === 0 && <p className="empty">You're all caught up.</p>}
              {items.map((n) => (
                <div key={n.id} className="notif-item-wrap">
                  <Link
                    to={n.href}
                    className="notif-item"
                    onClick={() => { markOneRead(n.id); setOpen(false); }}
                  >
                    <span className="notif-kind">{n.kind}</span>
                    <strong>{n.title}</strong>
                    {n.subtitle && <span className="text-caption">{n.subtitle}</span>}
                  </Link>
                  {n.requiresAction && n.actionType === "standup_start" && (
                    <div className="notif-actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busy === n.id}
                        onClick={(e) => act(n.id, "approve", e)}
                      >
                        Start without me
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={busy === n.id}
                        onClick={(e) => act(n.id, "dismiss", e)}
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
