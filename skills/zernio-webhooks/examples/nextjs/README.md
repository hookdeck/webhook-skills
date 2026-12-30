# Zernio Webhooks - Next.js Example

Minimal example of receiving Zernio webhooks with signature verification using the Next.js App Router. It accepts v2 webhooks (`webhook-signature`, Standard Webhooks) and v1 webhooks (`X-Zernio-Signature`).

## Prerequisites

- Node.js 20+
- A Zernio account with a webhook and its signing secret

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Set `ZERNIO_WEBHOOK_SECRET` in `.env.local` to the `secret` that `POST /v2/webhooks` returned

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000

## Test

Run the automated tests:

```bash
npm test
```

### Using Hookdeck CLI

```bash
# Forward webhooks to localhost
npx hookdeck-cli listen 3000 zernio --path /webhooks/zernio
```

Use the Hookdeck URL as the `url` of the webhook in Zernio, then call `POST /v2/webhooks/{webhookId}/tests` with the body `{}` to send a `webhook.test` event.

## Endpoint

- `POST /webhooks/zernio` - Receives and verifies Zernio webhook events
