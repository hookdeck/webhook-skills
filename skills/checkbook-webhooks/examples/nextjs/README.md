# Checkbook Webhooks - Next.js Example

Minimal example of receiving Checkbook webhooks with `signature` header signature verification, using the App Router.

## Prerequisites

- Node.js 18+
- A Checkbook account (sandbox or live) and its webhook key

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Add your Checkbook webhook key (Developer settings page of the dashboard) to `.env.local` as `CHECKBOOK_WEBHOOK_KEY`

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000, with the webhook endpoint at `POST /webhooks/checkbook`.

## Test

```bash
npm test
```

The tests sign each request the way Checkbook does (hex HMAC-SHA256 of the raw body followed by the nonce), check Checkbook's published example, and cover bad, missing and malformed signatures.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 3000 checkbook --path /webhooks/checkbook
```

Then set the tunnel URL as the webhook URL in the Developer settings of your Checkbook dashboard (see `references/setup.md`).

## How it works

- `await request.arrayBuffer()` gives the exact request bytes for any content type
- The `signature` header is parsed as `nonce=<nonce>,signature=<hex>` (optional whitespace after the comma) and checked first (401 on failure)
- The body is parsed only after the check; Checkbook names the object in `type` (`CHECK`, `INVOICE`, `ACCOUNT`, `PREFUND_ACCOUNT`, `CHECKBOOK`, `USER`)
- Verification helpers live in `lib/checkbook.ts`
