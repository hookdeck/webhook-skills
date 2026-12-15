# Chatwoot Webhooks - Next.js Example

Minimal example of receiving Chatwoot webhooks with `X-Chatwoot-Signature` verification, using the App Router.

## Prerequisites

- Node.js 18+
- A Chatwoot account (cloud or self-hosted, on a version that signs webhooks) with a webhook configured under **Settings → Integrations → Webhooks**

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Add the webhook secret shown on the webhook's edit form in Chatwoot to `.env.local` as `CHATWOOT_WEBHOOK_SECRET`.

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000 and receives `POST /webhooks/chatwoot`.

## Test

```bash
npm test
```

The tests generate real signatures (`sha256=` + hex `HMAC-SHA256(secret, "<timestamp>.<rawBody>")`) and include a fixed known-answer vector.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 chatwoot --path /webhooks/chatwoot
```

Use the printed Hookdeck URL as the webhook URL in Chatwoot (**Settings → Integrations → Webhooks → Add new webhook**).

## Notes

- The route reads the exact bytes with `await request.arrayBuffer()`, verifies, then parses JSON.
- Old timestamps are accepted by default. Set `CHATWOOT_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (the timestamp is Unix seconds).
- `X-Chatwoot-Delivery`, when present, is a unique delivery ID you can use to deduplicate.
