# FoundrOS — Recommendations

Prioritized roadmap for taking the local-first v2 stack (React + FastAPI) to production quality.

## UI & Experience (next)

| Priority | Item | Why |
|----------|------|-----|
| High | **Framer Motion** for route + modal transitions | Spring physics closer to iOS; shared layout animations for chat bubbles |
| High | **Meeting webcam stage** | Port legacy `app/meeting/page.tsx` video grid into `frontend/src/pages/MeetingPage.tsx` |
| Medium | **Analytics charts** | Recharts dashboards for usage, tasks, and billing trends |
| Medium | **Haptic-style micro-interactions** | Button press scale, nav indicator slide, toast notifications |
| Low | **SF Symbols–style icon set** | Replace generic SVGs with a consistent 24px optical grid |

## Backend & Data

| Priority | Item | Why |
|----------|------|-----|
| Critical | **PostgreSQL** | SQLite is fine locally; Postgres for concurrent writes and production |
| Critical | **Encrypt API keys at rest** | Org provider keys should use Fernet/KMS, never plain text |
| High | **Wire `logUsage()` everywhere** | LLM, TTS, and image calls should feed billing/analytics |
| High | **WebSocket or SSE for activity** | Replace 2s polling on Office page with live stream |
| Medium | **Full tool-calling in agents** | Match legacy TypeScript agent capabilities (tasks, drafts, search) |
| Medium | **Auto-create tasks from meetings** | When a meeting confirms deliverables, spawn tasks in DB |

## Real-time & Voice

| Priority | Item | Why |
|----------|------|-----|
| High | **LiveKit / WebRTC** | True multi-participant voice; human org members join calls |
| Medium | **Streaming LLM responses** | Token-by-token chat instead of full round-trip wait |
| Medium | **Push-to-talk + VAD** | Browser mic capture with Sarvam STT pipeline |

## DevOps & Cleanup

| Priority | Item | Why |
|----------|------|-----|
| Medium | **Archive legacy `app/`** | Avoid confusion between port 3000 (Next.js) and 5173 (Vite) |
| Medium | **Docker Compose** | One command: Postgres + API + UI |
| Low | **E2E tests (Playwright)** | Signup → onboarding → chat smoke path |

## Security (before any public deploy)

- Rate-limit auth and LLM endpoints
- CORS locked to known origins
- JWT refresh tokens + short-lived access tokens
- Audit log for org settings and key changes
- Never commit `.env` — use `.env.example` only

## How to run (current stack)

```bash
./scripts/dev.sh
# UI  → http://localhost:5173
# API → http://localhost:8000/docs
```

Fresh signup required on v2 — data lives in `backend/data/FoundrOS.db`, separate from legacy Prisma DB.
