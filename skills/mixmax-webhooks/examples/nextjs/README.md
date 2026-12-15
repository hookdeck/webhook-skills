# Mixmax Webhooks - Next.js Example

Minimal example of receiving Mixmax webhooks with `X-Mixmax-Signature` verification, using the App Router.

## Prerequisites

- Node.js 18+
- A Mixmax webhook with a signing secret (`whsec_...`): a rule's **Post to webhook** action, or the call recording webhook under **Admin center > API keys**

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Add the signing secret to `.env.local` as `MIXMAX_WEBHOOK_SECRET`. Paste the signing secret (it starts with whsec_) that Mixmax showed when you saved the webhook. Webhook actions saved before Mixmax began signing have no secret until you rotate one; leave verification off for those. This example rejects unsigned deliveries, so rotate the action's secret first (`PATCH /v1/rules/{id}/actions/{actionId}` with `{"rotateSigningSecret": true}`).

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000 and receives `POST /webhooks/mixmax`.

## Test

```bash
npm test
```

The tests include Mixmax's published test vector and generate real signatures (`"v1," + base64(HMAC-SHA256(base64decode(secret without whsec_), "id.timestamp.rawBody"))`).

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 mixmax --path /webhooks/mixmax
```

Use the printed Hookdeck URL as the webhook URL in Mixmax, then trigger the rule (or click **Send test event** for the call recording webhook).

## Notes

- The route reads the exact bytes with `await request.arrayBuffer()`, verifies, then parses JSON. The helpers live in `lib/mixmax.ts`.
- Old timestamps are accepted by default. Set `MIXMAX_WEBHOOK_TOLERANCE_SECONDS` (for example `300`, Mixmax's recommended 5 minutes) to opt in to a window; the timestamp is Unix seconds.
