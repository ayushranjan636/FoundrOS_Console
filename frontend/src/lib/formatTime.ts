/** All user-visible timestamps use Indian Standard Time (Asia/Kolkata). */

const IST = "Asia/Kolkata";

const TIME_OPTS: Intl.DateTimeFormatOptions = {
  timeZone: IST,
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
};

const DATE_OPTS: Intl.DateTimeFormatOptions = {
  timeZone: IST,
  day: "numeric",
  month: "short",
  year: "numeric",
};

const DATETIME_OPTS: Intl.DateTimeFormatOptions = {
  timeZone: IST,
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
};

export function formatTimeIST(iso: string | Date): string {
  return new Date(iso).toLocaleTimeString("en-IN", TIME_OPTS);
}

export function formatDateIST(iso: string | Date): string {
  return new Date(iso).toLocaleDateString("en-IN", DATE_OPTS);
}

export function formatDateTimeIST(iso: string | Date): string {
  return new Date(iso).toLocaleString("en-IN", DATETIME_OPTS);
}

/** Live clock for meeting room, headers, etc. */
export function nowTimeIST(): string {
  return new Date().toLocaleTimeString("en-IN", TIME_OPTS);
}
