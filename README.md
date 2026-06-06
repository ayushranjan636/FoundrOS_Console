# FoundrOS — Your Autonomous AI Startup Team

A virtual office of **AI employees** with real analytics, voice meetings, task automation, and a unified activity feed — deployed at [console.foundros.space](https://console.foundros.space).

## Stack

| Layer | Tech |
|-------|------|
| **Frontend** | React 18 + TypeScript + Vite |
| **Backend** | Python FastAPI + SQLAlchemy |
| **Database** | SQLite (local dev) / S3-backed SQLite (production) |
| **Auth** | JWT + Google OAuth |
| **Voice** | Deepgram (English) + Sarvam (Hindi) |
| **LLM** | OpenAI → Anthropic → Gemini → Grok (cloud-only) |

## Quick start (local)

```bash
chmod +x scripts/dev.sh
./scripts/dev.sh
```

Open **http://localhost:5173** — API docs at **http://localhost:8000/docs**.

Or run separately:

```bash
# Terminal 1 — API
cd backend
cp .env.example .env
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --reload --port 8000

# Terminal 2 — UI
cd frontend
npm install && npm run dev
```

## Production (AWS EC2)

See **[AWS_DEPLOY.md](./AWS_DEPLOY.md)** and **[PRODUCTION.md](./PRODUCTION.md)**.

```bash
./scripts/deploy-ec2.sh          # full deploy
./scripts/restart-ec2-containers.sh  # rebuild + restart containers
```

## Project structure

```
backend/app/     FastAPI API, agents, services, plugins
frontend/src/    React UI (office, meetings, tasks, settings)
scripts/         dev.sh, deploy-ec2.sh, destroy-ec2.sh
docker-compose.yml
```

## Docs

- [ARCHITECTURE.md](./ARCHITECTURE.md) — system design
- [GOOGLE_SETUP.md](./GOOGLE_SETUP.md) — OAuth setup
- [INTEGRATIONS.md](./INTEGRATIONS.md) — Slack, WhatsApp, Google
- [AWS_DEPLOY.md](./AWS_DEPLOY.md) — EC2 + S3 deployment
