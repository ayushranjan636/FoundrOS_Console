const KEY = "foundros_meeting_queue";

export interface QueuedUtterance {
  id: string;
  blob: string;
  createdAt: number;
}

export function loadQueue(): QueuedUtterance[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "[]");
  } catch {
    return [];
  }
}

export function saveQueue(items: QueuedUtterance[]) {
  localStorage.setItem(KEY, JSON.stringify(items.slice(-20)));
}

export async function enqueueBlob(blob: Blob): Promise<void> {
  const b64 = await blobToBase64(blob);
  const items = loadQueue();
  items.push({ id: crypto.randomUUID(), blob: b64, createdAt: Date.now() });
  saveQueue(items);
}

export async function flushQueue(send: (blob: Blob) => Promise<void>): Promise<number> {
  const items = loadQueue();
  if (!items.length) return 0;
  let sent = 0;
  const remaining: QueuedUtterance[] = [];
  for (const item of items) {
    try {
      const blob = base64ToBlob(item.blob);
      await send(blob);
      sent++;
    } catch {
      remaining.push(item);
    }
  }
  saveQueue(remaining);
  return sent;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

function base64ToBlob(b64: string): Blob {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: "audio/webm" });
}
