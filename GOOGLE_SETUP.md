# Google Workspace integration for FoundrOS

Connect **Gmail**, **Google Sheets**, **Google Docs**, and **Google Drive** with one Google sign-in.

## What you need from Google Cloud

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a project (e.g. `FoundrOS`)
3. **APIs & Services → Library** — enable:
   - Google Drive API
   - Google Sheets API
   - Google Docs API
   - Gmail API
4. **APIs & Services → OAuth consent screen**
   - User type: **External** (or Internal for Workspace org)
   - App name: `FoundrOS`
   - Support email: your email
   - Scopes: add the scopes listed below (or add during first test)
   - Test users: add your Gmail while app is in "Testing"
5. **APIs & Services → Credentials → Create credentials → OAuth client ID**
   - Application type: **Web application**
   - Authorized redirect URIs — add **all four** (Google treats localhost and 127.0.0.1 as different):
     ```
     http://localhost:8000/api/v1/auth/google/callback
     http://127.0.0.1:8000/api/v1/auth/google/callback
     http://localhost:8000/api/v1/integrations/google/callback
     http://127.0.0.1:8000/api/v1/integrations/google/callback
     ```
     For production, also add:
     ```
     https://your-api-domain.com/api/v1/integrations/google/callback
     https://your-api-domain.com/api/v1/auth/google/callback
     ```
6. Copy **Client ID** and **Client secret**

## FoundrOS `.env` (backend/.env)

```env
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-your-secret
GOOGLE_REDIRECT_URI=http://localhost:8000/api/v1/integrations/google/callback
GOOGLE_AUTH_REDIRECT_URI=http://localhost:8000/api/v1/auth/google/callback
FRONTEND_URL=http://localhost:5173
```

Restart the backend after saving.

## Sign in / Sign up with Google

1. Open **Login** or **Create account**
2. Click **Continue with Google** (or **Sign up with Google**)
3. Choose your Google account — new users are registered automatically; existing email accounts are linked

Uses the same OAuth client as Workspace integrations, with a separate redirect URI and lighter scopes (`openid`, `email`, `profile` only).

## Connect Workspace in the app

1. Open **Settings → Integrations**
2. Click **Connect Google Account** (or Connect on any Google product)
3. Sign in with Google and approve permissions
4. You’ll return to Settings — Gmail, Sheets, Docs, and Drive show **connected**

## Scopes requested

| Product | Scope |
|---------|--------|
| Profile | `openid`, `email`, `profile` |
| Sheets | `spreadsheets` |
| Docs | `documents` |
| Drive | `drive.file` |
| Gmail | `gmail.compose`, `gmail.readonly` |

## Production checklist

- [ ] Publish OAuth consent screen (or keep Testing with test users)
- [ ] Use HTTPS for `FRONTEND_URL` and production redirect URI
- [ ] Store `GOOGLE_CLIENT_SECRET` only on the server — never in frontend
- [ ] Rotate secrets if exposed

## Troubleshooting

| Issue | Fix |
|-------|-----|
| `redirect_uri_mismatch` | In Google Console → Credentials → your OAuth client → **Authorized redirect URIs**, add the exact URI from `backend/.env` (`GOOGLE_AUTH_REDIRECT_URI`). Sign-in uses `/auth/google/callback` — not the frontend URL and not only the integrations callback. Add both `localhost` and `127.0.0.1` variants (see step 5 above). |
| `access_denied` / "has not completed the Google verification process" | OAuth app is in **Testing** mode. In Google Cloud → **OAuth consent screen** → **Test users**, add every Gmail that should connect (e.g. `you@gmail.com`). Or publish the app after verification. |
| `Google OAuth not configured` | Add all three env vars and restart backend |
| Token expired | FoundrOS auto-refreshes using refresh token |

## API endpoints (for developers)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/v1/auth/google/authorize` | Sign-in URL `{ authUrl }` |
| GET | `/api/v1/auth/google/callback` | Auth OAuth callback (Google redirects here) |
| GET | `/api/v1/workspace/integrations/google/authorize` | Workspace connect URL `{ authUrl }` |
| GET | `/api/v1/integrations/google/callback` | OAuth callback (Google redirects here) |
| POST | `/api/v1/workspace/integrations/google/disconnect` | Revoke & disconnect |
| GET | `/api/v1/workspace/integrations/google/status` | Connection test + recent Drive files |
