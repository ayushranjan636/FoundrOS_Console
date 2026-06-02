import { useRef, useState } from "react";
import { Icon } from "./Icons";
import SendButton from "./SendButton";
import { getToken, readJsonResponse } from "../api/client";

export type PendingAttachment = {
  id: string;
  filename: string;
  mimeType: string;
  url: string;
  isImage?: boolean;
  preview?: string;
};

type Props = {
  placeholder: string;
  employeeId?: string;
  onSent: (userText: string, reply: string, attachments: PendingAttachment[]) => void;
  onError: (msg: string) => void;
};

export default function ChatComposer({ placeholder, employeeId, onSent, onError }: Props) {
  const [input, setInput] = useState("");
  const [pending, setPending] = useState<PendingAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function uploadFile(file: File) {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const token = getToken();
      const res = await fetch("/api/v1/workspace/chat/attachments", {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const data = await readJsonResponse(res);
      if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Upload failed");
      const item: PendingAttachment = data as unknown as PendingAttachment;
      if (data.isImage) {
        item.preview = URL.createObjectURL(file);
      }
      setPending((p) => [...p, item]);
    } catch (e: any) {
      onError(e.message || "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  function onFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files) return;
    Array.from(files).forEach((f) => uploadFile(f));
    e.target.value = "";
  }

  function removePending(id: string) {
    setPending((p) => {
      const item = p.find((x) => x.id === id);
      if (item?.preview) URL.revokeObjectURL(item.preview);
      return p.filter((x) => x.id !== id);
    });
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (sending || uploading) return;
    const text = input.trim();
    if (!text && pending.length === 0) return;

    const fd = new FormData();
    if (text) fd.append("message", text);
    if (employeeId) fd.append("employeeId", employeeId);
    if (pending.length) fd.append("attachmentIds", JSON.stringify(pending.map((p) => p.id)));

    setInput("");
    const sentAttachments = [...pending];
    setPending([]);
    setSending(true);

    try {
      const token = getToken();
      const res = await fetch("/api/v1/workspace/chat", {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const data = await readJsonResponse(res);
      if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Send failed");
      onSent(text || "(attachment)", String(data.reply ?? ""), sentAttachments);
    } catch (err: any) {
      setPending(sentAttachments);
      onError(err.message || "Send failed");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="composer-wrap">
      {pending.length > 0 && (
        <div className="composer-pending">
          {pending.map((p) => (
            <div key={p.id} className="pending-att">
              {p.preview ? (
                <img src={p.preview} alt="" className="pending-thumb" />
              ) : (
                <span className="pending-name">{p.filename}</span>
              )}
              <button type="button" className="pending-rm" onClick={() => removePending(p.id)} aria-label="Remove">
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      <form className="composer" onSubmit={send}>
        <button
          type="button"
          className="attach-btn"
          title="Attach photo or document"
          disabled={uploading || sending}
          onClick={() => fileRef.current?.click()}
        >
          <Icon name="attach" size={20} />
        </button>
        <input
          ref={fileRef}
          type="file"
          hidden
          multiple
          accept="image/*,.pdf,.txt,.md,.doc,.docx,.xls,.xlsx,.json"
          onChange={onFiles}
        />
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={placeholder}
          disabled={sending}
        />
        <SendButton disabled={sending || uploading} loading={uploading || sending} />
      </form>
    </div>
  );
}
