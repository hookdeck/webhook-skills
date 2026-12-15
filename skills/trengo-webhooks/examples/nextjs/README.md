# Trengo Webhooks - Next.js Example

Minimal example of receiving Trengo webhooks with `Trengo-Signature` signature verification, using the App Router.

## Prerequisites

- Node.js 18+
- A Trengo account with access to Settings > Apps & Integrations > Webhooks

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Add the signing secret of your Trengo webhook to `.env.local` as `TRENGO_SIGNING_SECRET`

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000, with the webhook endpoint at `POST /webhooks/trengo`.

## Test

```bash
npm test
```

The tests sign each request the way Trengo does (hex HMAC-SHA256 of `<timestamp>.<raw body>`), send form-encoded and JSON bodies, and cover bad, missing and malformed signatures.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 3000 trengo --path /webhooks/trengo
```

Then create a webhook in Trengo (Settings > Apps & Integrations > Webhooks) for each type you need, with the tunnel URL plus `?type=<TYPE>`, e.g. `.../webhooks/trengo?type=INBOUND` (see `references/setup.md`).

## How it works

- `await request.arrayBuffer()` gives the exact request bytes for any content type
- `Trengo-Signature` is parsed as `<timestamp>;<hex>` and checked first (401 on failure)
- Only then is the body parsed by content type: `application/x-www-form-urlencoded` (what Trengo sends) or JSON
- Trengo doesn't put the webhook type in most bodies, so the handler reads the body's `type` (WHATSAPP_* webhooks) or the `?type=` label you add to each webhook URL
- Verification helpers live in `lib/trengo.ts`
