# Salesforge Webhooks - Express Example

Minimal example of receiving Salesforge webhooks with `X-SalesforgeAI-Webhook-Signature` verification.

## Prerequisites

- Node.js 18+
- A Salesforge webhook created through the Salesforge API, and the `signingSecret` its create response returned (it is shown only once)

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Set `SALESFORGE_WEBHOOK_SECRET` in `.env` to the whole `signingSecret`, **including the `whsec_` prefix**. Webhooks created in the Salesforge app, Zapier or Make are not signed, so this example rejects them.

## Run

```bash
npm start
```

Server runs on http://localhost:3000 and receives `POST /webhooks/salesforge`.

## Test

```bash
npm test
```

The tests include Salesforge's published test vector and generate real signatures (`hex(HMAC-SHA256(secret, event_id + "." + t + "." + rawBody))`).

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 salesforge --path /webhooks/salesforge
```

Use the printed Hookdeck URL as the `url` when you create the webhook with `POST /workspaces/{workspaceID}/integrations/webhooks`.

## Notes

- The handler reads the body with `express.raw({ type: '*/*' })` so the exact bytes are verified, then parses JSON.
- Old timestamps are accepted by default, because Hookdeck retries and replays resend the original signature header. Set `SALESFORGE_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (`t` is Unix seconds).
- Use the `X-SalesforgeAI-Webhook-Event-ID` header as your deduplication key.
