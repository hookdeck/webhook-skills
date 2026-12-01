# zerohash Webhooks - Next.js Example

Minimal example of receiving zerohash webhooks with signature verification
using the Next.js App Router. zerohash has no webhook SDK, so signatures are
verified **manually** with Node's `crypto` module.

## Prerequisites

- Node.js 18+
- Your platform's zerohash signing key: the `zh-public-key` for the RSA method (the default),
  or the shared secret for the Shared Secret method. Your zerohash representative provides it.

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Set the key for your platform's security method:
   ```bash
   ZEROHASH_RSA_PUBLIC_KEY="<PEM zh-public-key>"   # RSA (the default)
   ZEROHASH_WEBHOOK_SECRET=<shared secret>          # Shared Secret (HMAC)
   ```

## Run

```bash
npm run dev
```

The webhook endpoint is available at
`POST http://localhost:3000/webhooks/zerohash`.

## Test

Run the automated tests (they sign requests with a test HMAC secret and a throwaway RSA key):

```bash
npm test
```

### Receive real webhooks locally

Use the Hookdeck CLI to tunnel zerohash webhooks to your local server (no
account required):

```bash
npx hookdeck-cli listen 3000 zerohash --path /webhooks/zerohash
```

Give the URL to your zerohash representative as your CERT webhook URL. URL changes go through
zerohash, so a stable URL saves a request each time you restart.

## How It Works

- The route handler reads `await request.arrayBuffer()` to get the **raw body** for
  signature verification (parsing JSON first would break the signature).
- `verifyZeroHash()` checks that `x-zh-hook-timestamp` (UNIX milliseconds) is within ±5 minutes,
  then verifies `x-zh-hook-rsa-signature` (hex RSA-PSS, SHA-256) with the public key, or
  `x-zh-hook-signature` (hex HMAC-SHA256) with the shared secret. Both sign the raw body with the
  timestamp appended, no delimiter.
- The payload type comes from the `x-zh-hook-payload-type` header, and
  `x-zh-hook-notification-id` is the idempotency key.
- Invalid, missing, or expired signatures return `400`; verified events return `200`.
