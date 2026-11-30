# Retell AI Webhooks - Next.js Example

Next.js App Router example for receiving Retell AI webhooks with signature
verification.

Current versions of Retell's Node SDK (`retell-sdk` 6.x) export an async
`Retell.verify(body, apiKey, signature)`. This example verifies the
`X-Retell-Signature` header with Node's built-in `crypto` module instead, using
the same algorithm, so it has no SDK dependency. App
Router route handlers don't pre-parse the body, so `await request.text()` gives
you the raw body needed for verification.

## Prerequisites

- Node.js 18+
- A Retell API key with the webhook badge (used as the signing secret)

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Add your Retell API key to `.env.local` as `RETELL_API_KEY`

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000

## Build

```bash
npm run build
npm start
```

## Test

```bash
npm test
```

## Endpoints

- `POST /webhooks/retell` - Receives and verifies Retell webhooks
- `GET /api/health` - Health check endpoint

## Local Testing with Hookdeck

Use Hookdeck CLI to receive webhooks locally:

```bash
npx hookdeck-cli listen 3000 retell --path /webhooks/retell
```

This creates a public URL that forwards to your local server. Paste it into your
Retell dashboard (Webhooks tab) or an agent's `webhook_url`, then place a test
call.
