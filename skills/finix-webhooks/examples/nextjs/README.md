# Finix Webhooks - Next.js Example

Minimal example of receiving Finix webhooks with `Finix-Signature` signature verification, using the App Router.

## Prerequisites

- Node.js 18+
- A Finix account (sandbox or live) and the `secret_signing_key` of your webhook

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Add your webhook's signing key (`secret_signing_key`, returned when the webhook was created) to `.env.local` as `FINIX_WEBHOOK_SECRET`

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000, with the webhook endpoint at `POST /webhooks/finix`.

## Test

```bash
npm test
```

The tests sign each request the way Finix documents (hex HMAC-SHA256 of `<timestamp>:<raw body>`) and cover bad, missing and malformed signatures, several `sig=` values, the empty validation request, and the optional timestamp window (off by default, enforced when `FINIX_WEBHOOK_TOLERANCE_SECONDS` is set).

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 3000 finix --path /webhooks/finix
```

Then create a webhook whose `url` is the tunnel URL (Finix Dashboard > Developer > Webhooks, or `POST /webhooks`), and copy the `secret_signing_key` from the response (see `references/setup.md`).

## How it works

- `await request.arrayBuffer()` gives the exact request bytes for any content type
- `Finix-Signature` is parsed as `timestamp=<seconds>, sig=<hex>` (digits-only timestamp) and checked first; a mismatch is rejected with 401. A timestamp window is opt-in: set `FINIX_WEBHOOK_TOLERANCE_SECONDS` (Finix recommends 300) to reject older or future timestamps too. Leave it unset behind Hookdeck, whose retries and replays resend the original timestamp
- An empty, unsigned request (the test event Finix sends when a webhook is created) gets a 2xx without processing
- The body is parsed only after the check and dispatched on `entity` + `type` (e.g. `transfer` + `created`); the resource is in `_embedded`
- Verification helpers live in `lib/finix.ts`
