# Infisical Webhooks - Next.js Example

Minimal example of receiving Infisical webhooks with `x-infisical-signature` verification, using the App Router.

## Prerequisites

- Node.js 18+
- An Infisical project and permission to manage its webhooks

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Set `INFISICAL_WEBHOOK_SECRET` in `.env.local` to the **secret key** you enter on the webhook in Infisical (Project Settings > Webhooks). Infisical only signs requests when the webhook has a secret key.

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000, with the webhook endpoint at `POST /webhooks/infisical`.

## Test

```bash
npm test
```

The tests sign each request the way Infisical does (`t=<ms>;` plus the hex HMAC-SHA256 of the raw body) and cover wrong secrets, tampered bodies, and missing or malformed headers.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 3000 infisical --path /webhooks/infisical
```

Create a webhook in Infisical with the tunnel URL and your secret key, then click **Test** on it to send a `test` event.

## How it works

- `await request.arrayBuffer()` gives the exact request bytes for any content type
- The signature is checked first (401 on failure), then the body is parsed
- The event name is in the body's `event` field (`secrets.modified`, `test`, ...)
- Verification helpers live in `lib/infisical.ts`
