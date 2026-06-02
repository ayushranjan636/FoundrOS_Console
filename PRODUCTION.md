# Production deployment

FoundrOS runs as a **FastAPI backend** + **Vite React frontend**. SQLite is fine for single-tenant local use; for production multi-user deployments, use PostgreSQL.

## Quick start (Docker)

```bash
cp backend/.env.example backend/.env
# Edit JWT_SECRET and API keys

docker compose up -d --build
```

- Frontend: http://localhost:5173 (or serve `frontend/dist` behind nginx)
- API: http://localhost:8000/api/v1/health

## Environment variables

| Variable | Required | Notes |
|----------|----------|-------|
| `JWT_SECRET` | Yes | 32+ random chars in production |
| `DATABASE_URL` | Yes | `sqlite:///./data/FoundrOS.db` or `postgresql://...` |
| `CORS_ORIGINS` | Yes | Your frontend origin(s) |
| `OPENAI_API_KEY` | One of | Or org-level keys in Settings |
| `OLLAMA_BASE_URL` | For offline | Default `http://127.0.0.1:11434` |
| `SARVAM_API_KEY` | For voice | STT/TTS in Meeting Room |

## Offline AI (Ollama)

1. Install [Ollama](https://ollama.com)
2. `ollama pull llama3.2`
3. Set `OLLAMA_BASE_URL` and assign **ollama** provider to agents in Settings

Cloud keys are optional when Ollama is reachable. Voice still needs Sarvam or future local STT.

## Autonomous standup flow

1. **Scheduler** runs every minute; at org `standup_time` (UTC) it creates a `MeetingSession` and notification.
2. User sees **"Can we start without you?"** in the bell menu → **Start without me** runs the AI standup.
3. If **Autopilot** is on and no response within **3 minutes**, standup runs automatically.
4. AI generates **minutes**, creates **tasks** assigned to teammates, and notifies the founder.

Configure in **Settings → Automation**.

## Proactive ideas

Daily at **9:00 UTC**, the AI leadership team posts growth/product ideas to notifications (if enabled).

## Integrations (one-click OAuth)

All integrations use **Connect → OAuth → pick resources** in Settings → Integrations.

1. Add provider credentials to `backend/.env` — see `INTEGRATIONS.md` and `backend/.env.example`
2. Set `API_PUBLIC_URL` to your public API domain (OAuth redirect URIs)
3. Google covers Gmail, Sheets, Docs, Drive, YouTube with one sign-in (`GOOGLE_SETUP.md`)

Razorpay uses an API-key dialog (no OAuth redirect).

## Database

- Migrations run automatically on startup (`app/migrate.py`)
- SQLite uses WAL mode for smoother concurrent reads (`app/db_tuning.py`)
- Backup: copy `backend/data/FoundrOS.db` regularly

### PostgreSQL (recommended for production)

```env
DATABASE_URL=postgresql+psycopg2://user:pass@db:5432/FoundrOS
```

Install driver: `pip install psycopg2-binary`

## Security checklist

- [ ] Rotate `JWT_SECRET`
- [ ] Never commit real API keys (use `.env`, not git)
- [ ] Put API behind HTTPS (nginx / Caddy / ALB)
- [ ] Restrict CORS to your domain
- [ ] Encrypt org API keys at rest (future: use KMS or `cryptography.Fernet`)

## Build frontend for static hosting

```bash
cd frontend && npm ci && npm run build
# Serve dist/ with nginx; proxy /api to uvicorn
```

## Health check

```bash
curl http://localhost:8000/api/v1/health
```
