# Rootly Webhooks - Next.js Example

Minimal example of receiving Rootly outgoing webhooks with `X-Rootly-Signature` verification, using the App Router.

## Prerequisites

- Node.js 18+
- A Rootly webhook endpoint (**Settings → Webhooks**) and its signing secret

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Add the endpoint's signing secret to `.env.local` as `ROOTLY_WEBHOOK_SECRET`. Rootly shows it once, when you save the endpoint.

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000 and receives `POST /webhooks/rootly`.

## Test

```bash
npm test
```

The tests generate real signatures (`hex(HMAC-SHA256(secret, t + rawBody))`, no separator) and include a fixed vector computed with `openssl`.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 rootly --path /webhooks/rootly
```

Use the printed Hookdeck URL as the endpoint URL in Rootly, then create or update an incident to trigger a delivery.

## Notes

- The route reads the exact bytes with `await request.arrayBuffer()`, verifies, then parses JSON. Verification helpers live in `lib/rootly.ts`.
- Missing, malformed or mismatched signatures get `401`.
- Old timestamps are accepted by default. Set `ROOTLY_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (the timestamp is Unix seconds).
- Deduplicate on `event.id`: Rootly retries failed deliveries with the same payload.
