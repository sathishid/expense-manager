# Expense Manager Backend

Local Express API with SQLite storage. Expenses are stored in `data/expenses.sqlite` by default. Audio uploads are held in memory only unless local debug logging is explicitly enabled.

## Requirements

- Node.js 20 or newer
- npm

## Run locally

```sh
cd backend
npm install
npm start
```

The API listens on `http://localhost:3001`. Set `PORT` to change the port, `HOST` to choose the bind address (defaults to `127.0.0.1`), and `DATABASE_PATH` to choose another SQLite file. The Vite dev origins `http://localhost:<port>` and `http://127.0.0.1:<port>` are allowed by CORS. Set `FRONTEND_ORIGIN` to allow another single origin.

### Google sign-in for hosting

Set `AUTH_ENABLED=true` to require Google sign-in before accessing expense, category, or transcription APIs. Configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, a comma-separated `GOOGLE_ALLOWED_EMAILS` allowlist, and the exact callback URL in `GOOGLE_REDIRECT_URI`. Each authorized account has a separate expense list and report. The first authorized account to sign in claims any existing unowned expenses. The OAuth request uses only `openid`, `email`, and `profile`; Google access tokens are not stored, and no Gmail/mail scopes are requested. Login sessions are stored as hashed random tokens in SQLite and expire after 30 days.

The local development server keeps authentication disabled unless `AUTH_ENABLED=true`. Production startup fails if authentication is not enabled. The root README has the [Railway deployment steps](../README.md#host-on-railway-free-with-google-sign-in).

To make the API reachable from devices on your trusted local network, set `HOST=0.0.0.0` and `FRONTEND_ORIGIN` to the frontend's exact origin. This exposes the API to the LAN; do not use this on an untrusted network.

Transcription is optional. Export `GEMINI_API_KEY` in the same terminal session used to start the backend to enable it; the server reads it directly from the process environment. No key file is required. Never place the key in project files or frontend code. Without it, `POST /api/transcribe` returns HTTP 503; expense CRUD remains available.

### Optional voice debugging

By default, uploaded audio and Gemini responses are not saved. To capture them for local development, enable logging in the backend shell before starting the server:

```sh
export DEBUG_AUDIO_LOGGING=true
npm start
```

Each transcription writes the exact uploaded audio to `debug-logs/<request-id>/input.<format>` before it is sent to Gemini. The same directory gets a `request.json` with the audio MIME type and size, plus `gemini-response.json` with Gemini's raw response and the parsed result (or error). The Gemini API key is never written to these files. The directory is Git-ignored and files are created with owner-only permissions. Audio can contain sensitive information; keep this option off except while debugging and remove `debug-logs/` when finished.

## API

- `GET /api/auth/session` → sign-in requirement and current identity
- `GET /api/auth/google` → starts Google identity sign-in
- `GET /api/auth/google/callback` → OAuth callback
- `POST /api/auth/logout` → clears the current session
- `GET /api/health` → `{ "status": "ok" }`
- `GET /api/categories` → `{ "categories": [...] }` (requires sign-in when enabled)
- `GET /api/expenses?from=YYYY-MM-DD&to=YYYY-MM-DD` → `{ "expenses": [...] }`; either date bound may be omitted and bounds are inclusive.
- `POST /api/expenses` → `{ "expense": ... }` (HTTP 201)
- `PUT /api/expenses/:id` → `{ "expense": ... }`
- `DELETE /api/expenses/:id` → HTTP 204
- `POST /api/transcribe` → multipart field `audio`, returning `{ "transcript": "...", "expense": { "amount": number|null, "category": string|null, "description": "..." } }`

Expense amounts must be positive numbers, categories must match the categories endpoint, descriptions are limited to 500 characters, and `occurredAt` must be an ISO 8601 datetime with a timezone. Audio uploads are limited to 15 MB.

## Build and tests

```sh
npm run build
npm test
```
