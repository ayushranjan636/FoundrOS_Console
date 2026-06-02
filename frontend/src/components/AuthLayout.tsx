import { type ReactNode } from "react";
import { Icon } from "./Icons";

const HIGHLIGHTS: { icon: string; title: string; desc: string }[] = [
  { icon: "chat", title: "Delegate in plain language", desc: "Tell Maya what you need. She briefs the right teammate and reports back." },
  { icon: "phone", title: "Meet and call your team", desc: "Hop on a live voice room or 1:1 call — speak naturally, they answer." },
  { icon: "drafts", title: "Review before anything ships", desc: "Every post, pitch and email lands in your inbox for one-tap approval." },
];

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth-shell">
      <aside className="auth-aside">
        <div className="auth-aside-top">
          <div className="auth-logo">
            <span className="brand-mark sm">F</span>
            <span className="auth-logo-name">FoundrOS</span>
          </div>
          <h1 className="auth-hero">
            Run your startup with a team that never clocks out.
          </h1>
          <p className="auth-hero-sub">
            FoundrOS gives every founder a crew of AI teammates for social, outreach,
            marketing and sales — so the work keeps moving while you build.
          </p>
        </div>

        <ul className="auth-highlights">
          {HIGHLIGHTS.map((h) => (
            <li key={h.title}>
              <span className="auth-hl-icon"><Icon name={h.icon} size={18} /></span>
              <div>
                <strong>{h.title}</strong>
                <span>{h.desc}</span>
              </div>
            </li>
          ))}
        </ul>

        <p className="auth-aside-foot">Built for founders who'd rather ship than manage.</p>
      </aside>

      <main className="auth-main">
        <div className="auth-form-wrap page-enter">{children}</div>
      </main>
    </div>
  );
}
