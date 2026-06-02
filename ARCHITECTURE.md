# FoundrOS v2 — React + FastAPI (Local)

Production-style architecture, runs entirely on your laptop.

## Stack

| Layer | Tech |
|-------|------|
| **Frontend** | React 18 + TypeScript + Vite + React Router |
| **Backend** | Python FastAPI + SQLAlchemy |
| **Database** | SQLite (`backend/data/FoundrOS.db`) |
| **Auth** | JWT (Bearer token) |

## What's different from v1 (Next.js)

- **No hardcoded employees** — team templates live in DB (`employee_templates`), org picks during onboarding
- **No JSON file store** — activity, drafts, meetings, tasks, settings all in SQLite
- **Org-scoped API keys** — stored in `org_providers` per organization
- **Split frontend/backend** — clean API boundary for future production deploy

## Quick start

```bash
chmod +x scripts/dev.sh
./scripts/dev.sh
```

Or run separately:

```bash
# Terminal 1 — API
cd backend
cp .env.example .env   # add API keys optional
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --reload --port 8000

# Terminal 2 — UI
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173**

## API docs

FastAPI auto-docs: **http://localhost:8000/docs**

## Legacy Next.js app

The original monolith remains in `/app` for reference. Use **frontend + backend** going forward.

## Local production tips

- Do not run `npm run build` in the old Next app while `npm run dev` is running (corrupts `.next`)
- Add API keys in **Settings** after onboarding (saved to DB)
- Share **Org ID** so teammates can join the same org
