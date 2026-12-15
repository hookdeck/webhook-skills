# AhaSend Webhooks - Express Example

Minimal example of receiving AhaSend webhooks with Standard Webhooks signature verification (`webhook-id`, `webhook-timestamp`, `webhook-signature`).

## Prerequisites

- Node.js 18+
- An AhaSend account with a webhook and its `aha-whsec-` secret

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Add your webhook secret to `.env` as `AHASEND_WEBHOOK_SECRET`. Paste it exactly as AhaSend returned it, including the `aha-whsec-` prefix (`aha-rsec-` for an inbound route). Do not strip the prefix or base64-decode it.

## Run

```bash
npm start
```

Server runs on http://localhost:3000 and receives `POST /webhooks/ahasend`.

## Test

```bash
npm test
```

The tests generate real signatures (`base64(HMAC-SHA256(secret, "<id>.<timestamp>.<body>"))`, keyed with the whole secret string) and include a known-answer vector checked against AhaSend's official `@ahasend/sdk` verifier.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 ahasend --path /webhooks/ahasend
```

Set the printed Hookdeck URL as the webhook URL in the AhaSend dashboard, then use **Send Test Event** on the webhook's details page.

## Notes

- The route uses `express.raw({ type: '*/*' })` so the signature is checked against the exact bytes; JSON is parsed only after verification.
- Old timestamps are accepted by default. Set `AHASEND_WEBHOOK_TOLERANCE_SECONDS` to opt in to a replay window.
- Use the `webhook-id` header (not the payload's `webhook_id`) as the idempotency key.
