# Kaufland Push Notifications Overview

## What Are Kaufland Push Notifications?

The [Kaufland Marketplace Seller API](https://sellerapi.kaufland.com/) can notify you when something happens on the marketplace, for example when a customer orders one of your products. You subscribe to an event per storefront with a `callback_url`, and Kaufland sends an HTTP `POST` to that URL whenever the event occurs.

A notification usually does **not** contain the changed data. It tells you which API resource changed; your background job then calls the Seller API to fetch it. The exceptions are the `item_unit_*` events and `buy_box_changed`, which carry data in `payload`.

## Request Format

Headers:

| Header | Meaning |
|--------|---------|
| `Shop-Timestamp` | Unix timestamp of when the event occurred |
| `Shop-Signature` | Hex HMAC-SHA256 of the request, made with your Seller API secret key (see `verification.md`) |

Body:

```json
{
  "event_name": "order_new",
  "resource": "/orders/123456789/",
  "id_message": "393b6341da2bbeb7bdb27c579fe4b4eb",
  "storefront": "de",
  "payload": []
}
```

| Field | Meaning |
|-------|---------|
| `event_name` | The event you subscribed to |
| `id_message` | Unique ID of the event occurrence; the **same on every retry**, so use it for deduplication |
| `resource` | The API resource that changed (relative to the API base, e.g. `/orders/123456789/`) |
| `storefront` | Storefront where the event happened (`de`, `cz`, `sk`, ...) |
| `payload` | Event data for `item_unit_*` and `buy_box_changed`; an empty array otherwise |

## Documented Events

| Event | Triggered When |
|-------|----------------|
| `order_new` | A customer places an order containing one or more of your products (once per order) |
| `order_unit_new` | One of your units is ordered (once per unit) |
| `order_unit_status_changed` | The status of one of your order units changes |
| `item_changed` | A product changes |
| `category_changed` | A category changes |
| `return_new` | A customer starts a return |
| `return_status_changed` | A return's status changes |
| `return_unit_status_changed` | A return unit's status changes |
| `item_unit_new` | A new unit is created (unit in `payload`) |
| `item_unit_changed` | An adjustable property of a unit changes (unit in `payload`) |
| `item_unit_deleted` | A unit is deleted and can't be sold anymore (unit in `payload`) |
| `item_unit_out_of_stock` | A unit's amount reaches 0 (unit in `payload`) |
| `item_unit_not_available` / `item_unit_available` | A unit is set on hold / available again (unit in `payload`) |
| `item_unit_live` / `item_unit_not_live` | A unit becomes visible / stops being visible on the storefront (unit in `payload`) |
| `buy_box_changed` | You win or lose the Buy Box, the winner's price changes, or your price changes (debounced, best effort; details in `payload`) |
| `own_brand_rank_changed` | Your price or sales rank changes in a group of similar products |

`buy_box_changed` payloads include `buy_box_change` (`won`, `lost` or `changed`), `id_product`, `winner_offer`, `seller_offer` and a ranked `offers` list. Prices are integers in the currency's minor unit.

## Delivery and Retries

- Answer with **200, 201, 202 or 204 within 5 seconds**; anything else, or a timeout, is a failure. Queue the work and fetch the resource afterwards
- Failed notifications are retried at increasing intervals (1 minute at first, later 15, 30 or 60 minutes) for about **12 hours**, not necessarily in order
- After about 12 hours of failures the subscription is disabled and an email goes to the `fallback_email`. Re-enable it with `PATCH /subscriptions/{id}/`; events from the disabled period are lost, so query the API for changes
- All push requests, including the subscription challenge, time out after 15 seconds

## Full Event Reference

See [Kaufland's push notification documentation](https://sellerapi.kaufland.com/?page=push-notifications).
