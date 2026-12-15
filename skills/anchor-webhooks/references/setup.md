# Setting Up Anchor Webhooks

## Prerequisites

- An Anchor organization with an API key (sandbox `https://api.sandbox.getanchor.co`, live `https://api.getanchor.co`)
- A public **HTTPS** endpoint that accepts `POST` requests with JSON (use `npx hookdeck-cli listen 3000 anchor --path /webhooks/anchor` for local development)

## Choose the Token (Your Signing Secret)

Anchor signs each delivery with the **token** you set when you create the webhook (`token` in the API, returned as `secretToken`). Pick a long random value, for example `openssl rand -hex 32`, and store it as `ANCHOR_WEBHOOK_SECRET`. It is used as UTF-8 text.

## Create a Webhook in the Dashboard

1. Log in to the [Anchor Dashboard](https://app.getanchor.co/)
2. Settings → **Developers** → **Webhooks** → **Add Webhook**
3. Enter the endpoint URL and a label, choose the delivery mode, and optionally turn on **Support Included**
4. Select the events in **Add Events**, then **Create Webhook**

## Create a Webhook with the API

```bash
curl --request POST \
  --url https://api.sandbox.getanchor.co/api/v1/webhooks \
  --header 'accept: application/json' \
  --header 'content-type: application/json' \
  --header 'x-anchor-key: <API Key>' \
  --data '{
    "data": {
      "type": "Webhook",
      "attributes": {
        "url": "https://example.com/webhooks/anchor",
        "token": "your-long-random-token",
        "label": "notifications",
        "deliveryMode": "AtLeastOnce",
        "supportIncluded": true,
        "enabledEvents": ["account.opened", "payment.settled", "nip.transfer.successful"]
      }
    }
  }'
```

- `deliveryMode`: `AtLeastOnce` retries failed deliveries; `AtMostOnce` makes a single attempt
- `enabledEvents`: omit it to receive every event in your organization
- `supportIncluded`: include the full related resources in each event

The API can also list (`GET /api/v1/webhooks`), fetch, update and delete webhooks.

## Test Your Endpoint

- **Send a sample event:** `POST /api/v1/webhooks/verify/{webhookId}` with `{"data": {"type": "Webhook", "attributes": {"eventType": "account.opened"}}}` sends a sample event and returns your endpoint's response
- **Resend a real event:** Developers → Events → select the event → Deliveries → Resend
- Anchor's docs suggest checking your verification code against an event from the Events page (Developers → Events), which shows the exact payload that was signed

## Firewalls

Anchor sends webhooks from `18.133.55.102`.
