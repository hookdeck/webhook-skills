# Setting Up Pinwheel Webhooks

## Prerequisites

- A Pinwheel workspace and API key (Dashboard access comes through your Pinwheel Client Success Manager)
- A public **`https://`** endpoint that accepts `POST` (Pinwheel rejects other schemes)

## Get Your Signing Secret

Paste your Pinwheel API secret. Pinwheel signs webhooks with it; there is no separate webhook secret.

1. Use the **API secret** you send as the `x-api-secret` header, for the same mode (sandbox, development or production) the webhook is registered in. API keys are only valid for the mode they were created in.
2. Production secrets are shown only once, when the key is created (sandbox secrets stay visible).
3. Store it as `PINWHEEL_WEBHOOK_SECRET` (and, if you use Hookdeck, paste it into the Pinwheel source's signing secret field).

If you rotate API keys, update the secret your webhook handler uses at the same time. Pinwheel's docs don't say which secret signs webhooks while two keys are active, so check deliveries after a rotation.

## Register Your Endpoint

Webhooks are created through the API, not a dashboard form:

```http
POST /v1/webhooks
Host: sandbox.getpinwheel.com
Content-Type: application/json
Pinwheel-Version: 2025-07-08
x-api-secret: YOUR-API-SECRET

{
  "url": "https://your-domain.com/webhooks/pinwheel",
  "status": "active",
  "enabled_events": [
    "account.added",
    "direct_deposit_switch.added",
    "income.added",
    "employment.added",
    "paystubs.added"
  ],
  "version": "2025-07-08"
}
```

- List events explicitly in `enabled_events`.
- `version` sets the payload format and is echoed in the `pinwheel-version` header.
- There is a quota of 10 webhooks per API key. Use `GET /v1/webhooks`, `PUT /v1/webhooks/{id}` and `DELETE /v1/webhooks/{id}` to manage them.

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 pinwheel --path /webhooks/pinwheel

# FastAPI
npx hookdeck-cli listen 8000 pinwheel --path /webhooks/pinwheel
```

Register the printed Hookdeck URL (it is `https://`) as the webhook `url` in sandbox.

## Test Mode vs Live Mode

Use the sandbox host (`https://sandbox.getpinwheel.com`) with a sandbox API key and Pinwheel's [sandbox test credentials](https://docs.pinwheelapi.com/public/docs/sandbox). Completing a Link flow in sandbox sends the subscribed events (for example `account.added`, then job events such as `direct_deposit_switch.added`). In sandbox, jobs with a `pending` outcome move to `error` 60 seconds after the Link flow completes, so you receive both events.
