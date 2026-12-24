# Carbium Webhooks - Next.js Example

Minimal example of receiving Carbium webhooks with signature verification.

`verifyWebhook` from Carbium's package [`@carbium/sdk`](https://www.npmjs.com/package/@carbium/sdk) checks the signature. The
route is an App Router handler that reads the body with `request.arrayBuffer()`, so the exact bytes are checked.

## Prerequisites

- Node.js 22.12+
- A Carbium webhook (Dev, Business or Pro plan) and its signing secret

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Add the signing secret to `.env.local` as `CARBIUM_WEBHOOK_SECRET`, `whsec_` prefix included. Carbium shows it
   once, when the webhook is created or its secret is rotated.

The timestamp check is off by default, because Hookdeck retries and replays keep the original
timestamp. To turn it on for direct delivery, set `CARBIUM_WEBHOOK_TOLERANCE_SECONDS` (Carbium advises `300`).

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000

## Test

```bash
npm test
```

To send a real signed delivery, use the test button of the webhook on the Carbium dashboard, or call
`POST https://carbium.sh/v1/webhooks/{id}/test`.

## Endpoints

- `POST /webhooks/carbium` - Receives and verifies Carbium webhooks


## Local Testing with Hookdeck

```bash
npx hookdeck-cli listen 3000 carbium --path /webhooks/carbium
```

Use the printed HTTPS URL as the webhook's `url`, then send a test delivery.
