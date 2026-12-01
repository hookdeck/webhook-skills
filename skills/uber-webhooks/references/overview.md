# Uber Webhooks Overview

## What Are Uber Webhooks?

Uber Eats sends webhooks to notify your integration about order and store
lifecycle changes — a new order arriving, an order being cancelled, a store
being provisioned for your app, or a store going online/offline. Your app
registers a single **Primary Webhook URL** per integration in the Uber
Developer Dashboard, and Uber POSTs a JSON payload to that URL each time an
event fires.

Each request is signed with an `X-Uber-Signature` header so you can verify it
genuinely came from Uber before acting on it.

> **Uber Direct (Deliveries)** is a separate product with its own webhook
> scheme (a dedicated per-webhook Signing Key, delivered as `x-uber-signature` /
> `x-postmates-signature`). This skill focuses on Uber Eats; see
> [verification.md](verification.md) for the Uber Direct differences.

## Common Event Types

The event type is carried in the JSON body's `event_type` field (there is no
event-type header).

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `orders.notification` | A new order is created for your store | Ingest the order into your POS, print a ticket |
| `orders.cancel` | An order is cancelled (non-v1.0.0 stores) | Void the order, stop preparation |
| `orders.failure` | An order is cancelled (API v1.0.0 only) | Void the order, alert staff |
| `orders.release` | Fast order release is enabled and the courier reaches the geo-fence | Start final preparation / hand-off |
| `orders.scheduled.notification` | A scheduled order is created (API v1.0.0 only) | Queue the order for its scheduled time |
| `order.fulfillment_issues.resolved` | The customer confirms a fulfillment change (e.g. item substitution). The Retail guide's sample spells it `orders.fulfillment_issues.resolved`, so match both | Update the order, resume preparation |
| `orders.customer_order_edit` | The customer edits the order after checkout (listed in the API change log) | Fetch the updated order |
| `store.menu_refresh_request` | Uber Eats asks you to push a fresh menu | Upload the store's menu |
| `store.provisioned` | A store grants your app access | Begin syncing menu/availability |
| `store.deprovisioned` | A store removes your app's access | Stop syncing, clean up |
| `store.status.changed` | A store's online status changes | Reflect open/closed state in your system |

## Event Payload Structure

Uber Eats webhook payloads share a common envelope:

```json
{
  "event_type": "orders.notification",
  "event_id": "c4d2261e-2779-4eb6-beb0-cb41235c751e",
  "event_time": 1427343990,
  "meta": {
    "resource_id": "153dd7f1-339d-4619-940c-418943c14636",
    "status": "pos",
    "user_id": "89dd9741-66b5-4bb4-b216-a813f3b21b4f"
  },
  "resource_href": "https://api.uber.com/v2/eats/order/153dd7f1-339d-4619-940c-418943c14636"
}
```

(Uber's [Order Notification reference](https://developer.uber.com/docs/eats/references/api/webhooks.orders-notification).
`meta.user_id` is the store ID and `meta.resource_id` the order ID. The
`store.menu_refresh_request` webhook uses a different envelope: `store_id`,
`partner_store_id`, `resource_href` and a `webhook_meta` object.)

Order webhooks are intentionally lightweight — they notify you that something
happened and give you a `resource_href` to fetch the full order details from
the Uber Eats API. Verify the signature, acknowledge with `200`, then fetch the
resource asynchronously.

## Acknowledging Deliveries

Respond with HTTP `200` and an **empty body**. Uber retries failed deliveries
(`500`/`502`/`503`/`504`, timeouts, network errors) until 7 sends in total. The
Webhooks guide gives a 10s, 30s, 60s, 120s schedule; the reference pages say 1s,
2s, 4s. Because retries happen, handle events idempotently using `event_id`,
which Uber documents as the key for processing each event once. Delivery order
isn't guaranteed either.

## Full Event Reference

For the complete list of events and payload fields, see
[Uber Eats Webhooks documentation](https://developer.uber.com/docs/eats/guides/webhooks).
