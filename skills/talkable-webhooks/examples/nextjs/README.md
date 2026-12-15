# Talkable Webhooks - Next.js Example

Minimal example of receiving Talkable Custom App webhooks with `X-Talkable-Signature` verification, including the optional "Add timestamp to signature" mode, using the App Router.

## Prerequisites

- Node.js 18+
- A Talkable site with Custom App installed and its webhook key

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Add the webhook key to `.env.local` as `TALKABLE_WEBHOOK_KEY`. Set `TALKABLE_REQUIRE_TIMESTAMP=true` once "Add timestamp to signature" is on. Optionally set `TALKABLE_WEBHOOK_TOLERANCE_SECONDS` to enable a timestamp window (unset or `0` = off, the default; Talkable recommends 300). Leave it off behind Hookdeck, whose retries and replays resend the original timestamp

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000, with the webhook endpoint at `POST /webhooks/talkable`.

## Test

```bash
npm test
```

The tests sign requests the way Talkable does (base64 of the hex HMAC-SHA256, over the body or `<timestamp>.<body>`), check known answers for both modes, and cover wrong keys, tampered bodies, malformed timestamps, the optional timestamp window (off by default), and missing or malformed signatures.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 3000 talkable --path /webhooks/talkable
```

Then set the tunnel URL as the Custom App's Endpoint URL and click **Send sample payload** on an action (see `references/setup.md`).

## How it works

- `await request.arrayBuffer()` gives the exact request bytes for any content type
- The signature (and `x-talkable-timestamp`, when present) is checked first (401 on failure), then the body is parsed (400 if it isn't a JSON object)
- Custom App bodies have no event name by default: add a fixed-text `action` payload attribute to each action, or let `detectAction` recognise the action from its default fields
- Verification helpers live in `lib/talkable.ts`
