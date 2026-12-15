# Xobin Webhooks - Next.js Example

Minimal example of receiving Xobin webhooks with `x-xobin-signature` verification, using the App Router.

## Prerequisites

- Node.js 18+
- A Xobin account with API access, and a webhook configured for track applicants

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Set `XOBIN_WEBHOOK_SECRET` in `.env.local`: the custom secret from your Xobin webhook settings, or your company API key if you didn't set one.

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000 and receives `POST /webhooks/xobin`.

## Test

```bash
npm test
```

The tests generate real signatures (unpadded base64url HMAC-SHA256 of the raw body) and include a known-answer vector computed with the function from Xobin's docs.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 xobin --path /webhooks/xobin
```

Set the printed Hookdeck URL as the `url` of your track webhook (`POST /tracks/settings/webhooks` or `PUT /tracks/<track_id>/webhook`).

## Notes

- The route reads the exact bytes with `await request.arrayBuffer()`, verifies, then parses JSON.
- The event name comes from the body's `event` field, falling back to the `x-xobin-event` header.
- Xobin signs no timestamp, so there is no replay window to check. Make handlers idempotent (use `event_id`).
