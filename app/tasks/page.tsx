"use client";

import { useEffect, useState } from "react";

interface Task {
  id: string;
  title: string;
  description?: string;
  status: string;
  priority: string;
  assigneeType: string;
  kpiTag?: string;
  user?: { name: string };
  aiEmployee?: { name: string; avatar: string };
}

const COLS = ["todo", "in_progress", "review", "done"];

export default function TasksPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [title, setTitle] = useState("");

  const load = () =>
    fetch("/api/tasks")
      .then((r) => r.json())
      .then((d) => setTasks(d.tasks || []));

  useEffect(() => { load(); }, []);

  async function addTask(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, assigneeType: "ai" }),
    });
    setTitle("");
    load();
  }

  return (
    <div>
      <div className="page-head">
        <h2>Tasks & KPI</h2>
        <p>Track work progress for your team and AI employees.</p>
      </div>

      <form className="composer" onSubmit={addTask} style={{ marginBottom: 20 }}>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New task…" />
        <button className="btn">Add task</button>
      </form>

      <div className="kanban">
        {COLS.map((col) => (
          <div className="kanban-col" key={col}>
            <h4>{col.replace("_", " ")}</h4>
            {tasks.filter((t) => t.status === col).map((t) => (
              <div className="kanban-card" key={t.id}>
                <div className="kc-title">{t.title}</div>
                <div className="kc-meta">
                  {t.assigneeType === "ai" && t.aiEmployee ? (
                    <>AI · {t.aiEmployee.name}</>
                  ) : t.user ? (
                    <>{t.user.name}</>
                  ) : (
                    "Unassigned"
                  )}
                  {t.kpiTag && <span className="kpi-tag">{t.kpiTag}</span>}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
