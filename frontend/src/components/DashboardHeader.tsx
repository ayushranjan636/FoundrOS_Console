import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Icon } from "./Icons";
import { api } from "../api/client";
import { useRealtime } from "../realtime/RealtimeProvider";
import { useToast } from "./Toast";
import { quickActionButtons, runNotificationAction } from "../lib/notificationActions";

type Notif = {
  id: string;
  kind: string;
  title: string;
  subtitle?: string;
  href: string;
  ts?: string;
  requiresAction?: boolean;
  actionType?: string;
  actionPayload?: Record<string, unknown>;
};

export default function DashboardHeader() {
  const { liveNotifications, dismissNotif } = useRealtime();
  const { toast } = useToast();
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
    if (!liveNotifications.length) return;
    const latest = liveNotifications[0];
    toast(latest.title, latest.kind === "call" ? "ok" : "ok");
    setCount((c) => c + 1);
    setItems((prev) => {
      const exists = prev.some((n) => n.id === latest.id);
      if (exists) return prev;
      return [latest, ...prev].slice(0, 30);
    });
    dismissNotif(latest.id);
  }, [liveNotifications, toast, dismissNotif]);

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

  async function act(id: string, action: string, actionType: string | undefined, e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    setBusy(id);
    try {
      const d = await runNotificationAction(id, action, actionType) as { message?: string };
      if (d?.message) toast(d.message);
      loadNotifs();
    } catch (err: any) {
      toast(err.message || "Action failed", "err");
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
                <Link to="/notifications" className="text-caption" onClick={() => setOpen(false)}>View all</Link>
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
                  {quickActionButtons(n).length > 0 && (
                    <div className="notif-actions">
                      {quickActionButtons(n).map((b) => (
                        <button
                          key={b.action}
                          type="button"
                          className={b.primary ? "btn btn-sm" : "btn btn-ghost btn-sm"}
                          disabled={busy === n.id}
                          onClick={(e) => act(n.id, b.action, n.actionType, e)}
                        >
                          {b.label}
                        </button>
                      ))}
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
