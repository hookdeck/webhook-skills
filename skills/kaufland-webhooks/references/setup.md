# Setting Up Kaufland Push Notifications

## Prerequisites

- A Kaufland Marketplace seller account with Seller API keys: a **Client Key** (32 characters) and a **Secret Key** (64 characters), generated on the API settings page of the Seller Portal
- A publicly reachable HTTPS endpoint that answers both `GET` (the subscription challenge) and `POST` (notifications). For local development: `npx hookdeck-cli listen 3000 kaufland --path /webhooks/kaufland`

## The Secret Key Is the Signing Key

Notifications are signed with the same **Secret Key** you use to sign Seller API requests. There is no separate webhook secret. Store it as `KAUFLAND_SECRET_KEY`, used as-is (UTF-8 text). If you generate new API keys, update the endpoint too.

## Decide the Callback URL First

Kaufland signs the callback URL as part of each notification, so your endpoint needs the exact URL you register (scheme, host, path, trailing slash and any query string), byte for byte. Store it as `KAUFLAND_CALLBACK_URL` rather than rebuilding it from the request: behind a load balancer, reverse proxy or tunnel, `Host`, `X-Forwarded-Proto` and the path your server sees differ from what Kaufland called. The `callback_url` can be at most 255 characters. Behind Hookdeck, set `KAUFLAND_CALLBACK_URL` to the Hookdeck source URL, because that is the URL Kaufland signed.

## Subscribe to an Event

Send a signed Seller API request (see the [REST API page](https://sellerapi.kaufland.com/?page=rest-api)) for each event and storefront:

```
POST https://sellerapi.kaufland.com/v2/subscriptions?storefront=de

{
  "callback_url": "https://example.com/webhooks/kaufland",
  "fallback_email": "alerts@example.com",
  "event_name": "order_new"
}
```

The response contains `id_subscription` and `is_active`.

## Answer the Callback URL Check

When you subscribe, or change a subscription's callback URL, Kaufland immediately calls:

```
GET https://example.com/webhooks/kaufland?mode=subscribe&challenge=dd4aeae0...
```

Respond with a body that contains **only** the `challenge` value, within 15 seconds. The examples do this on `GET /webhooks/kaufland`. The challenge request is not signed.

## Manage Subscriptions

- `GET /v2/subscriptions` (optional `event_name` and `storefront` filters) lists subscriptions
- `PATCH /v2/subscriptions/{id_subscription}/` with `callback_url`, `fallback_email`, `event_name`, `storefront` and `is_active` updates or re-enables one (a changed URL is verified again)
- `DELETE /v2/subscriptions/{id_subscription}/` removes one immediately

## Test Your Endpoint

Subscribe with the tunnel URL, then create activity on the storefront you subscribed to, or check the signing with Kaufland's [Signature Calculator](https://sellerapi.kaufland.com/?page=signature-calculator). Keep the endpoint available: after about 12 hours of failures the subscription is disabled.
