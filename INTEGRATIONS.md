# FoundrOS integrations — one-click connect

Users click **Connect** in Settings → Integrations. FoundrOS redirects to the provider OAuth screen, then returns to a **resource picker** (mailboxes, pages, Slack channels, Drive files, etc.).

## How it works

1. Admin adds OAuth app credentials to `backend/.env` (see below).
2. User clicks **Connect** on Gmail, Slack, Outlook, etc.
3. Provider OAuth consent screen opens.
4. After approval, user picks which resources the AI team can use.
5. Tokens are stored per org in `org_integrations`.

## Redirect URIs (register in each provider console)

Replace `https://api.yourdomain.com` with your production API URL (`API_PUBLIC_URL`).

| Platform | Callback URL |
|----------|----------------|
| Google | `https://api.yourdomain.com/api/v1/integrations/google/callback` |
| Microsoft | `https://api.yourdomain.com/api/v1/integrations/oauth/microsoft/callback` |
| Slack | `https://api.yourdomain.com/api/v1/integrations/oauth/slack/callback` |
| Notion | `https://api.yourdomain.com/api/v1/integrations/oauth/notion/callback` |
| LinkedIn | `https://api.yourdomain.com/api/v1/integrations/oauth/linkedin/callback` |
| Meta | `https://api.yourdomain.com/api/v1/integrations/oauth/meta/callback` |
| Stripe | `https://api.yourdomain.com/api/v1/integrations/oauth/stripe/callback` |
| Zoho | `https://api.yourdomain.com/api/v1/integrations/oauth/zoho/callback` |
| HubSpot | `https://api.yourdomain.com/api/v1/integrations/oauth/hubspot/callback` |
| Twitter/X | `https://api.yourdomain.com/api/v1/integrations/oauth/twitter/callback` |

Local dev uses `http://localhost:8000` — see `backend/.env.example`.

## Environment variables

Copy `backend/.env.example` → `backend/.env` and fill in the providers you need. Integrations show **Ready** when credentials exist, **Setup needed** when they don't.

- **Google** — one sign-in covers Gmail, Sheets, Docs, Drive, YouTube. See `GOOGLE_SETUP.md`.
- **Zoho Mail / CRM** — create a client at [Zoho API Console](https://api-console.zoho.com/), add redirect URI below, set `ZOHO_CLIENT_ID` + `ZOHO_CLIENT_SECRET` in `backend.env`, restart backend. Scopes: `ZohoMail.messages.ALL`, `ZohoCRM.modules.ALL`.
- **Razorpay** — API key modal (no OAuth); user pastes Key ID + secret in the connect dialog.

## Production checklist

```env
API_PUBLIC_URL=https://api.yourdomain.com
FRONTEND_URL=https://app.yourdomain.com
CORS_ORIGINS=https://app.yourdomain.com
JWT_SECRET=<random-32+-chars>
```

Deploy with Docker:

```bash
cp backend/.env.example backend/.env
# Edit secrets and OAuth credentials
docker compose up -d --build
```

Frontend nginx proxies `/api/` to the backend container — OAuth callbacks hit the API directly.
