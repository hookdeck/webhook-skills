# Juro Webhooks - Next.js Example

Minimal example of receiving Juro webhooks with `signature` header verification, using the App Router.

## Prerequisites

- Node.js 18+
- A Juro account with access to [Settings → Integrations → Webhooks](https://app.juro.com/settings/integrations/webhooks)

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Set `JURO_WEBHOOK_SECRET` in `.env.local` to the secret key set on the webhook in Juro (Security → Secret key).

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000 and receives `POST /webhooks/juro`.

## Test

```bash
npm test
```

The tests generate real signatures (`"sha256 " + hex(HMAC-SHA256(secret, rawBody))`).

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 juro --path /webhooks/juro
```

Set the printed Hookdeck URL as the webhook URL in Juro, then create or sign a test contract.

## Notes

- The route reads the exact bytes with `await request.arrayBuffer()`, verifies, then parses JSON.
- Missing, malformed or mismatched signatures get `401`. Juro signs no timestamp, so there is no replay window; keep handlers idempotent.
- Dispatch is on `payload.event.type`; `payload.contract` holds the contract.
