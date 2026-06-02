import { useEffect, useState } from "react";
import { getToken } from "../api/client";

const cache = new Map<string, string>();

export function useAttachmentUrl(url: string | undefined) {
  const [blobUrl, setBlobUrl] = useState<string | null>(url ? cache.get(url) || null : null);

  useEffect(() => {
    if (!url) return;
    if (cache.has(url)) {
      setBlobUrl(cache.get(url)!);
      return;
    }
    const token = getToken();
    fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => r.blob())
      .then((b) => {
        const u = URL.createObjectURL(b);
        cache.set(url, u);
        setBlobUrl(u);
      })
      .catch(() => setBlobUrl(null));
  }, [url]);

  return blobUrl;
}

export function ChatAttachments({ attachments }: { attachments: { id: string; filename: string; mimeType: string; url: string; isImage?: boolean }[] }) {
  if (!attachments?.length) return null;
  return (
    <div className="msg-attachments">
      {attachments.map((a) => (
        <AttachmentItem key={a.id} att={a} />
      ))}
    </div>
  );
}

function AttachmentItem({ att }: { att: { filename: string; url: string; isImage?: boolean; mimeType: string } }) {
  const src = useAttachmentUrl(att.isImage ? att.url : undefined);
  async function download() {
    const token = getToken();
    const r = await fetch(att.url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    const b = await r.blob();
    const u = URL.createObjectURL(b);
    const link = document.createElement("a");
    link.href = u;
    link.download = att.filename;
    link.click();
    URL.revokeObjectURL(u);
  }
  if (att.isImage && src) {
    return <img className="msg-att-img" src={src} alt={att.filename} onClick={download} title={att.filename} />;
  }
  return (
    <button type="button" className="msg-att-file" onClick={download}>
      {att.filename}
    </button>
  );
}
