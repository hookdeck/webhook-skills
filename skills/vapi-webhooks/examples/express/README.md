# Vapi Webhooks - Express Example

Minimal example of receiving Vapi **Server URL** webhooks, verifying their HMAC
signature, and handling both informational messages and the five
request/response types that need a JSON body back.

> **Verification.** Vapi signs requests only when the server URL has an HMAC
> credential. With Vapi's defaults, `x-signature` is a hex HMAC of
> `{x-timestamp}.{raw body}` keyed with the credential's secret, and the handler
> recomputes it over the raw body and compares in constant time. Set
> `VAPI_HMAC_ALGORITHM`, `VAPI_PAYLOAD_FORMAT` or `VAPI_SIGNATURE_ENCODING` if you
> changed them on the credential. Bearer Token and OAuth credentials are covered in
> the skill's `references/verification.md`.

## Prerequisites

- Node.js 18+
- A Vapi account with a server URL that has an HMAC credential attached, and
  that credential's secret

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Add the credential's secret to `.env` as `VAPI_WEBHOOK_SECRET`.

## Run

```bash
npm start
```

Server runs on http://localhost:3000

## Test

```bash
npm test
```

### Receive webhooks locally

`vapi listen` is a local forwarder only — pair it with a tunnel, or use the
Hookdeck CLI for a public URL:

```bash
npx hookdeck-cli listen 3000 vapi --path /webhooks/vapi
```

## Endpoint

- `POST /webhooks/vapi` - Verifies `x-signature`, dispatches on
  `message.type`, and returns the required JSON body for `assistant-request`,
  `tool-calls`, `transfer-destination-request`, `knowledge-base-request`
  and `handoff-destination-request`.
