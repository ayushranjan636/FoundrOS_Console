import { useEffect, useState } from "react";
import { api } from "../api/client";

const COLS = [
  { id: "todo", label: "To do" },
  { id: "in_progress", label: "In progress" },
  { id: "review", label: "Review" },
  { id: "done", label: "Done" },
];

export default function TasksPage() {
  const [tasks, setTasks] = useState<any[]>([]);
  const [title, setTitle] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropCol, setDropCol] = useState<string | null>(null);

  const load = () => api<any>("/workspace/tasks").then((d) => setTasks(d.tasks)).catch(() => {});

  useEffect(() => { load(); }, []);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    await api("/workspace/tasks", { method: "POST", body: JSON.stringify({ title: title.trim() }) });
    setTitle("");
    load();
  }

  async function move(id: string, status: string) {
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, status } : t)));
    try {
      await api(`/workspace/tasks/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
    } catch {
      load();
    }
  }

  function onDragStart(e: React.DragEvent, id: string) {
    setDragId(id);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", id);
  }

  function onDragEnd() {
    setDragId(null);
    setDropCol(null);
  }

  function onDragOverCol(e: React.DragEvent, colId: string) {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDropCol(colId);
  }

  function onDragLeaveCol() {
    setDropCol(null);
  }

  function onDropCol(e: React.DragEvent, colId: string) {
    e.preventDefault();
    const id = e.dataTransfer.getData("text/plain") || dragId;
    setDropCol(null);
    setDragId(null);
    if (id) move(id, colId);
  }

  return (
    <div className="tasks-page">
      <div className="page-head">
        <p className="text-label">Work</p>
        <h2 className="text-headline" style={{ marginTop: 8 }}>Task tracker</h2>
        <p className="text-caption" style={{ marginTop: 8 }}>Drag cards between columns to update status.</p>
      </div>
      <form className="composer panel-spaced" onSubmit={add}>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New task…" />
        <button className="btn btn-sm">Add</button>
      </form>
      <div className="kanban">
        {COLS.map((col) => (
          <div
            key={col.id}
            className={`kanban-col panel ${dropCol === col.id ? "drop-target" : ""}`}
            onDragOver={(e) => onDragOverCol(e, col.id)}
            onDragLeave={onDragLeaveCol}
            onDrop={(e) => onDropCol(e, col.id)}
          >
            <h4>{col.label} <span className="col-count">{tasks.filter((t) => t.status === col.id).length}</span></h4>
            {tasks.filter((t) => t.status === col.id).map((t) => (
              <div
                key={t.id}
                className={`kanban-card ${dragId === t.id ? "dragging" : ""}`}
                draggable
                onDragStart={(e) => onDragStart(e, t.id)}
                onDragEnd={onDragEnd}
              >
                <div className="kc-drag" aria-hidden="true">⠿</div>
                <div className="kc-title">{t.title}</div>
                {t.description && <p className="kc-desc text-caption">{t.description}</p>}
                <div className="kc-meta">
                  <span className={`priority-tag ${t.priority}`}>{t.priority}</span>
                  {t.dueAt && <span className="text-caption">Due {new Date(t.dueAt).toLocaleDateString()}</span>}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
