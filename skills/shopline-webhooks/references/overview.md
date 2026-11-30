# SHOPLINE Webhooks Overview

## What Are SHOPLINE Webhooks?

SHOPLINE is an e-commerce platform. The **SHOPLINE Open Platform**
(`developer.shopline.com`) lets apps subscribe to **webhooks** so they are
notified the moment something changes in a merchant's store — a new order, a
product update, a customer registration — instead of polling the Admin API.

When a subscribed event fires, SHOPLINE sends an HTTP `POST` with a JSON body to
your configured endpoint URL. The SHOPLINE Open Platform is modeled closely on
Shopify, so the webhook topics, headers, and HMAC signing scheme will look
familiar if you have integrated with Shopify.

## Common Event Types

SHOPLINE webhook topics use a `resource/action` slash format:

| Topic | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `orders/create` | A new order is placed | Fulfill order, sync to ERP, send notifications |
| `orders/updated` | Order details change | Update fulfillment status, sync changes |
| `orders/paid` | Order payment completes | Trigger fulfillment, record revenue |
| `orders/cancelled` | An order is cancelled | Refund processing, inventory adjustment |
| `products/create` | A new product is added | Sync to external catalog |
| `products/update` | Product details change | Update external listings |
| `products/delete` | A product is removed | Remove from external catalog |
| `collect/create` | A product is added to a collection | Re-sync merchandising / category feeds |
| `collect/delete` | A product is removed from a collection | Re-sync merchandising / category feeds |
| `customers/create` | A new customer registers | Welcome email, CRM sync |
| `apps/installed_uninstalled` | The app is installed or uninstalled | Cleanup, data export |
| `customers/redact` | A merchant asks for a customer's data to be deleted | Delete within 30 days (mandatory for App Store apps) |
| `merchants/redact` | 48 hours after an uninstall | Delete the store's data within 30 days (mandatory for App Store apps) |

Exact topic strings and payload schemas are documented per-event in the
SHOPLINE Open Platform docs.

## Event Payload Structure

There's no common envelope. The body is the affected resource itself (a
customer, a product, an order), shaped by the API version of the subscription,
and the topic, store and version travel in headers. Each topic's page under
`developer.shopline.com/docs/webhook/` documents its body.

Key headers included with each webhook:

| Header | Description |
|--------|-------------|
| `X-Shopline-Topic` | The webhook topic (e.g. `orders/create`) |
| `X-Shopline-Shop-Domain` | The store domain (e.g. `my-store.myshopline.com`) |
| `X-Shopline-Shop-Id` | The store ID |
| `X-Shopline-Merchant-Id` | The merchant ID |
| `X-Shopline-API-Version` | API version used for the payload (e.g. `v20260901`) |
| `X-Shopline-Hmac-Sha256` | HMAC-SHA256 signature for verification |
| `X-Shopline-Webhook-Id` | Delivery ID — **stable across retries**, use for idempotency |

## Delivery, Timeout, and Retries

- Your endpoint must respond with **HTTP 200** within **5 seconds**.
- On timeout or a non-2xx response, SHOPLINE retries up to **19 times over
  ~48 hours** with increasing intervals
  (0s, 5s, 10s, 30s, 45s, 1m, 2m, 5m, 12m, 38m, 1h, 2h, then seven 4-hour gaps).
- If all 19 retries fail and no other delivery of the same topic succeeded in
  that time, the **subscription is cancelled** and SHOPLINE emails "Webhook Event
  Subscription Deleted". Recreate the subscription to resume.
- SHOPLINE may send the same event more than once.

Because retries replay the same delivery, use the `X-Shopline-Webhook-Id` header
to process each event **idempotently**.

## Full Event Reference

For delivery rules, see the
[SHOPLINE Webhooks overview](https://developer.shopline.com/docs/apps/api-instructions-for-use/webhooks/overview).
Each topic has its own reference page under `developer.shopline.com/docs/webhook/`,
for example [Order created](https://developer.shopline.com/docs/webhook/order/order-created).
