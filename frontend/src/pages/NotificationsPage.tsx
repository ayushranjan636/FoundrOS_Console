import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { formatDateTimeIST } from "../lib/formatTime";
import RichMessage from "../components/RichMessage";
import { useToast } from "../components/Toast";

import { quickActionButtons, runNotificationAction } from "../lib/notificationActions";

type Notif = {
  id: string;
  kind: string;
  title: string;
  body: string;
  href: string;
  ts: string;
  requiresAction?: boolean;
  actionType?: string;
  actionPayload?: Record<string, unknown>;
  read: boolean;
};

const KIND_LABEL: Record<string, string> = {
  work_done: "Work complete",
  brand_assets: "Brand assets",
  integration: "Integration",
  standup: "Standup",
  meeting: "Meeting",
  idea: "Idea",
  error: "Error",
};

export default function NotificationsPage() {
  const { toast } = useToast();
  const [items, setItems] = useState<Notif[]>([]);
  const [selected, setSelected] = useState<Notif | null>(null);
  const [loading, setLoading] = useState(true);

  const load = () =>
    api<any>("/workspace/notifications/feed")
      .then((d) => {
        setItems(d.items || []);
        setSelected((prev) => {
          if (!prev) return d.items?.[0] || null;
          return d.items?.find((n: Notif) => n.id === prev.id) || d.items?.[0] || null;
        });
      })
      .catch(() => {})
      .finally(() => setLoading(false));

  useEffect(() => { load(); }, []);

  async function open(n: Notif) {
    setSelected(n);
    if (!n.read) {
      await api(`/workspace/notifications/${n.id}/read`, { method: "POST" }).catch(() => {});
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
    }
  }

  async function markAllRead() {
    await api("/workspace/notifications/read-all", { method: "POST" });
    toast("All notifications marked read");
    load();
  }

  async function quickAct(id: string, action: string, actionType?: string) {
    try {
      const d = await runNotificationAction(id, action, actionType) as { message?: string };
      toast(d?.message || "Done");
      load();
    } catch (err: any) {
      toast(err.message || "Action failed", "err");
    }
  }

  const unread = items.filter((n) => !n.read).length;

  return (
    <div className="notifications-page">
      <div className="page-head notif-head">
        <div>
          <p className="text-label">Updates</p>
          <h2 className="text-headline" style={{ marginTop: 8 }}>Notifications</h2>
          <p className="text-body" style={{ marginTop: 8 }}>
            {unread > 0 ? `${unread} unread` : "You're all caught up"}
          </p>
        </div>
        {unread > 0 && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={markAllRead}>
            Mark all read
          </button>
        )}
      </div>

      <div className="notif-layout panel panel-shine">
        <aside className="notif-list">
          {loading && <p className="text-caption" style={{ padding: 16 }}>Loading…</p>}
          {!loading && items.length === 0 && (
            <p className="text-caption empty-notif">No notifications yet. Your AI team will notify you when work is done.</p>
          )}
          {items.map((n) => (
            <button
              key={n.id}
              type="button"
              className={`notif-row ${selected?.id === n.id ? "active" : ""} ${n.read ? "" : "unread"}`}
              onClick={() => open(n)}
            >
              <span className="notif-kind">{KIND_LABEL[n.kind] || n.kind}</span>
              <strong>{n.title}</strong>
              <span className="text-caption">{formatDateTimeIST(n.ts)}</span>
            </button>
          ))}
        </aside>

        <div className="notif-detail">
          {selected ? (
            <>
              <div className="notif-detail-head">
                <span className="notif-kind">{KIND_LABEL[selected.kind] || selected.kind}</span>
                <h3>{selected.title}</h3>
                <p className="text-caption">{formatDateTimeIST(selected.ts)}</p>
              </div>
              <div className="notif-detail-body">
                <RichMessage text={selected.body || "No details."} />
              </div>
              <div className="notif-detail-actions">
                {selected.href && selected.href !== "/" && (
                  <Link to={selected.href} className="btn btn-sm">Go to page</Link>
                )}
                {quickActionButtons(selected).map((b) => (
                  <button
                    key={b.action}
                    type="button"
                    className={b.primary ? "btn btn-sm green" : "btn btn-sm btn-secondary"}
                    onClick={() => quickAct(selected.id, b.action, selected.actionType)}
                  >
                    {b.label}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="text-caption empty-notif">Select a notification to view details</p>
          )}
        </div>
      </div>
    </div>
  );
}
