# Printful Webhooks Overview

## What Are Printful Webhooks?

Printful (print-on-demand fulfillment) sends webhooks to notify your system about orders, shipments, catalog stock and prices, mockup tasks and approval sheets. Each event is a `POST` with a JSON body to the URL in your store's webhook configuration. Your server must respond with a `2xx` status; otherwise Printful retries after 1, 4, 16, 64, 256 and 1024 minutes.

Webhook configurations are created through the API (`POST https://api.printful.com/v2/webhooks`). Only **API v2** webhooks are signed (`x-pf-webhook-signature`); v1 webhooks are not signed and use different event names (for example v1 `package_shipped` versus v2 `shipment_sent`).

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `order_created` | An order is first created | Store the Printful order ID against your order |
| `order_updated` | An existing order is updated for any reason (including changes covered by other events such as `order_canceled`) | Sync order status |
| `order_failed` | A confirmed order changes status to `failed` (bad print files, payment failure) | Alert support, show `data.reason` |
| `order_canceled` | A confirmed order changes status to `canceled` | Refund or notify the customer |
| `shipment_sent` | A shipment with all or part of the ordered items ships (once per shipment, and again for reshipments) | Email tracking details to the customer |
| `shipment_delivered` | A shipment is marked as delivered | Close the order, request a review |
| `catalog_stock_updated` | Stock changes for variants of the products listed in the subscription's `products` param | Disable out-of-stock variants in your store |

### All v2 Event Types

`shipment_sent`, `shipment_delivered`, `shipment_returned`, `shipment_out_of_stock`, `shipment_canceled`, `shipment_put_hold`, `shipment_put_hold_approval`, `shipment_remove_hold`, `order_created`, `order_updated`, `order_failed`, `order_canceled`, `order_put_hold`, `order_put_hold_approval`, `order_remove_hold`, `order_refunded`, `catalog_stock_updated`, `catalog_price_changed`, `mockup_task_finished`, `approval_sheet_status_changed`.

## Event Payload Structure

Every event has the same envelope:

| Field | Type | Description |
|-------|------|-------------|
| `type` | string | Event type, e.g. `order_created` |
| `occurred_at` | date-time | When the event happened |
| `retries` | integer | Number of previous attempts to deliver this event |
| `store_id` | integer | Store the event belongs to |
| `data` | object or array | Event-specific data |

Example `order_created` event:

```json
{
  "type": "order_created",
  "occurred_at": "2023-04-04T12:36:42Z",
  "retries": 0,
  "store_id": 123456,
  "data": {
    "order": {
      "id": 11111,
      "external_id": null,
      "status": "pending",
      "store_id": 123456,
      "dashboard_url": "https://www.printful.com/dashboard?order_id=11111",
      "created_at": "2023-04-04T12:36:41Z",
      "updated_at": "2023-04-04T12:36:42Z"
    }
  }
}
```

Per event type:

- `order_*` events: `data.order` (`id`, `external_id`, `status`, `store_id`, `dashboard_url`, `created_at`, `updated_at`). `order_failed` adds `data.reason`.
- `shipment_sent`: `data.shipment` (`id`, `status`, `tracking_number`, `tracking_url`, `ship_date`, `shipped_at`, `delivered_at`, `reshipment`, ...) and `data.order`.
- `catalog_stock_updated`: `data` is an **array** of `{ catalog_product_id, catalog_variant_id, techniques, availability }`, where `availability` is one of `in stock`, `on demand`, `out of stock`, `not fulfilled`, `discontinued`, `unknown`.

Treat the payload as a notification and fetch the full order or shipment from the v2 API when you need more detail.

## Headers

| Header | Description |
|--------|-------------|
| `x-pf-webhook-signature` | Hex HMAC-SHA256 of the raw body, keyed with the hex-decoded `secret_key` |
| `x-pf-webhook-public-key` | Base64 public key identifying the webhook configuration that sent the event |

## Delivery and Retries

- Non-`2xx` responses are retried after 1, 4, 16, 64, 256 and 1024 minutes.
- `retries` in the body tells you how many attempts came before.
- Make handlers idempotent: the same event can arrive more than once.
- Return `2xx` quickly and process asynchronously.

## Full Event Reference

See the [Printful API v2 Webhook documentation](https://developers.printful.com/docs/v2-beta/#tag/Webhook-v2).
