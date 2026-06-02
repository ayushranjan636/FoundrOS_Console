import { Link, useNavigate } from "react-router-dom";
import { useState } from "react";
import { useAuth } from "../auth/AuthContext";
import GoogleSignInButton from "../components/GoogleSignInButton";
import AuthLayout from "../components/AuthLayout";
import { Icon } from "../components/Icons";

export default function LoginPage() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const { orgId } = await login(email, password);
      nav(orgId ? "/" : "/onboarding");
    } catch (err: any) {
      setError(err.message || "Login failed.");
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <div className="auth-head">
        <h2>Welcome back</h2>
        <p>Sign in to get your team moving.</p>
      </div>
      {error && <div className="banner">{error}</div>}
      <form onSubmit={submit} className="auth-form">
        <div className="field">
          <label>Email</label>
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" required />
        </div>
        <div className="field">
          <label>Password</label>
          <div className="field-pw">
            <input
              type={showPw ? "text" : "password"}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
            />
            <button type="button" className="pw-toggle" onClick={() => setShowPw((s) => !s)} aria-label={showPw ? "Hide password" : "Show password"}>
              <Icon name={showPw ? "eye-off" : "eye"} size={18} />
            </button>
          </div>
        </div>
        <button className="btn btn-block" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
      <div className="auth-divider"><span>or</span></div>
      <GoogleSignInButton onError={setError} />
      <p className="auth-foot">New to FoundrOS? <Link to="/signup">Create an account</Link></p>
    </AuthLayout>
  );
}
