# Printful Webhooks - Next.js Example

Minimal example of receiving Printful API v2 webhooks with `x-pf-webhook-signature` verification.

## Prerequisites

- Node.js 18+
- A Printful store with a webhook v2 configuration (see [setup](../../references/setup.md)) and its `secret_key`

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Set `PRINTFUL_WEBHOOK_SECRET` in `.env.local` to the `secret_key` from your webhook configuration, exactly as returned (a hex string). The handler hex-decodes it to get the HMAC key.

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000 and receives `POST /webhooks/printful`.

## Test

```bash
npm test
```

The tests sign payloads with Printful's algorithm (`hex(HMAC-SHA256(hex-decoded secret_key, rawBody))`) and include a fixed known-answer vector.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 printful --path /webhooks/printful
```

Use the printed Hookdeck URL as `default_url` when you create the configuration with `POST https://api.printful.com/v2/webhooks`.

## Notes

- The route (`app/webhooks/printful/route.ts`) reads the exact bytes with `await request.arrayBuffer()`, verifies with the helper in `lib/printful.ts`, then parses JSON.
- Missing, malformed or mismatched signature: `401`. A missing or non-hex `PRINTFUL_WEBHOOK_SECRET`: `500`.
- No timestamp is signed, so there is no replay window. Make processing idempotent; Printful retries non-2xx deliveries.
- Only API v2 webhooks are signed. v1 webhooks have no signature and will be rejected.
