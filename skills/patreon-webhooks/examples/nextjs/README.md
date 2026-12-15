# Patreon Webhooks - Next.js Example

Minimal example of receiving Patreon webhooks with `X-Patreon-Signature` (HMAC-MD5) verification, using the App Router.

## Prerequisites

- Node.js 18+
- A Patreon creator account and a webhook created in the [Patreon Platform Portal](https://www.patreon.com/portal/registration/register-webhooks)

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Paste the webhook's secret from the Patreon developer portal into `.env.local` as `PATREON_WEBHOOK_SECRET`.

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000 and receives `POST /webhooks/patreon`.

## Test

```bash
npm test
```

The tests generate real signatures (`hex(HMAC-MD5(secret, rawBody))`) and include a fixed known-answer vector.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 patreon --path /webhooks/patreon
```

Set the printed Hookdeck URL as the webhook URI in the Patreon Platform Portal, then send a test payload from the portal.

## Files

- `app/webhooks/patreon/route.ts` - the route handler (verify, parse, dispatch on `X-Patreon-Event`)
- `lib/verify-patreon-signature.ts` - HMAC-MD5 verification with a constant-time compare

## Notes

- The route reads the exact bytes with `await request.arrayBuffer()`, verifies, then parses JSON.
- The event name comes from the `X-Patreon-Event` header; the body is a JSON:API document (`data`, `included`).
- No timestamp is signed, so there's no replay window. Make your processing idempotent.
