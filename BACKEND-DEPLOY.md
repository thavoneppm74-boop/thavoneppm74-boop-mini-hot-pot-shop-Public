# Mini Hot Pot Shop — Central Backend Deployment Guide

This guide describes how to deploy the **secure central HTTPS/WSS backend** so the installed Windows Electron desktop app can use real-time **Gemini Live API (`gemini-4-live`)** without ever embedding `GEMINI_API_KEY` inside the Windows installer or renderer code.

## Architecture

```text
Windows Microphone
  → Electron Renderer (strict origin-scoped audio permission)
  → WSS /api/live-voice?tableId=...&token=<Firebase ID Token>
  → Central HTTPS Backend (verifies Firebase ID Token + Origin)
  → Gemini Live API (gemini-4-live, v1beta, GEMINI_API_KEY from Secret Manager)
  → Backend WebSocket (24kHz PCM audio + POS tool calls)
  → Electron LivePcmPlayer (gapless 24kHz audio playback + barge-in interrupt)
```

## Security Requirements (Before Public Deployment)

1. **Never put `GEMINI_API_KEY` in**:
   - `electron/`
   - `src/`
   - `.exe` or NSIS installer
   - `desktop-config.json`
2. **Store `GEMINI_API_KEY` in Google Secret Manager** (or encrypted host env secrets).
3. **Enable strict Firebase ID Token verification**:
   - `REQUIRE_FIREBASE_AUTH=true`
   - `FIREBASE_PROJECT_ID=mini-hot-pot-shop`
   - Protected HTTP routes (`/api/voice/command`, `/api/voice/tts`, `/api/voice/tts-stream`) require `Authorization: Bearer <Firebase ID Token>`.
   - Protected WebSocket route (`/api/live-voice`) verifies `?token=<Firebase ID Token>` or `Authorization: Bearer` header during HTTP `upgrade` before opening a Gemini Live session.
4. **Restrict trusted origins** using `ALLOWED_ORIGINS` (comma-separated, e.g. `https://pos.yourshop.com`). Do not use wildcard `*` on authenticated routes.
5. **Creator Passcode Separation**:
   - Build-time passcode (`INSTALLER_CREATOR_PASSCODE` / `INSTALLER_CREATOR_PASSCODE_HASH`) is verified by `scripts/verify-build-passcode.mjs` when creating the `.exe`.
   - Install-time passcode is verified by `windows/Setup-Mini-Hot-Pot-Shop.ps1` using a separate domain-hashed SHA-256 value (`mhp-install-v1:`).
   - Neither passcode is a Gemini API key or backend credential.

## Option A: Deploy to Google Cloud Run + Secret Manager

### 1. Create the Gemini API key secret

```bash
printf '%s' "YOUR_REAL_GEMINI_API_KEY" | \
  gcloud secrets create GEMINI_API_KEY --data-file=-
```

(Or add a new version if it already exists: `gcloud secrets versions add GEMINI_API_KEY --data-file=-`.)

### 2. Build & run the production server bundle

```bash
npm install
npm run build
npm run desktop:server-build
```

The standalone production server bundle is `dist-server/server.cjs` and serves both:
- REST + SSE + WebSocket (`/api/live-voice`, `/api/voice/health`, `/api/voice/command`, `/api/voice/tts`, `/api/voice/tts-stream`, `/api/state`, etc.)
- Static React web bundle (`dist/`)

Start command for container/VPS:
```bash
NODE_ENV=production PORT=8080 HOST=0.0.0.0 node dist-server/server.cjs
```

### 3. Deploy with Cloud Run

```bash
gcloud run deploy mini-hot-pot-backend \
  --source . \
  --region asia-northeast1 \
  --platform managed \
  --allow-unauthenticated \
  --timeout 3600 \
  --session-affinity \
  --set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest \
  --set-env-vars "NODE_ENV=production,FIREBASE_PROJECT_ID=mini-hot-pot-shop,REQUIRE_FIREBASE_AUTH=true"
```

*(Note: `--allow-unauthenticated` only allows HTTPS traffic to reach Cloud Run; your Express/WS server enforces Firebase ID token verification on every protected voice route and WebSocket upgrade via `REQUIRE_FIREBASE_AUTH=true`. `--timeout 3600` keeps Gemini Live WebSocket sessions alive cleanly.)*

### 4. Verify backend health

```bash
curl https://<your-cloud-run-url>/api/voice/health
```

Expected JSON:
```json
{
  "ok": true,
  "hasGeminiKey": true,
  "liveModel": "gemini-4-live",
  "ttsModel": "gemini-3.8-flash-lite-tts",
  "textModel": "gemini-3.5-flash-lite",
  "transcribeModel": "gemini-3.5-transcribe",
  "requireFirebaseAuth": true,
  "authMode": "firebase-required",
  "localMode": false
}
```

### 5. Connect the Windows Electron App

Set the HTTPS URL in Windows environment before launching, **or** enter it once inside the app's connection setup screen:

```powershell
setx MINI_HOT_POT_BACKEND_URL "https://<your-cloud-run-url>"
```

Electron automatically upgrades live voice to secure `wss://<your-cloud-run-url>/api/live-voice`.

## Firebase Authorized Domains

In **Firebase Console > Authentication > Settings > Authorized domains**, make sure your deployed Cloud Run / custom HTTPS domain (and `localhost` for local Electron mode) is listed so Google Sign-In works cleanly inside Electron.

## Active Gemini Model IDs

- Live two-way voice: `gemini-4-live` (`apiVersion: "v1beta"`)
- Text-to-speech fallback: `gemini-3.8-flash-lite-tts` (`apiVersion: "v1beta"`)
- Command text/JSON parsing: `gemini-3.5-flash-lite`
- Audio transcription fallback: `gemini-3.5-transcribe`
