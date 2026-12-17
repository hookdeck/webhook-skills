# Ampost Webhooks - Next.js Example

Minimal example of receiving Ampost webhooks with signature verification (App Router).

## Prerequisites

- Node.js 18+
- Ampost account with a webhook secret

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Add your Ampost webhook secret to `.env.local`. Paste the whole secret, including the whsec_ prefix. Ampost uses it as a plain HMAC key. Ampost shows the full secret only when you create the webhook or rotate its secret.

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000

## Test

```bash
npm test
```

### Using Hookdeck CLI

```bash
# Forward webhooks to localhost
npx hookdeck-cli listen 3000 ampost --path /webhooks/ampost
```

Then use the Hookdeck URL as your Ampost webhook URL.

## Endpoint

- `POST /webhooks/ampost` (`app/webhooks/ampost/route.ts`) - Verifies `Ampost-Signature` (`sha256=<hex>` HMAC-SHA256 of `<Ampost-Timestamp>.<raw body>`) over the bytes from `request.arrayBuffer()` and dispatches on the body's `type`: `post.published`, `post.partial`, `post.failed`, `post.platform.published`, `post.platform.failed`, `account.needs_reconnect`, `account.disconnected` and `webhook.test` (others are logged). Invalid signatures get `401`.
- Optional `AMPOST_WEBHOOK_TOLERANCE_SECONDS` rejects old timestamps (off by default).
