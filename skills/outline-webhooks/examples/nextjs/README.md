# Outline Webhooks - Next.js Example

Minimal example of receiving Outline webhooks with `Outline-Signature` verification.

## Prerequisites

- Node.js 20+
- An Outline workspace (getoutline.com or self-hosted) where you are an admin

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Paste the signing secret from the webhook's settings in Outline (**Settings → Webhooks**, the `ol_whs_…` value) into `.env.local` as `OUTLINE_WEBHOOK_SECRET`. Use the whole value, prefix included.

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000 and receives `POST /webhooks/outline`.

## Test

```bash
npm test
```

The tests sign payloads the way Outline does (`t=<ms>,s=hex(HMAC-SHA256(secret, "<t>." + rawBody))`) and cover valid, tampered, wrong-secret, malformed and missing signatures, plus the optional timestamp tolerance.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 outline --path /webhooks/outline
```

Set the printed Hookdeck URL as the webhook URL in Outline, subscribe to events such as `documents.publish` and `documents.update`, then publish or edit a document in a shared collection.

## Notes

- The route (`app/webhooks/outline/route.ts`) reads the exact bytes with `await request.arrayBuffer()`, verifies, then parses JSON.
- Old timestamps are accepted by default, so Hookdeck retries and replays still verify. Set `OUTLINE_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (`t` is Unix milliseconds).
- A webhook saved in Outline without a signing secret sends no `Outline-Signature` header; this handler rejects such requests with `401`.
