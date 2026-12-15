# Finch Webhooks - Express Example

Minimal example of receiving Finch webhooks with `Finch-Signature` verification.

## Prerequisites

- Node.js 18+
- A Finch application on a plan with webhooks, and a webhook registered in the [Finch Developer Dashboard](https://dashboard.tryfinch.com/)

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Add the webhook secret the Finch Developer Dashboard showed when you registered the webhook to `.env` as `FINCH_WEBHOOK_SECRET`. It is shown only once.

## Run

```bash
npm start
```

Server runs on http://localhost:3000 and receives `POST /webhooks/finch`.

## Test

```bash
npm test
```

The tests generate real signatures (`base64(HMAC-SHA256(base64decode(secret), "eventId.timestamp.body"))`), check Finch's published SDK test vector, and cross-check the handler against the official `@tryfinch/finch-api` SDK (a dev dependency only).

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 finch --path /webhooks/finch
```

Register the printed Hookdeck URL as a webhook endpoint in the Finch Developer Dashboard, then use the dashboard's test button (it sends `event_type: "test"`).

## Notes

- The handler reads the body with `express.raw({ type: '*/*' })` so the exact bytes are verified, then parses JSON.
- Verification is manual because the SDK's `finch.webhooks.unwrap()` always enforces a 5-minute timestamp window, which rejects Hookdeck retries and replays.
- Old timestamps are accepted by default. Set `FINCH_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (the timestamp is Unix seconds).
