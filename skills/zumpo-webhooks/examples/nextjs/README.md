# Zumpo Webhooks - Next.js Example

Minimal example of receiving Zumpo webhooks (the native `zumpo` payload format) with signature verification in the Next.js App Router. It uses `constructWebhookEvent` from the official [`@zumpo/sdk`](https://www.npmjs.com/package/@zumpo/sdk), which checks `x-zumpo-signature` (lowercase hex HMAC-SHA256 of `{x-zumpo-timestamp}.{raw body}`), enforces a five-minute window in both directions, and only then parses the JSON.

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
   cp .env.example .env.local
   ```

3. Set `ZUMPO_WEBHOOK_SECRET` in `.env.local` to the full secret, **including** the `whsec_` prefix

## Run

```bash
npm run dev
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

## Files

- `app/webhooks/zumpo/route.ts` - Reads the raw body with `await request.text()`, verifies it, dedupes on the event id, and answers
- `lib/zumpo.ts` - Event routing (`handleZumpoEvent`) and the in-memory dedupe set

## Endpoint

- `POST /webhooks/zumpo` - Receives and verifies Zumpo webhook events (400 on any verification failure)
