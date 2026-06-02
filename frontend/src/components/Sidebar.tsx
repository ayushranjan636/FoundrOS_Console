import { Link, useLocation } from "react-router-dom";
import { useEffect, useState } from "react";
import { Icon, NAV_ICONS } from "./Icons";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";

const LINKS = [
  { href: "/", label: "Office" },
  { href: "/community", label: "Community" },
  { href: "/meeting", label: "Meeting" },
  { href: "/founders", label: "Founder's Office" },
  { href: "/inbox", label: "Inbox" },
  { href: "/tasks", label: "Tasks" },
  { href: "/analytics", label: "Analytics" },
  { href: "/drafts", label: "Drafts" },
  { href: "/billing", label: "Billing" },
  { href: "/settings", label: "Settings" },
];

export default function Sidebar({
  collapsed,
  onToggleCollapse,
  theme,
  onToggleTheme,
  isMobile = false,
  onMobileClose,
}: {
  collapsed: boolean;
  onToggleCollapse: () => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  isMobile?: boolean;
  onMobileClose?: () => void;
}) {
  const location = useLocation();
  const { user, logout } = useAuth();
  const [status, setStatus] = useState<{ company: string; model: string; aiReady: boolean; voiceReady: boolean } | null>(null);
  const [org, setOrg] = useState<{ orgCode?: string; name?: string; logo?: string } | null>(null);

  useEffect(() => {
    api<any>("/workspace/status").then(setStatus).catch(() => {});
    api<any>("/orgs/me").then((d) => setOrg({ orgCode: d.org.orgCode, name: d.org.name, logo: d.org.logo })).catch(() => {});
  }, [location.pathname]);

  return (
    <aside className={`sidebar ${collapsed ? "collapsed" : ""}`}>
      <div className="side-top">
        <div className="brand">
          {org?.logo ? (
            <img className="logo logo-img" src={org.logo} alt="" />
          ) : (
            <div className="logo">{(org?.name || status?.company || "FoundrOS")[0]}</div>
          )}
          {!collapsed && (
            <div className="brand-text">
              <h1>{org?.name || status?.company || "FoundrOS"}</h1>
              <p>
                <span className="org-code">{org?.orgCode || "Personal workspace"}</span>
                <span className="local-badge">Local</span>
              </p>
            </div>
          )}
        </div>
        <button className="icon-btn" onClick={onToggleCollapse} aria-label="Toggle sidebar">
          <Icon name={collapsed ? "chevron-right" : "chevron-left"} size={16} />
        </button>
      </div>
      <nav className="nav">
        {LINKS.map((l) => (
          <Link
            key={l.href}
            to={l.href}
            className={location.pathname === l.href ? "active" : ""}
            onClick={() => isMobile && onMobileClose?.()}
          >
            <span className="ico">
              <Icon name={NAV_ICONS[l.href] || "office"} size={18} />
            </span>
            <span className="label">{l.label}</span>
          </Link>
        ))}
      </nav>
      <div className="spacer" />
      <button className="theme-toggle" onClick={onToggleTheme}>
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
        {!collapsed && user && (
          <button className="signout-btn" onClick={logout}>
            Sign out
          </button>
        )}
      </div>
    </aside>
  );
}
