import { Link, useNavigate } from "react-router-dom";
import { useState } from "react";
import { useAuth } from "../auth/AuthContext";
import GoogleSignInButton from "../components/GoogleSignInButton";
import AuthLayout from "../components/AuthLayout";
import { Icon } from "../components/Icons";

export default function SignupPage() {
  const { signup } = useAuth();
  const nav = useNavigate();
  const [name, setName] = useState("");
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
      await signup(name, email, password);
      nav("/onboarding");
    } catch (err: any) {
      setError(err.message || "Signup failed.");
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <div className="auth-head">
        <h2>Create your account</h2>
        <p>Set up your AI office in under a minute.</p>
      </div>
      {error && <div className="banner">{error}</div>}
      <form onSubmit={submit} className="auth-form">
        <div className="field">
          <label>Full name</label>
          <input value={name} autoComplete="name" onChange={(e) => setName(e.target.value)} placeholder="Ada Lovelace" required />
        </div>
        <div className="field">
          <label>Work email</label>
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" required />
        </div>
        <div className="field">
          <label>Password</label>
          <div className="field-pw">
            <input
              type={showPw ? "text" : "password"}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              minLength={6}
              required
            />
            <button type="button" className="pw-toggle" onClick={() => setShowPw((s) => !s)} aria-label={showPw ? "Hide password" : "Show password"}>
              <Icon name={showPw ? "eye-off" : "eye"} size={18} />
            </button>
          </div>
        </div>
        <button className="btn btn-block" disabled={busy}>{busy ? "Creating account…" : "Create account"}</button>
      </form>
      <div className="auth-divider"><span>or</span></div>
      <GoogleSignInButton label="Sign up with Google" onError={setError} />
      <p className="auth-foot">Already have an account? <Link to="/login">Sign in</Link></p>
    </AuthLayout>
  );
}
