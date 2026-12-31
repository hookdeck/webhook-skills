# Zumpo Webhooks - Express Example

Minimal example of receiving Zumpo webhooks (the native `zumpo` payload format) with signature verification. It uses `constructWebhookEvent` from the official [`@zumpo/sdk`](https://www.npmjs.com/package/@zumpo/sdk), which checks `x-zumpo-signature` (lowercase hex HMAC-SHA256 of `{x-zumpo-timestamp}.{raw body}`), enforces a five-minute window in both directions, and only then parses the JSON.

## Prerequisites

- Node.js 22+ (required by `@zumpo/sdk`)
- A Zumpo endpoint created with `POST /v1/webhooks` (or in the panel) and the `whsec_...` signing secret from the create response. The API returns it only once; afterwards a team owner or admin signed in to the panel can re-read it with `GET /v1/webhooks/{webhookId}/credentials`.

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Set `ZUMPO_WEBHOOK_SECRET` in `.env` to the full secret, **including** the `whsec_` prefix

## Run

```bash
npm start
```

Server runs on http://localhost:3000

## Test

Run the automated tests (they sign requests with the native algorithm independently of the SDK):

```bash
npm test
```

### Using Hookdeck CLI

```bash
# Forward webhooks to localhost
npx hookdeck-cli listen 3000 zumpo --path /webhooks/zumpo
```

Register the Hookdeck URL as the endpoint `url`. Zumpo immediately sends a signed `webhook.test` verification request. To see a specific event, call `POST /v1/webhooks/test` with `{"event": "post.published"}`: you get a sample with `test: true` and a real signature.

## Endpoint

- `POST /webhooks/zumpo` - Receives and verifies Zumpo webhook events (400 on any verification failure)
- `GET /health` - Health check

## Notes

- The route uses `express.raw()`, so the body is verified before it is parsed. Zumpo's docs also show `express.json({ verify: (req, _res, buf) => { req.rawBody = buf.toString(); } })`, which captures the raw body but runs the JSON parser on unverified input.
- This example verifies the native signature only. The `webhook-id` / `webhook-timestamp` / `webhook-signature` (Standard Webhooks) headers on the same delivery are an alternative path. Verify one of the two, not both.
