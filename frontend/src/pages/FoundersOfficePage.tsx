import { useCallback, useEffect, useState } from "react";
import { Icon } from "../components/Icons";
import { api, getToken } from "../api/client";
import { useToast } from "../components/Toast";
import { formatDateIST } from "../lib/formatTime";

type Doc = { id: string; filename: string; mimeType: string; size: number; excerpt: string; createdAt: string };

export default function FoundersOfficePage() {
  const { toast } = useToast();
  const [tab, setTab] = useState<"upload" | "files" | "search">("upload");
  const [docs, setDocs] = useState<Doc[]>([]);
  const [drag, setDrag] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<{ id: string; filename: string; preview: string } | null>(null);
  const [query, setQuery] = useState("");
  const [answer, setAnswer] = useState("");
  const [matches, setMatches] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);

  const load = useCallback(() => {
    api<any>("/workspace/founders/documents").then((d) => setDocs(d.items || [])).catch(() => {});
  }, []);

  useEffect(() => { load(); }, [load]);

  async function uploadFiles(files: FileList | File[]) {
    const list = Array.from(files);
    if (!list.length) return;
    setUploading(true);
    try {
      for (const f of list) {
        const form = new FormData();
        form.append("file", f);
        const res = await fetch("/api/v1/workspace/founders/documents/upload", {
          method: "POST",
          headers: { Authorization: `Bearer ${getToken()}` },
          body: form,
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.detail || "Upload failed");
      }
      toast(`Uploaded ${list.length} file(s)`);
      load();
      setTab("files");
    } catch (e: any) {
      toast(e.message, "err");
    } finally {
      setUploading(false);
    }
  }

  async function openPreview(id: string) {
    const d = await api<any>(`/workspace/founders/documents/${id}`);
    setPreview({ id: d.id, filename: d.filename, preview: d.preview || d.excerpt });
    setTab("files");
  }

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    try {
      const d = await api<any>("/workspace/founders/search", { method: "POST", body: JSON.stringify({ query }) });
      setAnswer(d.answer);
      setMatches(d.matches || []);
    } catch (err: any) {
      toast(err.message, "err");
    } finally {
      setSearching(false);
    }
  }

  async function remove(id: string) {
    await api(`/workspace/founders/documents/${id}`, { method: "DELETE" });
    toast("File removed");
    if (preview?.id === id) setPreview(null);
    load();
  }

  async function downloadFile(id: string, filename: string) {
    const res = await fetch(`/api/v1/workspace/founders/documents/${id}/download`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!res.ok) return toast("Download failed", "err");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="founders-page page-enter">
      <div className="page-head">
        <p className="text-label">Knowledge</p>
        <h2 className="text-headline" style={{ marginTop: 8 }}>Founder's Office</h2>
        <p className="text-body" style={{ marginTop: 8 }}>
          Drop company files here. Your AI team uses this context to answer questions and find the right documents.
        </p>
      </div>

      <div className="settings-tabs">
        {(["upload", "files", "search"] as const).map((t) => (
          <button key={t} type="button" className={`settings-tab ${tab === t ? "active" : ""}`} onClick={() => setTab(t)}>
            {t === "upload" ? "Upload" : t === "files" ? "Context & Preview" : "Ask Agent"}
          </button>
        ))}
      </div>

      {tab === "upload" && (
        <div
          className={`dropzone panel panel-shine ${drag ? "drag" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); uploadFiles(e.dataTransfer.files); }}
        >
          <Icon name="upload" size={40} />
          <h3>Drop company files</h3>
          <p className="text-caption">PDF, TXT, MD, CSV, JSON — up to 15 MB each</p>
          <label className="btn" style={{ marginTop: 16 }}>
            {uploading ? "Uploading…" : "Choose files"}
            <input type="file" multiple hidden onChange={(e) => e.target.files && uploadFiles(e.target.files)} />
          </label>
        </div>
      )}

      {tab === "files" && (
        <div className="founders-grid">
          <div className="panel panel-shine file-list-panel">
            <h3>Context library ({docs.length})</h3>
            {docs.length === 0 && <p className="empty">No files yet. Upload documents to build company context.</p>}
            {docs.map((d) => (
              <div key={d.id} className="file-row">
                <button type="button" className="file-row-main" onClick={() => openPreview(d.id)}>
                  <Icon name="drafts" size={18} />
                  <div>
                    <strong>{d.filename}</strong>
                    <span className="text-caption">{(d.size / 1024).toFixed(1)} KB · {formatDateIST(d.createdAt)}</span>
                  </div>
                </button>
                <div className="file-row-actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => downloadFile(d.id, d.filename)}>Download</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => remove(d.id)}>Remove</button>
                </div>
              </div>
            ))}
          </div>
          <div className="panel panel-shine preview-panel">
            <h3>Preview</h3>
            {!preview && <p className="empty">Select a file to preview its contents.</p>}
            {preview && (
              <>
                <p className="text-caption" style={{ marginBottom: 8 }}>{preview.filename}</p>
                <pre className="doc-preview">{preview.preview || "No text preview for this file type."}</pre>
                <button type="button" className="btn btn-sm" onClick={() => downloadFile(preview.id, preview.filename)}>Download</button>
              </>
            )}
          </div>
        </div>
      )}

      {tab === "search" && (
        <div className="panel panel-shine">
          <h3>Ask about your files</h3>
          <p className="text-caption" style={{ marginBottom: 12 }}>Describe what you need — the agent searches your uploaded context.</p>
          <form className="composer" onSubmit={search}>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. Where is our pitch deck financials section?" />
            <button className="btn btn-sm" disabled={searching}>{searching ? "…" : "Search"}</button>
          </form>
          {answer && (
            <div className="search-answer">
              <strong>Agent</strong>
              <p>{answer}</p>
            </div>
          )}
          {matches.length > 0 && (
            <div className="match-list">
              {matches.map((m) => (
                <button key={m.id} type="button" className="search-hit" onClick={() => openPreview(m.id)}>
                  <strong>{m.filename}</strong>
                  <span className="text-caption">{m.excerpt}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
