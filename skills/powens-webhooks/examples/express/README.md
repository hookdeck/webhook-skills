# Powens Webhooks - Express Example

Minimal example of receiving Powens webhooks with `BI-Signature` (HMAC auth provider) verification verification.

## Prerequisites

- Node.js 18+
- A Powens domain with webhooks and an auth provider of type `hmac_signature` associated with them

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Set `POWENS_WEBHOOK_SECRET` in `.env` to the `secret_key` of your `hmac_signature` auth provider, and `POWENS_WEBHOOK_URL` to the webhook URL exactly as registered in the Powens console. Powens signs that URL's path, so take it from configuration: the path your server sees changes behind proxies, tunnels and Hookdeck. Behind Hookdeck, set it to the Hookdeck source URL, since that is the URL Powens signed

## Run

```bash
npm start
```

Server runs on http://localhost:3000, with the webhook endpoint at `POST /webhooks/powens`.

## Test

```bash
npm test
```

The tests sign each request the way Powens describes (base64 HMAC-SHA256 of `POST.<path>.<date>.<body>`), reproduce the shape of the docs' worked example, and cover wrong secrets, tampered bodies, other paths and dates, missing and malformed headers, invalid JSON and missing configuration.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 3000 powens --path /webhooks/powens
```

Set `POWENS_WEBHOOK_URL` to the tunnel URL printed by the CLI (exactly as shown, no query parameters added), restart the server, register the same URL for your webhooks in the Powens console, and associate the `hmac_signature` auth provider with them.

## How it works

- `express.raw({ type: '*/*', inflate: false })` keeps the exact request bytes, as received, for any content type. It doesn't inflate gzipped bodies: a request with `Content-Encoding: gzip` gets 415, because Powens doesn't document which bytes are signed when `webhooks.compression.enabled` is on. Keep compression off (especially behind Hookdeck) until you have tested it
- The handler checks `BI-Signature` against the base64 HMAC-SHA256 of `POST.<path of POWENS_WEBHOOK_URL>.<BI-Signature-Date>.<raw body>` (401 on failure)
- The body is parsed only after verification and doesn't name the event, so the example classifies it by shape; `id_webhook_data` is the idempotency key
- To tell same-shaped events apart (e.g. `CONNECTION_SYNCED` and `ACCOUNTS_FETCHED`), register them to separate URLs, each with its own route and configured URL
