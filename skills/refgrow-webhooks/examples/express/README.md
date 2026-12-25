# Refgrow Webhooks - Express Example

Minimal example of receiving Refgrow webhooks with signature verification.

## Prerequisites

- Node.js 18+
- A Refgrow account with a webhook and its signing secret

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Add your signing secret to `.env` (`REFGROW_WEBHOOK_SECRET`). Refgrow shows it in full once, when you create the webhook.

## Run

```bash
npm start
```

Server runs on http://localhost:3000

The handler reads the raw body with `express.raw({ type: '*/*' })` and verifies `X-Refgrow-Signature` (`sha256=` plus the hex HMAC-SHA256 of the raw body). Failures return 401.

## Test

```bash
npm test
```

To receive real webhooks locally:

```bash
npx hookdeck-cli listen 3000 refgrow --path /webhooks/refgrow
```

Use the Hookdeck URL as the endpoint URL in Refgrow, then send a test event from the webhooks page.
