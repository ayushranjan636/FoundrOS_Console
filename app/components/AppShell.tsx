"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import Sidebar from "./Sidebar";

type Theme = "dark" | "light";

const BARE_LAYOUT = ["/login", "/signup", "/onboarding"];

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const bare = BARE_LAYOUT.some((p) => pathname?.startsWith(p));
  const [collapsed, setCollapsed] = useState(false);
  const [theme, setTheme] = useState<Theme>("dark");

  useEffect(() => {
    setCollapsed(localStorage.getItem("sidebar-collapsed") === "1");
    const saved = (localStorage.getItem("theme") as Theme | null) || null;
    const initial: Theme =
      saved ||
      (window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark");
    setTheme(initial);
    document.documentElement.dataset.theme = initial;
  }, []);

  function toggleCollapse() {
    setCollapsed((v) => {
      const next = !v;
      localStorage.setItem("sidebar-collapsed", next ? "1" : "0");
      return next;
    });
  }

  function toggleTheme() {
    setTheme((v) => {
      const next: Theme = v === "dark" ? "light" : "dark";
      localStorage.setItem("theme", next);
      document.documentElement.dataset.theme = next;
      return next;
    });
  }

  if (bare) {
    return <div className="bare-layout">{children}</div>;
  }

  return (
    <div className={`app ${collapsed ? "collapsed" : ""}`}>
      <Sidebar
        collapsed={collapsed}
        onToggleCollapse={toggleCollapse}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
      <main className="main">{children}</main>
    </div>
  );
}
