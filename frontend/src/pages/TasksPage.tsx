import { useEffect, useState } from "react";
import { api } from "../api/client";
import { formatDateIST } from "../lib/formatTime";

const COLS = [
  { id: "todo", label: "To do" },
  { id: "in_progress", label: "In progress" },
  { id: "review", label: "Review" },
  { id: "done", label: "Done" },
];

type Preview = {
  type: string;
  url?: string;
  title?: string;
  summary?: string;
  rows?: string[];
  lines?: string[];
};

function TaskPreview({ preview }: { preview: Preview }) {
  if (!preview) return null;
  if (preview.type === "sheet" && preview.rows?.length) {
    return (
      <div className="task-preview sheet">
        <span className="tp-label">Sheet preview</span>
        {preview.rows.slice(0, 5).map((r, i) => (
          <div key={i} className="tp-row">{r}</div>
        ))}
        {preview.url && (
          <a href={preview.url} target="_blank" rel="noreferrer" className="task-link">Open sheet ↗</a>
        )}
      </div>
    );
  }
  if ((preview.type === "doc" || preview.type === "post") && preview.summary) {
    return (
      <div className="task-preview doc">
        <span className="tp-label">{preview.type === "post" ? "Post" : "Doc"} preview</span>
        <p>{preview.summary.slice(0, 220)}{preview.summary.length > 220 ? "…" : ""}</p>
        {preview.url && (
          <a href={preview.url} target="_blank" rel="noreferrer" className="task-link">Open ↗</a>
        )}
      </div>
    );
  }
  if (preview.lines?.length) {
    return (
      <div className="task-preview text">
        {preview.lines.slice(0, 4).map((l, i) => (
          <div key={i} className="tp-row">{l}</div>
        ))}
      </div>
    );
  }
  if (preview.url) {
    return (
      <a href={preview.url} target="_blank" rel="noreferrer" className="task-link">
        Open deliverable ↗
      </a>
    );
  }
  return null;
}

export default function TasksPage() {
  const [tasks, setTasks] = useState<any[]>([]);
  const [members, setMembers] = useState<{ id: string; name: string }[]>([]);
  const [agents, setAgents] = useState<{ id: string; name: string; templateId: string }[]>([]);
  const [title, setTitle] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropCol, setDropCol] = useState<string | null>(null);

  const load = () =>
    api<any>("/workspace/tasks").then((d) => {
      setTasks(d.tasks || []);
      setMembers(d.members || []);
      setAgents(d.agents || []);
    }).catch(() => {});

  useEffect(() => {
    load();
    const iv = setInterval(load, 5000);
    return () => clearInterval(iv);
  }, []);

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
      load();
    } catch {
      load();
    }
  }

  async function assign(taskId: string, value: string) {
    if (!value) return;
    const [type, id] = value.split(":");
    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId
          ? {
              ...t,
              assigneeType: type,
              assigneeId: id,
              assigneeName:
                type === "user"
                  ? members.find((m) => m.id === id)?.name
                  : agents.find((a) => a.id === id)?.name,
            }
          : t
      )
    );
    await api(`/workspace/tasks/${taskId}`, {
      method: "PATCH",
      body: JSON.stringify({ assigneeType: type, assigneeId: id }),
    });
    load();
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

  const assignValue = (t: any) => {
    if (t.assigneeType === "user" && t.assigneeId) return `user:${t.assigneeId}`;
    if (t.assigneeId) return `ai:${t.assigneeId}`;
    return "";
  };

  return (
    <div className="tasks-page">
      <div className="page-head">
        <p className="text-label">Work</p>
        <h2 className="text-headline" style={{ marginTop: 8 }}>Task tracker</h2>
        <p className="text-caption" style={{ marginTop: 8 }}>
          Assign to humans or AI on one board. Deliverables show inline previews when ready.
        </p>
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
                className={`kanban-card ${dragId === t.id ? "dragging" : ""} ${t.status === "in_progress" ? "working" : ""}`}
                draggable
                onDragStart={(e) => onDragStart(e, t.id)}
                onDragEnd={onDragEnd}
              >
                <div className="kc-drag" aria-hidden="true">⠿</div>
                <div className="kc-title">{t.title}</div>
                {t.description && <p className="kc-desc text-caption">{t.description}</p>}
                {t.preview && <TaskPreview preview={t.preview} />}
                {!t.preview && t.result && (
                  <p className="kc-desc text-caption" style={{ opacity: 0.85 }}>
                    {t.result.split(/(https?:\/\/[^\s]+)/g).map((part: string, i: number) =>
                      /^https?:\/\//.test(part) ? (
                        <a key={i} href={part} target="_blank" rel="noreferrer" className="task-link">
                          Open in Google ↗
                        </a>
                      ) : (
                        part
                      )
                    )}
                  </p>
                )}
                <div className="kc-assign">
                  <select
                    className="assign-select"
                    value={assignValue(t)}
                    onChange={(e) => assign(t.id, e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <option value="">Unassigned</option>
                    <optgroup label="AI team">
                      {agents.map((a) => (
                        <option key={a.id} value={`ai:${a.id}`}>{a.name}</option>
                      ))}
                    </optgroup>
                    {members.length > 0 && (
                      <optgroup label="Humans">
                        {members.map((m) => (
                          <option key={m.id} value={`user:${m.id}`}>{m.name}</option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
                <div className="kc-meta">
                  <span className={`priority-tag ${t.priority}`}>{t.priority}</span>
                  {t.kpiTag && <span className="text-caption">{t.kpiTag}</span>}
                  {t.assigneeName && <span className="text-caption">{t.assigneeName}</span>}
                  {t.createdBy && <span className="text-caption">Created by {t.createdBy}</span>}
                  {t.doneBy && t.status === "done" && (
                    <span className="text-caption">Done by {t.doneBy}</span>
                  )}
                  {t.dueAt && <span className="text-caption">Due {formatDateIST(t.dueAt)}</span>}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
