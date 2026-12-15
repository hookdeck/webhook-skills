# Finch Webhooks - Next.js Example

Minimal example of receiving Finch webhooks with `Finch-Signature` verification, using the App Router.

## Prerequisites

- Node.js 20+
- A Finch application on a plan with webhooks, and a webhook registered in the [Finch Developer Dashboard](https://dashboard.tryfinch.com/)

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Add the webhook secret the Finch Developer Dashboard showed when you registered the webhook to `.env.local` as `FINCH_WEBHOOK_SECRET`. It is shown only once.

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000 and receives `POST /webhooks/finch` (see `app/webhooks/finch/route.ts`).

## Test

```bash
npm test
```

The tests generate real signatures (`base64(HMAC-SHA256(base64decode(secret), "eventId.timestamp.body"))`) and check Finch's published SDK test vector.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 finch --path /webhooks/finch
```

Register the printed Hookdeck URL as a webhook endpoint in the Finch Developer Dashboard, then use the dashboard's test button (it sends `event_type: "test"`).

## Notes

- The route reads `await request.arrayBuffer()` so the exact bytes are verified, then parses JSON.
- Old timestamps are accepted by default. Set `FINCH_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (the timestamp is Unix seconds).
