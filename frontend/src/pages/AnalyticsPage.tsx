import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Icon } from "../components/Icons";
import { api } from "../api/client";
import { formatDateTimeIST } from "../lib/formatTime";

const STATUS_COLORS: Record<string, string> = {
  todo: "var(--muted)",
  in_progress: "var(--accent)",
  review: "#f59e0b",
  done: "var(--green)",
};

export default function AnalyticsPage() {
  const [data, setData] = useState<any>(null);

  useEffect(() => {
    api<any>("/workspace/analytics").then(setData).catch(() => {});
  }, []);

  if (!data) return <p className="empty">Loading insights…</p>;

  const t = data.totals || {};
  const weekly = data.weeklyActivity || [];
  const maxWeek = Math.max(...weekly.map((w: any) => w.count), 1);
  const taskTotal = Object.values(data.tasksByStatus || {}).reduce((a: number, b) => a + (b as number), 0) || 1;

  const heroStats = [
    { label: "Open tasks", value: t.tasksOpen, icon: "tasks", href: "/tasks" },
    { label: "Completed", value: t.tasksDone, icon: "tasks" },
    { label: "Team messages", value: t.messages, icon: "chat" },
    { label: "Meetings", value: t.meetings, icon: "meeting" },
    { label: "Pending drafts", value: t.pendingDrafts, icon: "drafts", href: "/inbox" },
    { label: "AI team", value: t.teamSize, icon: "ai" },
  ];

  return (
    <div className="analytics-page">
      <div className="page-head">
        <p className="text-label">Office intelligence</p>
        <h2 className="text-headline" style={{ marginTop: 8 }}>Insights & Analytics</h2>
        <p className="text-body" style={{ marginTop: 8, maxWidth: 560 }}>
          How your AI team is performing — tasks, activity, spend, and proactive ideas.
        </p>
      </div>

      <div className="insights-hero stagger">
        {heroStats.map((s) => (
          <div key={s.label} className="panel insight-stat panel-shine">
            <Icon name={s.icon} size={22} />
            <div className="insight-stat-val">{s.value ?? 0}</div>
            <div className="insight-stat-lbl">{s.label}</div>
            {s.href && <Link to={s.href} className="insight-stat-link">View →</Link>}
          </div>
        ))}
      </div>

      <div className="analytics-split panel-spaced">
        <div className="panel panel-shine lg-card-elevated">
          <span className="lg-edge" aria-hidden="true" />
          <h3>Activity — last 7 days</h3>
          <div className="bar-chart">
            {weekly.map((w: any) => (
              <div key={w.date} className="bar-col">
                <div className="bar-track">
                  <div className="bar-fill" style={{ height: `${(w.count / maxWeek) * 100}%` }} title={`${w.count} events`} />
                </div>
                <span className="bar-label">{w.day}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="panel panel-shine lg-card-elevated">
          <span className="lg-edge" aria-hidden="true" />
          <h3>Task pipeline</h3>
          <div className="pipeline">
            {Object.entries(data.tasksByStatus || {}).map(([status, count]) => (
              <div key={status} className="pipeline-row">
                <span className="pipeline-name">{status.replace("_", " ")}</span>
                <div className="pipeline-bar">
                  <div
                    className="pipeline-fill"
                    style={{ width: `${((count as number) / taskTotal) * 100}%`, background: STATUS_COLORS[status] || "var(--accent)" }}
                  />
                </div>
                <span className="pipeline-count">{count as number}</span>
              </div>
            ))}
          </div>
          {data.billing?.budgetInr > 0 && (
            <div className="spend-mini" style={{ marginTop: 20 }}>
              <span className="text-label">AI spend vs budget</span>
              <div className="budget-bar">
                <div
                  className={`budget-bar-fill ${(data.billing.budgetUsedPct || 0) > 90 ? "over" : ""}`}
                  style={{ width: `${Math.min(data.billing.budgetUsedPct || 0, 100)}%` }}
                />
              </div>
              <span className="text-caption">₹{data.billing.spentInr} / ₹{data.billing.budgetInr}</span>
            </div>
          )}
        </div>
      </div>

      {(data.usageByProvider && Object.keys(data.usageByProvider).length > 0) && (
        <div className="panel panel-shine panel-spaced">
          <h3>Usage & cost by provider</h3>
          <p className="text-caption" style={{ marginBottom: 12 }}>
            LLM, voice, and API spend breakdown — configure budget in Billing.
          </p>
          <div className="usage-provider-grid">
            {Object.entries(data.usageByProvider).map(([provider, inr]) => (
              <div key={provider} className="usage-provider-row">
                <span className="usage-provider-name">{provider}</span>
                <span className="usage-provider-amt">₹{Number(inr).toFixed(2)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {(data.insights || []).length > 0 && (
        <div className="panel panel-shine panel-spaced">
          <h3>AI team ideas</h3>
          <div className="insights-list">
            {data.insights.map((i: any) => (
              <div key={i.id} className="insight-card">
                <strong>{i.title}</strong>
                <p>{i.body}</p>
                <span className="text-caption">{formatDateTimeIST(i.ts)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="analytics-split panel-spaced">
        <div className="panel panel-shine">
          <h3>Team performance</h3>
          <div className="team-perf-list">
            {(data.byEmployee || []).map((e: any) => (
              <div key={e.id} className="team-perf-row">
                <img src={e.avatar} alt="" className="team-perf-ava" />
                <div className="team-perf-info">
                  <strong>{e.name}</strong>
                  <span className="text-caption">{e.role} · {e.provider}</span>
                </div>
                <div className="team-perf-metrics">
                  <span>{e.messages} msgs</span>
                  {e.tasksAssigned > 0 && <span>{e.tasksAssigned} tasks</span>}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="panel panel-shine">
          <h3>Recent activity</h3>
          <div className="timeline-feed">
            {(data.timeline || []).length === 0 && <p className="empty">No activity yet.</p>}
            {(data.timeline || []).map((a: any) => (
              <div key={a.id} className={`timeline-item ${a.kind}`}>
                <span className="timeline-kind">{a.kind}</span>
                <strong>{a.actor}</strong>
                <p>{a.content}</p>
                <span className="text-caption">{formatDateTimeIST(a.ts)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
