import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { useToast } from "../components/Toast";

export default function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const { toast } = useToast();

  useEffect(() => {
    if (open) {
      setQ("");
      setTimeout(() => ref.current?.focus(), 50);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!q.trim() || busy) return;
    setBusy(true);
    try {
      const d = await api<any>("/workspace/command", { method: "POST", body: JSON.stringify({ text: q.trim() }) });
      if (d.message) toast(d.message);
      if (d.href) navigate(d.href);
      onClose();
    } catch (err: any) {
      toast(err.message || "Command failed", "err");
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  return (
    <div className="cmd-overlay" onClick={onClose}>
      <div className="cmd-panel panel panel-shine" onClick={(e) => e.stopPropagation()}>
        <form onSubmit={submit}>
          <input
            ref={ref}
            className="cmd-input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder='Try "assign veer 20 mumbai leads" or type meeting…'
            disabled={busy}
          />
        </form>
        <p className="cmd-hints text-caption">
          Shortcuts: <kbd>M</kbd> meeting · <kbd>T</kbd> tasks · <kbd>/</kbd> command · <kbd>Esc</kbd> close
        </p>
      </div>
    </div>
  );
}
