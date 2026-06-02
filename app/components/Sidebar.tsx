"use client";

import Link from "next/link";
import { signOut, useSession } from "next-auth/react";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon, NAV_ICONS } from "./Icons";

const LINKS = [
  { href: "/", label: "Office" },
  { href: "/meeting", label: "Meeting" },
  { href: "/tasks", label: "Tasks" },
  { href: "/analytics", label: "Analytics" },
  { href: "/drafts", label: "Drafts" },
  { href: "/billing", label: "Billing" },
  { href: "/settings", label: "Settings" },
];

interface Status {
  company: string;
  model: string;
  aiReady: boolean;
  voiceReady: boolean;
}

interface Props {
  collapsed: boolean;
  onToggleCollapse: () => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
}

export default function Sidebar({ collapsed, onToggleCollapse, theme, onToggleTheme }: Props) {
  const pathname = usePathname();
  const { data: session } = useSession();
  const [status, setStatus] = useState<Status | null>(null);
  const [org, setOrg] = useState<{ orgCode?: string; name?: string } | null>(null);

  useEffect(() => {
    fetch("/api/status").then((r) => r.json()).then(setStatus).catch(() => {});
    fetch("/api/org/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setOrg(d.org))
      .catch(() => {});
  }, [session?.orgId]);

  return (
    <aside className={`sidebar ${collapsed ? "collapsed" : ""}`}>
      <div className="side-top">
        <div className="brand">
          <div className="logo">{(org?.name || status?.company || "FoundrOS")[0]}</div>
          {!collapsed && (
            <div className="brand-text">
              <h1>{org?.name || status?.company || "FoundrOS"}</h1>
              <p>
                {org?.orgCode || "Personal workspace"}
                <span className="local-badge">Local</span>
              </p>
            </div>
          )}
        </div>
        <button
          className="icon-btn"
          onClick={onToggleCollapse}
          title={collapsed ? "Expand" : "Collapse"}
          aria-label="Toggle sidebar"
        >
          <Icon name={collapsed ? "chevron-right" : "chevron-left"} size={16} />
        </button>
      </div>

      <nav className="nav">
        {LINKS.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            className={pathname === l.href ? "active" : ""}
            title={l.label}
          >
            <span className="ico">
              <Icon name={NAV_ICONS[l.href] || "office"} size={18} />
            </span>
            <span className="label">{l.label}</span>
          </Link>
        ))}
      </nav>

      <div className="spacer" />

      <button className="theme-toggle" onClick={onToggleTheme} title="Toggle appearance">
        <span className="ico">
          <Icon name={theme === "dark" ? "moon" : "sun"} size={18} />
        </span>
        <span className="label">{theme === "dark" ? "Dark" : "Light"}</span>
      </button>

      <div className="statusbox">
        <div className="row">
          <span className={`pill ${status?.aiReady ? "ok" : "off"}`} />
          <span className="txt">{status?.aiReady ? status.model : "API keys needed"}</span>
        </div>
        <div className="row">
          <span className={`pill ${status?.voiceReady ? "ok" : "off"}`} />
          <span className="txt">{status?.voiceReady ? "Voice ready" : "Voice not set"}</span>
        </div>
        {!collapsed && session?.user?.email && (
          <button className="signout-btn" onClick={() => signOut({ callbackUrl: "/login" })}>
            Sign out
          </button>
        )}
      </div>
    </aside>
  );
}
