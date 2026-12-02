# Lumos Webhooks - Next.js Example

Minimal example of receiving Lumos webhooks: SIEM webhooks (one activity-log entry per request,
type in `event.event_type`) and Provisioning or Deprovisioning webhooks (an access change, no
event name).

Each request is checked against Lumos's signature in `X-Lumos-Webhook-Signature`
(`ts=<unix ms>,sig:v1=<hex>`, the hex HMAC-SHA256 of `{ts}:{body as compact JSON}`), using
`LUMOS_WEBHOOK_SIGNING_SECRET`. If you also add a custom header to the webhook in Lumos, set
`LUMOS_WEBHOOK_HEADER` (default `Authorization`) and `LUMOS_WEBHOOK_SECRET` (the whole value,
including any `Bearer ` prefix) and it's checked too. Every configured check must pass, and a
request is rejected when neither is configured. The route reads the body with `await request.text()`, so any
content type works.

On success the route returns `204`: Lumos counts a Provisioning or Deprovisioning webhook as
successful only on a `204` or a JSON `response` value, and a SIEM webhook on any 2xx.
Pre-Approval and Request Validation webhooks need a decision in the response, which this example
doesn't return.

## Prerequisites

- Node.js 18+
- A Lumos webhook and its signing secret (see [../../references/setup.md](../../references/setup.md))

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Set `LUMOS_WEBHOOK_SIGNING_SECRET`, and the custom header variables if you use one.

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000 and accepts requests at `POST /webhooks/lumos`.

## Test

```bash
npm test
```

The tests check Lumos's documented signature example, re-serialised bodies, several `sig:v1`
values, malformed headers, the custom header and both body shapes. No Lumos account is needed.

## Receive Webhooks Locally

Lumos requires a public HTTPS URL. Tunnel to your machine with the Hookdeck CLI (no account, no
install):

```bash
npx hookdeck-cli listen 3000 lumos --path /webhooks/lumos
```

Put the printed URL in the Lumos webhook, save it, reopen it and click **Test Webhook**. Lumos
signs test requests only after the webhook is saved.

## How It Works

- `lib/verify-lumos.ts`: `verifyLumosSignature()`, `verifyLumosRequest()` and `authenticateLumos()`
- `app/webhooks/lumos/route.ts`: the `POST /webhooks/lumos` route

1. The signature and any custom header are checked before the body is parsed. Failure returns `401`.
2. The body must be a JSON object (`400` otherwise).
3. A SIEM body is routed on `event.event_type`; a Provisioning or Deprovisioning body logs
   `target_user.email`, `application.app_id` and the permission count.
4. It returns `204`.
