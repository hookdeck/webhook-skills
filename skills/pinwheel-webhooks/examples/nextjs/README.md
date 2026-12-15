# Pinwheel Webhooks - Next.js Example

Minimal example of receiving Pinwheel webhooks with `x-pinwheel-signature` verification, using the App Router.

## Prerequisites

- Node.js 18+
- A Pinwheel API key and secret (sandbox is fine)

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Add your Pinwheel API secret to `.env.local` as `PINWHEEL_WEBHOOK_SECRET`. Pinwheel signs webhooks with it; there is no separate webhook secret.

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000 and receives `POST /webhooks/pinwheel`.

## Test

```bash
npm test
```

The tests generate real signatures (`"v2=" + hex(HMAC-SHA256(apiSecret, "v2:" + timestamp + ":" + rawBody))`).

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 pinwheel --path /webhooks/pinwheel
```

Register the printed Hookdeck URL as the webhook `url` with `POST /v1/webhooks` (see the skill's `references/setup.md`).

## Notes

- The route reads the exact bytes with `await request.arrayBuffer()`, verifies, then parses JSON.
- Old timestamps are accepted by default. Set `PINWHEEL_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (`x-timestamp` is Unix seconds).
- Deduplicate on `event_id`: Pinwheel delivers at least once.
