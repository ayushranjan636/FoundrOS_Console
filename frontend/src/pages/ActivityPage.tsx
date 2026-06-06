import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Icon } from "../components/Icons";
import RichMessage from "../components/RichMessage";
import { api } from "../api/client";
import { formatDateTimeIST, formatTimeIST } from "../lib/formatTime";

type Item = {
  id: string;
  ts: string;
  category: string;
  icon: string;
  title: string;
  body: string;
  href: string;
  actor?: string;
  url?: string;
};

const CAT_LABEL: Record<string, string> = {
  all: "All",
  task: "Task",
  draft: "Draft",
  meeting: "Meeting",
  community: "Community",
  work_done: "Work done",
  briefing: "Briefing",
  tool: "Tool",
  message: "Message",
  email: "Email",
  standup: "Standup",
};

const FILTERS = ["all", "task", "draft", "meeting", "community", "work_done", "briefing"] as const;

function categoryLabel(cat: string) {
  return CAT_LABEL[cat] || cat.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function isToday(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  return d.toDateString() === now.toDateString();
}

export default function ActivityPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [filter, setFilter] = useState("all");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = () =>
      api<{ items: Item[] }>("/workspace/timeline?limit=100")
        .then((d) => setItems(d.items || []))
        .catch(() => {})
        .finally(() => setLoading(false));

    load();
    const iv = setInterval(load, 8000);
    return () => clearInterval(iv);
  }, []);

  const shown =
    filter === "all"
      ? items
      : items.filter((i) => i.category === filter || (filter === "work_done" && i.category === "work_done"));

  return (
    <div className="activity-page">
      <div className="page-head">
        <p className="text-label">Timeline</p>
        <h2 className="text-headline" style={{ marginTop: 8 }}>Unified activity</h2>
        <p className="text-caption" style={{ marginTop: 8 }}>
          Meetings, tasks, docs, emails, and community — one feed.
        </p>
      </div>

      <div className="activity-filters">
        {FILTERS.map((c) => (
          <button
            key={c}
            type="button"
            className={`activity-chip ${filter === c ? "active" : ""}`}
            onClick={() => setFilter(c)}
          >
            {categoryLabel(c)}
          </button>
        ))}
      </div>

      <div className="activity-timeline panel panel-shine">
        {loading && <p className="activity-empty">Loading timeline…</p>}
        {!loading && shown.length === 0 && <p className="activity-empty">No activity yet.</p>}
        {!loading && shown.length > 0 && (
          <ul className="activity-list">
            {shown.map((a) => (
              <li key={a.id} className={`activity-item cat-${a.category}`}>
                <div className={`activity-icon cat-${a.category}`} aria-hidden="true">
                  <Icon name={a.icon} size={18} />
                </div>
                <div className="activity-content">
                  <div className="activity-meta">
                    <span className={`activity-cat cat-${a.category}`}>{categoryLabel(a.category)}</span>
                    <time className="activity-time" dateTime={a.ts} title={formatDateTimeIST(a.ts)}>
                      {isToday(a.ts) ? formatTimeIST(a.ts) : formatDateTimeIST(a.ts)}
                    </time>
                  </div>
                  <div className="activity-title">{a.title}</div>
                  {a.body?.trim() && (
                    <div className="activity-body">
                      <RichMessage text={a.body} compact />
                    </div>
                  )}
                  <div className="activity-foot">
                    {a.url && (
                      <a href={a.url} target="_blank" rel="noreferrer" className="activity-link">
                        Open deliverable ↗
                      </a>
                    )}
                    {a.href && a.href !== "/" && (
                      <Link to={a.href} className="activity-go">
                        View →
                      </Link>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
