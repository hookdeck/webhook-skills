# Vapi Webhooks - Next.js Example

Receiving Vapi **Server URL** webhooks in a Next.js App Router route handler,
verifying the HMAC signature, and returning the JSON body Vapi requires
for its five request/response message types.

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

## Test

```bash
npm test
```

### Receive webhooks locally

```bash
npx hookdeck-cli listen 3000 vapi --path /webhooks/vapi
```

## Endpoint

- `POST /webhooks/vapi` (`app/webhooks/vapi/route.ts`) - Verifies
  `x-signature`, dispatches on `message.type`, and returns the required
  JSON body for the request/response types.
