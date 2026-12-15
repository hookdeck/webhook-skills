# PandaDoc Webhooks - Express Example

Minimal example of receiving PandaDoc webhooks with signature verification (the `?signature=` query parameter).

## Prerequisites

- Node.js 18+
- A PandaDoc webhook subscription and its shared key

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Add the subscription's shared key to `.env` as `PANDADOC_WEBHOOK_KEY`

## Run

```bash
npm start
```

Server runs on http://localhost:3000, with the webhook endpoint at `POST /webhooks/pandadoc`.

## Test

```bash
npm test
```

The tests sign each body the way PandaDoc does (hex HMAC-SHA256 in `?signature=`), check a known answer, and cover wrong keys, tampered bodies, and missing, empty, repeated or malformed signature parameters.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 3000 pandadoc --path /webhooks/pandadoc
```

Then create a webhook subscription for the tunnel URL in the PandaDoc Developer Dashboard (see `references/setup.md`). PandaDoc appends `?signature=...` itself.

## How it works

- `express.raw({ type: '*/*' })` keeps the exact request bytes for any content type
- The `signature` query parameter (exactly one) is checked first (401 on failure), then the body is parsed (400 if it isn't a JSON array)
- Each `{ event, data }` item in the array is dispatched on `event`; dedupe on the `X-PandaDoc-Webhook-Event-Id` header
