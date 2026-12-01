# Xero Webhooks - Express Example

Minimal example of receiving Xero webhooks with `x-xero-signature` verification, including passing Xero's Intent to Receive (ITR) validation.

## Prerequisites

- Node.js 18+
- A Xero app with a **webhook signing key** (Webhooks tab at [developer.xero.com/app/manage](https://developer.xero.com/app/manage))

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Add your Xero webhook signing key to `.env` as `XERO_WEBHOOK_KEY`.

## Run

```bash
npm start
```

Server runs on http://localhost:3000

## Test

Run the unit/integration tests (generates real signatures with Xero's algorithm):

```bash
npm test
```

### Receive real webhooks locally

ITR needs a 401 for incorrectly signed requests, so create a source of type **Xero** in the Hookdeck dashboard, paste your Webhook Key into it, and forward that source to your local server with the Hookdeck CLI:

```bash
hookdeck listen 3000 <your-xero-source-name> --path /webhooks/xero
```

Put the source URL in your app's delivery URL field, then start the Intent to Receive validation in the Xero portal. Once ITR passes, make a change in a connected organisation (e.g. create a contact) to trigger a real event.

## How verification works

- Xero signs the **raw** body with HMAC-SHA256 using your signing key, base64-encoded, in `x-xero-signature`.
- The endpoint returns **200** for a valid signature and **401** for an invalid one — exactly what ITR requires.
- Return `401` (not `400`) for bad signatures, or ITR fails and no events are delivered.

## Endpoint

- `POST /webhooks/xero` - Receives, verifies, and dispatches Xero webhook events
- `GET /health` - Health check
