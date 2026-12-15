# Scalr Webhooks - Express Example

Minimal example of receiving Scalr webhooks with `X-Signature` verification.

## Prerequisites

- Node.js 18+
- A Scalr account with permission to manage webhooks at the account scope

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Add the secret key you set on the webhook in Scalr to `.env` as `SCALR_WEBHOOK_SECRET`.

## Run

```bash
npm start
```

Server runs on http://localhost:3000 and receives `POST /webhooks/scalr`.

## Test

```bash
npm test
```

The tests generate real signatures (`hex(HMAC-SHA256(secret, rawBody + Date))`).

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 scalr --path /webhooks/scalr
```

Set the printed Hookdeck URL as the webhook URL in Scalr, then trigger a run in a workspace of an environment the webhook is assigned to.

## Notes

- The handler reads the body with `express.raw({ type: '*/*' })` so the exact bytes are verified, then parses JSON.
- The signed message is the raw body **followed by** the `Date` header value, with no separator.
- Old `Date` headers are accepted by default. Set `SCALR_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window.
