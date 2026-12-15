# Appwrite Webhooks - Next.js Example

Minimal example of receiving Appwrite webhooks with `X-Appwrite-Webhook-Signature-256` verification, using the App Router.

## Prerequisites

- Node.js 18+
- An Appwrite project (Appwrite Cloud or self-hosted 2.8+) with a webhook and its signature key

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Set `APPWRITE_WEBHOOK_SECRET` in `.env.local` to the webhook's signature key (Console > your project > Settings > Webhooks > the webhook). Optionally set `APPWRITE_WEBHOOK_TOLERANCE_SECONDS` (default 300, `0` disables the timestamp check)

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000, with the webhook endpoint at `POST /webhooks/appwrite`.

## Test

```bash
npm test
```

The tests sign each request the way Appwrite does and cover wrong keys, tampered bodies, missing and malformed headers, stale timestamps, invalid JSON and an unconfigured secret.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 3000 appwrite --path /webhooks/appwrite
```

Then set the tunnel URL as the webhook's POST URL in the Appwrite Console and trigger an event (for example create a user for `users.*.create`).

## How it works

- `await request.arrayBuffer()` keeps the exact request bytes for any content type
- The handler checks `X-Appwrite-Webhook-Signature-256` (`sha256=` + hex HMAC-SHA256 of `<delivery id>.<timestamp>.<raw body>`), the header formats and a 5 minute timestamp window, and returns 401 on any failure
- The body is parsed only after verification; events are routed on the comma-separated `X-Appwrite-Webhook-Events` header (unsigned, so routing only)
- `X-Appwrite-Webhook-Delivery-Id` is signed and stable across retries: use it as the idempotency key
- Verification helpers live in `lib/appwrite.ts`
