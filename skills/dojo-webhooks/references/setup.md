# Setting Up Dojo Webhooks

## Prerequisites

- A Dojo account with API keys (`sk_sandbox_...` for testing, `sk_prod_...` for live)
- A public **HTTPS** endpoint (use `npx hookdeck-cli listen 3000 dojo --path /webhooks/dojo` for local development)

## Subscribe Your Endpoint

**Developer Portal:** sign in to [developer.dojo.tech](https://developer.dojo.tech), open the webhooks section, add your URL and choose the events.

**Webhooks API:** the Webhooks API uses the same Basic authentication and `Version` header as the Dojo API.

```bash
curl --request POST \
  --url https://api.dojo.tech/webhooks \
  --header 'Authorization: Basic sk_sandbox_your_key' \
  --header 'Content-Type: application/json' \
  --header 'Version: 2024-02-05' \
  --data '{
    "events": ["payment_intent.status_updated"],
    "url": "https://example.com/webhooks/dojo"
  }'
```

`GET /webhooks/events` lists the events you can subscribe to. Dojo recommends `payment_intent.status_updated`.

## Get the Webhook Secret

Each subscription has secrets, managed in the Developer Portal or through the Webhooks API (list a subscription's secrets, generate a new one, activate it, delete old ones). The HMAC key is the secret's **`value`**, used as UTF-8 text: store it as `DOJO_WEBHOOK_SECRET`. When you rotate the secret, deploy the new value to your endpoint as part of the rotation.

## Sandbox vs Production

Use your `sk_sandbox_` key and sandbox subscriptions while testing, then switch to your `sk_prod_` key and check the subscription URL when you go live. A sandbox subscription and a production subscription have their own secrets.

## Test Your Endpoint

Create a payment intent in the sandbox to trigger `payment_intent.created` and `payment_intent.status_updated`. Dojo's docs suggest a request-logging site or a tunnel for early testing; the Hookdeck CLI tunnel also lets you inspect and replay each request.
