# FoundrOS — Your Autonomous AI Startup Team

A virtual office of **AI employees** with cute names, avatars, real analytics, and a **live voice
meeting room** where you turn on your camera + mic, speak, and your team talks back.

- **Maya** 🧑‍💼 — Chief of Staff (your manager; delegates to everyone)
- **Riya** 📱 — Social Media Lead
- **Kabir** 🏫 — School Outreach Specialist
- **Tara** 📣 — Marketing Strategist
- **Veer** 💼 — Sales Lead

## Features

- **Office dashboard** — chat with Maya; she delegates tasks to the right teammate and they report back. Watch the whole flow in the live activity feed.
- **Analytics** — charts of what each employee produced (tasks, drafts), work breakdown, weekly activity, and an employee scorecard.
- **Meeting Room** — a real conference room. Join with your camera + mic, *speak*, and employees respond out loud (and even cross-question you when something's unclear). Example: tell Riya "1 post every day" and she'll reply "Got it sir! Which platforms should I prioritize?".
- **Drafts** — review/approve everything the team creates.

## Tech

- **Next.js (App Router) + React + TypeScript** — single full-stack app.
- **OpenAI (GPT)** — the employees' brains + the delegation hierarchy.
- **Sarvam AI** — Speech-to-Text (you talking) + Text-to-Speech (employee voices).
- JSON file storage (`/data`) — zero database setup.

## Setup

1. **Install:**

   ```bash
   npm install
   ```

2. **Add your keys:**

   ```bash
   cp .env.example .env.local
   ```

   Then edit `.env.local`:
   - `OPENAI_API_KEY` (required) — https://platform.openai.com/api-keys
   - `SARVAM_API_KEY` (for the voice meeting) — https://dashboard.sarvam.ai
   - `COMPANY_NAME`, `COMPANY_DESCRIPTION` (optional)

3. **Run:**

   ```bash
   npm run dev
   ```

   Open **http://localhost:3000**.

> The Meeting Room needs microphone + camera permission in your browser. If `SARVAM_API_KEY`
> isn't set, you can still type in the meeting and employees reply using your browser's built-in voice.

## How the hierarchy works

```
You ──chat──▶ Maya (Chief of Staff)
                 │  delegates (tool calls)
        ┌────────┼──────────┬───────────┐
        ▼        ▼          ▼           ▼
      Riya     Kabir       Tara        Veer
   (social)  (outreach)  (marketing)  (sales)
        └──────── report back to Maya ─┘
```

Delegation is real: Maya calls a `delegate_to_*` tool, that employee's own GPT agent runs with its
tools, produces a result, and reports back — all recorded for the activity feed and analytics.

## Project structure

```
app/
  page.tsx              # Office dashboard (team + chat + activity)
  meeting/page.tsx      # Live voice conference room
  analytics/page.tsx    # Charts + scorecard
  drafts/page.tsx       # Review/approve drafts
  components/Sidebar.tsx
  api/                  # chat, employees, analytics, drafts, meeting/speak, status, activity
lib/
  employees.ts          # names, avatars, voices, personas
  agents.ts             # GPT hierarchy + delegation + meeting orchestration
  tools.ts              # drafting tools
  sarvam.ts             # Sarvam STT + TTS
  store.ts              # JSON persistence
  analytics.ts          # stats
```

## Add a new employee

Add an entry in `lib/employees.ts` (name, avatar seed, Sarvam `voice`, persona, tools). Maya
automatically gains a `delegate_to_<id>` ability, and they show up in the office, analytics, and
the meeting room.
