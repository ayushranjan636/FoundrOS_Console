import { useEffect, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import Sidebar from "./Sidebar";
import DashboardHeader from "./DashboardHeader";
import AmbientBackground from "./AmbientBackground";
import PageTransition from "./PageTransition";
import LoadingScreen from "./LoadingScreen";
import { RealtimeProvider } from "../realtime/RealtimeProvider";
import IncomingCallOverlay from "./IncomingCallOverlay";
import CommandPalette from "./CommandPalette";
import { Icon } from "./Icons";
import { useAppShortcuts } from "../hooks/useAppShortcuts";
import { useAuth } from "../auth/AuthContext";
import { api } from "../api/client";

const MOBILE_BP = 768;

export default function AppShell({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  const bare = ["/login", "/signup", "/onboarding", "/auth/google/callback"].includes(location.pathname);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">(
    () => (localStorage.getItem("theme") as "dark" | "light") || "dark"
  );
  const [onboardingDone, setOnboardingDone] = useState<boolean | null>(null);
  const [companyLogo, setCompanyLogo] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState("FoundrOS");
  const { cmdOpen, setCmdOpen } = useAppShortcuts();

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("theme", theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "light" ? "#f5f5f7" : "#000000");
  }, [theme]);

  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${MOBILE_BP}px)`);
    const update = () => {
      const mobile = mq.matches;
      setIsMobile(mobile);
      if (mobile) setCollapsed(true);
    };
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    document.body.style.overflow = mobileNavOpen ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [mobileNavOpen]);

  useEffect(() => {
    if (!user || bare) return;
    api<any>("/orgs/me")
      .then((d) => {
        setOnboardingDone(d.org.onboardingDone);
        setCompanyName(d.org.name || "FoundrOS");
        if (d.org.logo && (d.org.logo as string).length <= 80_000) {
          setCompanyLogo(d.org.logo);
        }
      })
      .catch(() => setOnboardingDone(false));
    api<any>("/orgs/logo")
      .then((d) => { if (d.companyLogo) setCompanyLogo(d.companyLogo); })
      .catch(() => {});
  }, [user, bare, location.pathname]);

  if (loading) return <><AmbientBackground /><LoadingScreen /></>;
  if (!user && !bare) return <Navigate to="/login" replace />;
  if (user && bare && !["/onboarding", "/auth/google/callback"].includes(location.pathname)) return <Navigate to="/" replace />;

  if (bare) {
    return (
      <>
        <AmbientBackground />
        <div className="bare-layout">
          <PageTransition>{children}</PageTransition>
        </div>
      </>
    );
  }

  if (onboardingDone === false) return <Navigate to="/onboarding" replace />;

  return (
    <RealtimeProvider>
      <AmbientBackground />
      <IncomingCallOverlay />
      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
      <div
        className="nav-backdrop"
        onClick={() => setMobileNavOpen(false)}
        aria-hidden="true"
      />
      {isMobile && (
        <header className="mobile-header">
          <button
            className="icon-btn"
            type="button"
            aria-label="Open menu"
            onClick={() => setMobileNavOpen(true)}
          >
            <Icon name="menu" size={18} />
          </button>
          <div className="mobile-brand">
            {companyLogo ? (
              <img className="mobile-logo" src={companyLogo} alt="" />
            ) : (
              <span className="mobile-logo-fallback">{companyName[0]}</span>
            )}
            <span className="mobile-header-title">{companyName}</span>
          </div>
        </header>
      )}
      <div className={`app ${!isMobile && collapsed ? "collapsed" : ""} ${mobileNavOpen ? "nav-open" : ""} ${isMobile ? "is-mobile" : ""}`}>
        <Sidebar
          collapsed={collapsed}
          onToggleCollapse={() => setCollapsed((c) => !c)}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
          isMobile={isMobile}
          onMobileClose={() => setMobileNavOpen(false)}
        />
        <main className="main">
          <DashboardHeader />
          <div className="main-body">
            <PageTransition>{children}</PageTransition>
          </div>
        </main>
      </div>
    </RealtimeProvider>
  );
}
