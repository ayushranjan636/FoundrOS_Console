const TOKEN_KEY = "FoundrOS_token";
const LEGACY_TOKEN_KEYS = ["OfficeX_token", "slatemate_token"];

export function getToken(): string | null {
  const current = localStorage.getItem(TOKEN_KEY);
  if (current) return current;
  for (const legacyKey of LEGACY_TOKEN_KEYS) {
    const legacy = localStorage.getItem(legacyKey);
    if (legacy) {
      localStorage.setItem(TOKEN_KEY, legacy);
      localStorage.removeItem(legacyKey);
      return legacy;
    }
  }
  return null;
}

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

/** Parse fetch bodies safely — Safari throws "did not match the expected pattern" on res.json() for plain-text errors. */
export async function readJsonResponse(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!text.trim()) return {};
  try {
    const data = JSON.parse(text);
    return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  } catch {
    throw new Error(text.trim().slice(0, 240) || res.statusText || `Request failed (${res.status})`);
  }
}

function apiErrorMessage(res: Response, data: Record<string, unknown>): string {
  const detail = data.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && detail[0] && typeof detail[0] === "object" && detail[0] !== null && "msg" in detail[0]) {
    return String((detail[0] as { msg: unknown }).msg);
  }
  if (typeof data.error === "string") return data.error;
  return res.statusText || `Request failed (${res.status})`;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(`/api/v1${path}`, { ...init, headers });
  const data = await readJsonResponse(res);
  if (!res.ok) {
    throw new Error(apiErrorMessage(res, data));
  }
  return data as T;
}
