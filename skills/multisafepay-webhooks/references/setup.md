# Setting Up MultiSafepay Webhooks

## Prerequisites

- A MultiSafepay account (test and live are separate environments, each with its own API keys)
- The **website API key** (dashboard > Websites > your website)
- A webhook endpoint that:
  - uses **HTTPS** (HTTP isn't accepted)
  - has **no port number** in the URL
  - is publicly reachable (or allow-lists MultiSafepay's IPs, which support provides)
  - uses only alphanumeric characters and `-`, `_`, `.`, `:`, `/`

For local development, `npx hookdeck-cli listen 3000 multisafepay --path /webhooks/multisafepay` gives an HTTPS URL without a port.

## Get the Signing Key

There is no separate webhook secret: MultiSafepay signs POST notifications with the **website API key**, the same key you use for API calls on that website. Store it as `MULTISAFEPAY_API_KEY`. MultiSafepay's SDKs trim surrounding whitespace from it; the examples do too.

## Set the Webhook URL

**Website level** (dashboard):

1. Go to **Websites** and click the website
2. Under **Functionality > Webhook URL**, enter `https://example.com/webhooks/multisafepay`

**Order level** (API), which overrides the website URL:

```bash
curl -X POST "https://testapi.multisafepay.com/v1/json/orders?api_key=$MULTISAFEPAY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "redirect",
    "order_id": "my-order-id-1",
    "currency": "EUR",
    "amount": 1000,
    "description": "product description",
    "payment_options": {
      "notification_url": "https://example.com/webhooks/multisafepay",
      "notification_method": "POST"
    }
  }'
```

Live orders use `https://api.multisafepay.com`.

## Always Choose POST

Set `payment_options.notification_method` to `POST` on every order, including when you only configure the website-level URL. GET notifications carry no body and no `Auth` signature, so they can't be verified.

## Acknowledge With OK

Your handler must answer `200` with a body that starts or ends with `OK` (the examples send plain-text `OK`). Otherwise MultiSafepay resends the notification three times, 15 minutes apart.

## Test

Create an order in the test environment with your tunnel URL, pay it with a test payment method, and watch the notification arrive. The dashboard's Transactions > Notifications page shows each notification and lets you resend it.
