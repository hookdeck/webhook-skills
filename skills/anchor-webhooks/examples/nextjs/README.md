# Anchor Webhooks - Next.js Example

Minimal example of receiving Anchor (getanchor.co) webhooks with `x-anchor-signature` verification, using the App Router.

## Prerequisites

- Node.js 18+
- An Anchor webhook and the token you set when creating it

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Add the webhook's token to `.env.local` as `ANCHOR_WEBHOOK_SECRET`

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000, with the webhook endpoint at `POST /webhooks/anchor`.

## Test

```bash
npm test
```

The tests include the known answer from Anchor's docs (token `1234`, body `{"hello": "world"}`) and cover wrong tokens, tampered bodies, and missing or malformed signatures (including base64 of the raw digest instead of the hex text).

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 3000 anchor --path /webhooks/anchor
```

Then create an Anchor webhook pointing at the tunnel URL (Dashboard → Settings → Developers → Webhooks, or `POST /api/v1/webhooks`; see `references/setup.md`).

## How it works

- `await request.arrayBuffer()` gives the exact request bytes for any content type
- The signature is checked first (401 on failure), then the body is parsed (400 if it isn't a JSON object)
- Events are dispatched on `data.type` (JSON:API); dedupe retries on `data.id`
- Success is answered with exactly 200, which is what Anchor treats as delivered
- Verification helpers live in `lib/anchor.ts`
