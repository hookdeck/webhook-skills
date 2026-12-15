# Personio Webhooks - Next.js Example

Minimal example of receiving Personio webhooks with `X-Personio-Webhook-Signature` verification, using the App Router.

## Prerequisites

- Node.js 18+
- A Personio API client with the `personio:webhooks:write` scope, and a webhook's signing secret

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Set `PERSONIO_WEBHOOK_SECRET` in `.env.local` to the signing secret's `value` from the response that created it (`POST /v2/webhooks/{id}/signing-secret`). Personio returns it only once. It is used verbatim as the HMAC key.

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000 and receives `POST /webhooks/personio`.

## Test

```bash
npm test
```

The tests include Personio's published test vector and generate real signatures (`hex(HMAC-SHA256(secret, "{timestamp}.{rawBody}"))`).

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 personio --path /webhooks/personio
```

Set the printed Hookdeck URL as the webhook `url` (`POST /v2/webhooks` or `PATCH /v2/webhooks/{id}`), then call `POST /v2/webhooks/{id}/ping` to send a test event.

## Notes

- The route reads the exact bytes with `await request.arrayBuffer()`, verifies, then parses JSON.
- `X-Personio-Webhook-Signature` can hold two comma-separated signatures during a secret rotation; the request is accepted if either matches.
- Old timestamps are accepted by default. Set `PERSONIO_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (Personio recommends 5 minutes, but Hookdeck retries resend the original timestamp).
- Respond within 3 seconds; Personio counts slower responses as failures and retries.
