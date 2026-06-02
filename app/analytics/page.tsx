"use client";

import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

interface EmployeeStat {
  id: string;
  name: string;
  role: string;
  avatar: string;
  color: string;
  tasksDone: number;
  drafts: number;
  messages: number;
  lastActive: string | null;
}

interface Analytics {
  totals: { tasks: number; tasksDone: number; drafts: number; meetings: number; messages: number };
  draftsByKind: { name: string; value: number }[];
  perEmployee: EmployeeStat[];
  activityByDay: { day: string; events: number }[];
}

const PIE_COLORS = ["#6d8bff", "#ff6fa5", "#34d399", "#fbbf24", "#8a6dff"];

export default function AnalyticsPage() {
  const [data, setData] = useState<Analytics | null>(null);
  const [dark, setDark] = useState(true);

  useEffect(() => {
    const load = () =>
      fetch("/api/analytics")
        .then((r) => r.json())
        .then(setData)
        .catch(() => {});
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const update = () => setDark(document.documentElement.dataset.theme !== "light");
    update();
    const obs = new MutationObserver(update);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);

  const gridColor = dark ? "#283153" : "#e2e8f0";
  const axisColor = dark ? "#94a0c0" : "#64748b";
  const tooltipStyle = {
    background: dark ? "#141a2e" : "#ffffff",
    border: `1px solid ${gridColor}`,
    borderRadius: 12,
    color: dark ? "#e8ecf6" : "#1a2235",
  };

  if (!data) {
    return (
      <div>
        <div className="page-head">
          <h2>Analytics</h2>
          <p>Loading your team's performance…</p>
        </div>
      </div>
    );
  }

  const stats = [
    { num: data.totals.tasksDone, lbl: "Tasks completed" },
    { num: data.totals.drafts, lbl: "Drafts created" },
    { num: data.totals.meetings, lbl: "Meeting lines" },
    { num: data.totals.messages, lbl: "Conversations" },
  ];

  const empChart = data.perEmployee.map((e) => ({
    name: e.name,
    Drafts: e.drafts,
    Tasks: e.tasksDone,
  }));

  return (
    <div>
      <div className="page-head">
        <h2>Analytics</h2>
        <p>What your AI employees have been getting done.</p>
      </div>

      <div className="stat-grid" style={{ marginBottom: 18 }}>
        {stats.map((s) => (
          <div className="stat" key={s.lbl}>
            <div className="num">{s.num}</div>
            <div className="lbl">{s.lbl}</div>
          </div>
        ))}
      </div>

      <div className="grid" style={{ gridTemplateColumns: "1.4fr 1fr", marginBottom: 18 }}>
        <div className="panel">
          <h3>Output by employee</h3>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={empChart}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis dataKey="name" stroke={axisColor} fontSize={12} />
              <YAxis stroke={axisColor} fontSize={12} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend />
              <Bar dataKey="Tasks" fill="#6d8bff" radius={[6, 6, 0, 0]} />
              <Bar dataKey="Drafts" fill="#8a6dff" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="panel">
          <h3>Work breakdown</h3>
          {data.draftsByKind.length === 0 ? (
            <p className="empty">No work produced yet.</p>
          ) : (
            <ResponsiveContainer width="100%" height={280}>
              <PieChart>
                <Pie
                  data={data.draftsByKind}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  outerRadius={95}
                  label
                >
                  {data.draftsByKind.map((_, i) => (
                    <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={tooltipStyle} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <div className="panel" style={{ marginBottom: 18 }}>
        <h3>Activity over the week</h3>
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={data.activityByDay}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
            <XAxis dataKey="day" stroke={axisColor} fontSize={12} />
            <YAxis stroke={axisColor} fontSize={12} allowDecimals={false} />
            <Tooltip contentStyle={tooltipStyle} />
            <Line type="monotone" dataKey="events" stroke="#34d399" strokeWidth={3} dot={{ r: 4 }} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="panel">
        <h3>Employee scorecard</h3>
        <table className="emp-table">
          <thead>
            <tr>
              <th>Employee</th>
              <th>Role</th>
              <th>Tasks done</th>
              <th>Drafts</th>
              <th>Last active</th>
            </tr>
          </thead>
          <tbody>
            {data.perEmployee.map((e) => (
              <tr key={e.id}>
                <td>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img className="row-ava" src={e.avatar} alt={e.name} />
                  <strong>{e.name}</strong>
                </td>
                <td style={{ color: "var(--muted)" }}>{e.role}</td>
                <td>{e.tasksDone}</td>
                <td>{e.drafts}</td>
                <td style={{ color: "var(--muted)" }}>
                  {e.lastActive
                    ? new Date(e.lastActive).toLocaleString([], {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
