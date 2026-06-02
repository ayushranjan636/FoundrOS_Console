import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { setToken } from "../api/client";
import { useAuth } from "../auth/AuthContext";

export default function AuthGoogleCallbackPage() {
  const [searchParams] = useSearchParams();
  const nav = useNavigate();
  const { refresh } = useAuth();
  const [message, setMessage] = useState("Signing you in…");

  useEffect(() => {
    const token = searchParams.get("token");
    const error = searchParams.get("error");
    if (error) {
      setMessage(error === "access_denied" ? "Google sign-in was cancelled." : `Sign-in failed: ${error.replace(/_/g, " ")}`);
      setTimeout(() => nav("/login", { replace: true }), 2500);
      return;
    }
    if (!token) {
      nav("/login", { replace: true });
      return;
    }
    setToken(token);
    refresh()
      .then(() => {
        const orgId = searchParams.get("orgId");
        nav(orgId ? "/" : "/onboarding", { replace: true });
      })
      .catch(() => {
        setMessage("Could not complete sign-in.");
        setTimeout(() => nav("/login", { replace: true }), 2500);
      });
  }, []);

  return (
    <div className="auth-page">
      <div className="auth-card lg-surface panel-shine page-enter" style={{ textAlign: "center" }}>
        <div className="auth-brand">
          <div className="brand-mark">F</div>
          <h1>Google</h1>
        </div>
        <p className="auth-sub">{message}</p>
      </div>
    </div>
  );
}
