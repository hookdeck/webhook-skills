# Dojo Webhooks - Express Example

Minimal example of receiving Dojo webhooks with `dojo-signature` verification.

## Prerequisites

- Node.js 18+
- A Dojo account with a webhook subscription and its secret value

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Add the webhook secret's value to `.env` as `DOJO_WEBHOOK_SECRET`

## Run

```bash
npm start
```

Server runs on http://localhost:3000, with the webhook endpoint at `POST /webhooks/dojo`.

## Test

```bash
npm test
```

The tests include Dojo's published worked example (secret, body and `sha256=4B-49-...` signature) and cover wrong secrets, tampered bodies, and missing or malformed signatures.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 3000 dojo --path /webhooks/dojo
```

Then subscribe the tunnel URL to events in the Dojo Developer Portal or with `POST /webhooks` (see `references/setup.md`).

## How it works

- `express.raw({ type: '*/*' })` keeps the exact request bytes for any content type
- The signature is checked first (401 on failure), then the body is parsed (400 if it isn't a JSON object)
- Events are dispatched on the body's `event` field; dedupe retries on `id`
