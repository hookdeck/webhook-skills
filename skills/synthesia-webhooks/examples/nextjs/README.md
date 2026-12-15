# Synthesia Webhooks - Next.js Example

Minimal example of receiving Synthesia webhooks with `Synthesia-Signature` verification, using the App Router.

## Prerequisites

- Node.js 20+
- A Synthesia API key, and a webhook created with `POST /v2/webhooks` (its `secret` is returned only at creation)

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Paste the secret Synthesia returned when you created the webhook into `.env.local` as `SYNTHESIA_WEBHOOK_SECRET`.

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000 and receives `POST /webhooks/synthesia`.

## Test

```bash
npm test
```

The tests generate real signatures (`hex(HMAC-SHA256(secret, timestamp + "." + rawBody))`) and cover valid, tampered-body, wrong-secret, missing-header and tolerance cases.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 synthesia --path /webhooks/synthesia
```

Create the Synthesia webhook with the printed Hookdeck URL as its `url` and `events: ["video.completed", "video.failed"]`, then create a video through the API.

## Notes

- The route (`app/webhooks/synthesia/route.ts`) reads the exact bytes with `await request.arrayBuffer()`, verifies with the helpers in `lib/synthesia.ts`, then parses JSON.
- Synthesia expects a response within six seconds and retries twice over ten minutes. Keep the handler fast and idempotent.
- Old timestamps are accepted by default. Set `SYNTHESIA_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (the timestamp is Unix seconds).
