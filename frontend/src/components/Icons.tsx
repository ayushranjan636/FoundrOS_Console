/** Minimal line icons — no emoji, iOS-style. */
export function Icon({
  name,
  size = 20,
  className = "",
}: {
  name: string;
  size?: number;
  className?: string;
}) {
  const p = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, className: `icon ${className}` };

  switch (name) {
    case "office":
      return <svg {...p}><path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6" /></svg>;
    case "meeting":
      return <svg {...p}><path d="M12 14a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" /><path d="M17 11v1a5 5 0 0 1-10 0v-1M12 19v2" /></svg>;
    case "tasks":
      return <svg {...p}><path d="M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg>;
    case "analytics":
      return <svg {...p}><path d="M18 20V10M12 20V4M6 20v-6" /></svg>;
    case "drafts":
      return <svg {...p}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" /><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8" /></svg>;
    case "billing":
      return <svg {...p}><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20" /></svg>;
    case "settings":
      return <svg {...p}><circle cx="12" cy="12" r="3" /><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" /></svg>;
    case "sun":
      return <svg {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" /></svg>;
    case "moon":
      return <svg {...p}><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /></svg>;
    case "mic":
      return <svg {...p}><path d="M12 1a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3Z" /><path d="M19 10v1a7 7 0 0 1-14 0v-1M12 18v3" /></svg>;
    case "mic-off":
      return <svg {...p}><path d="M12 1a3 3 0 0 0-3 3v7M16 10v1a4 4 0 0 1-4 4M19 10v1a7 7 0 0 1-2.5 5.3M12 18v3M2 2l20 20" /></svg>;
    case "camera":
      return <svg {...p}><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2Z" /><circle cx="12" cy="13" r="4" /></svg>;
    case "camera-off":
      return <svg {...p}><path d="M2 2l20 20M7 7H3a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h14M16 8l2-3h2a2 2 0 0 1 2 2v5" /></svg>;
    case "screen":
      return <svg {...p}><rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8M12 17v4" /></svg>;
    case "screen-off":
      return <svg {...p}><path d="M2 2l20 20" /><rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8M12 17v4" /></svg>;
    case "chat":
      return <svg {...p}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>;
    case "community":
      return <svg {...p}><circle cx="9" cy="7" r="3" /><circle cx="15" cy="7" r="3" /><path d="M3 19c0-2.5 2.7-4 6-4s6 1.5 6 4" /><circle cx="18" cy="8" r="2.5" /><path d="M21 19c0-1.8-1.5-3.2-3.5-3.7" /></svg>;
    case "phone":
      return <svg {...p}><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" /></svg>;
    case "user":
      return <svg {...p}><circle cx="12" cy="8" r="4" /><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" /></svg>;
    case "ai":
      return <svg {...p}><path d="M12 2a4 4 0 0 1 4 4v1a4 4 0 0 1-8 0V6a4 4 0 0 1 4-4Z" /><path d="M6 10h12v2a6 6 0 0 1-12 0v-2Z" /><path d="M8 22h8M12 18v4" /></svg>;
    case "stop":
      return <svg {...p}><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" /></svg>;
    case "close":
      return <svg {...p}><path d="M18 6 6 18M6 6l12 12" /></svg>;
    case "chevron-left":
      return <svg {...p}><path d="m15 18-6-6 6-6" /></svg>;
    case "chevron-right":
      return <svg {...p}><path d="m9 18 6-6-6-6" /></svg>;
    case "menu":
      return <svg {...p}><path d="M4 6h16M4 12h16M4 18h16" /></svg>;
    case "bell":
      return <svg {...p}><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></svg>;
    case "upload":
      return <svg {...p}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="M17 8l-5-5-5 5" /><path d="M12 3v12" /></svg>;
    case "attach":
      return <svg {...p}><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>;
    case "send":
      return <svg {...p}><path d="m22 2-7 20-4-9-9-4Z" /><path d="M22 2 11 13" /></svg>;
    case "health":
      return <svg {...p}><path d="M22 12h-4l-3 9L9 3l-3 9H2" /></svg>;
    case "founders":
      return <svg {...p}><path d="M3 9h18v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9Z" /><path d="M3 9V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4" /><path d="M12 12v4" /><path d="M8 14h8" /></svg>;
    case "image":
      return <svg {...p}><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" /></svg>;
    case "eye":
      return <svg {...p}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></svg>;
    case "eye-off":
      return <svg {...p}><path d="M9.9 4.24A9.1 9.1 0 0 1 12 4c6.5 0 10 7 10 7a13.2 13.2 0 0 1-2.3 3.08M6.6 6.6A13.2 13.2 0 0 0 2 11s3.5 7 10 7a9.1 9.1 0 0 0 4.06-.94M14.1 14.1a3 3 0 0 1-4.24-4.24M2 2l20 20" /></svg>;
    default:
      return <svg {...p}><circle cx="12" cy="12" r="10" /></svg>;
  }
}

export const NAV_ICONS: Record<string, string> = {
  "/": "office",
  "/activity": "analytics",
  "/community": "community",
  "/meeting": "meeting",
  "/founders": "founders",
  "/tasks": "tasks",
  "/analytics": "analytics",
  "/notifications": "drafts",
  "/inbox": "drafts",
  "/drafts": "drafts",
  "/billing": "billing",
  "/settings": "settings",
};
