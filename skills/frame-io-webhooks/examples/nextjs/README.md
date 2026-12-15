# Frame.io Webhooks - Next.js Example

Minimal example of receiving Frame.io (V4) webhooks with `X-Frameio-Signature` verification, using the App Router.

## Prerequisites

- Node.js 18+
- A Frame.io webhook and the signing secret returned when you created it

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Add the signing secret to `.env.local` as `FRAME_IO_WEBHOOK_SECRET`. Frame.io shows it only once, in the response that creates the webhook.

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000 and receives `POST /webhooks/frame-io`.

## Test

```bash
npm test
```

The tests generate real signatures (`"v0=" + hex(HMAC-SHA256(secret, "v0:" + timestamp + ":" + rawBody))`) and check the published test vector from Frame.io's docs.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 frame-io --path /webhooks/frame-io
```

Use the printed Hookdeck URL as the webhook `url` when you create the webhook in Frame.io.

## Notes

- The route reads the exact bytes with `await request.arrayBuffer()`, verifies, then parses JSON.
- Old timestamps are accepted by default. Set `FRAME_IO_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (the timestamp is Unix seconds).
