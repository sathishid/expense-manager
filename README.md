# Tamil Expense Manager

A multi-user expense manager for Tamil and Tamil-English voice entries, with Google identity sign-in, per-account expense history and reports, manual entry, and a chat-style expense bot.

The dashboard keeps the existing review-and-save form. The **Expense bot** page accepts text or voice and can save parsed expenses directly. In **Settings**, each account can choose to auto-save only clear entries (asking follow-up questions when details are missing), use best-effort defaults, or review and confirm every entry. Bot preferences and expenses are scoped to the signed-in account. Bot entries use today’s date.

## Requirements

- Node.js 20+
- A Gemini API key in `GEMINI_API_KEY` for voice transcription

## Run locally

1. Make sure `GEMINI_API_KEY` is exported in the same terminal session that will run the backend. For example:

   ```sh
   export GEMINI_API_KEY="<your-key>"
   ```

   If you already exported it in your shell, no additional setup is needed. The key is read from the backend process environment and is never placed in a project file or frontend code.

2. In one terminal:

   ```sh
   cd backend
   npm install
   npm start
   ```

3. In another terminal:

   ```sh
   cd frontend
   npm install
   npm run dev
   ```

Open the local URL printed by Vite. Manual expense entry and reports work without a Gemini key; bot text parsing and voice transcription require one. Audio is not stored by default. See [backend/README.md](./backend/README.md#optional-voice-debugging) to opt in to local voice debug logs.

## Install on iPhone

Selavu is installable as a Progressive Web App (PWA). On your iPhone, open the deployed HTTPS address in **Safari**, tap **Share**, choose **Add to Home Screen**, then launch Selavu from its Home Screen icon. Sign in as usual.

Voice recording can work in the installed app on current iOS versions because the site is served over HTTPS. Tap the microphone and allow Safari to access it when prompted. If recording is unavailable, check iPhone **Settings → Apps → Safari → Microphone** and the website's permissions, then close and reopen Selavu. Keep iOS and Safari up to date; microphone behavior can vary between iOS releases.

The PWA caches the app shell for faster startup, but expense data, Google sign-in, voice transcription, and saving still need the API and an internet connection. Audio recording is initiated by tapping the microphone; it does not run in the background.

## Test from a phone on the same Wi-Fi

Mobile browsers require HTTPS before they allow microphone access. Use a local development certificate trusted by both your Mac and phone:

```sh
brew install mkcert
mkcert -install
```

Create a certificate for your Mac's current local IP:

```sh
cd frontend
mkdir -p .certs
MAC_IP=$(ipconfig getifaddr en0)
mkcert -cert-file .certs/local-cert.pem -key-file .certs/local-key.pem "$MAC_IP" localhost 127.0.0.1 ::1
```

Trust mkcert's local root certificate on the phone too. Find it with `mkcert -CAROOT`; install `rootCA.pem` on the phone and enable full trust if prompted (on iPhone: **Settings → General → About → Certificate Trust Settings**).

Start the backend normally in one terminal:

```sh
cd backend
npm start
```

Start Vite with the certificate in another terminal:

```sh
cd frontend
HTTPS_CERT_FILE="$PWD/.certs/local-cert.pem" HTTPS_KEY_FILE="$PWD/.certs/local-key.pem" npm run dev -- --host 0.0.0.0
```

Open `https://<MAC-IP>:5173` on the phone, replacing `<MAC-IP>` with the address returned by `ipconfig getifaddr en0`. Keep both devices on the same trusted Wi-Fi and allow local network connections if macOS asks. Vite proxies `/api` to the backend, which stays bound to your Mac only. The `.certs` directory is Git-ignored.

## Host on Railway Free with Google sign-in

Each hosted user signs in with Google and sees only their own expenses and reports. Sign-in requests only the `openid`, `email`, and `profile` identity scopes; it does not request Gmail or mailbox access. Only email addresses in `GOOGLE_ALLOWED_EMAILS` can sign in.

The first authorized account to sign in claims existing unowned expenses. To ensure the right person claims them, initially configure only that person's email in `GOOGLE_ALLOWED_EMAILS`, sign in once, and then add the other users' emails. A newly created Railway volume starts empty; the local database file is not copied to the host automatically.

1. Push this repository to a private GitHub repository and create a Railway project from it.
2. Set the Railway service root directory to the repository root. Configure:

   - Build command: `npm run build` (or leave Railpack's detected build command).
   - Start command: `npm start`.
   - Public networking: generate a Railway domain.
   - Volume: mount a persistent volume at `/data` (Railway Free currently allows a small volume; see [Railway volume limits](https://docs.railway.com/volumes/reference)).

3. In Google Cloud Console, configure the OAuth consent screen as **External**, add each permitted Google account as a test user, and create an OAuth client ID of type **Web application**. Add this exact authorized redirect URI after Railway gives you a domain:

   ```text
   https://em.kamazhi.co.in/api/auth/google/callback
   ```

4. Add these variables in the Railway service's **Variables** page. Do not put secret values in project files:

   ```text
   NODE_ENV=production
   HOST=0.0.0.0
   AUTH_ENABLED=true
   GOOGLE_CLIENT_ID=<OAuth client ID>
   GOOGLE_CLIENT_SECRET=<OAuth client secret>
   GOOGLE_ALLOWED_EMAILS=owner@gmail.com,another-user@gmail.com
   GOOGLE_REDIRECT_URI=https://em.kamazhi.co.in/api/auth/google/callback
   DATABASE_PATH=/data/expenses.sqlite
   GEMINI_API_KEY=<your Gemini key>
   ```

Replace the example list with comma-separated emails, with no angle brackets. Railway's Free plan includes monthly usage credit and sleeps after inactivity; the first request after sleep can take longer. Monitor usage in Railway because usage above the included credit may be billed. The SQLite database must stay on the mounted volume, not the service's temporary filesystem. See [Railway pricing](https://railway.com/pricing).

## Validation

Run `npm test` and `npm run build` in both `backend/` and `frontend/`.


