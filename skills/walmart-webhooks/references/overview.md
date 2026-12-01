# Walmart Webhooks Overview

## What Are Walmart Webhooks?

Walmart Marketplace calls its webhooks **notifications**. You subscribe to an event type through the Notifications API (`POST /v3/webhooks/subscriptions`), and when the event occurs Walmart sends an HTTP `POST` with a JSON body to your `eventUrl`. Sellers and approved Solution Providers use them to avoid polling the Marketplace APIs within their rate limits.

Walmart doesn't sign the payload. See [verification.md](verification.md) for the credentials it can send instead.

## Delivery Format

```json
{
  "source": {
    "eventType": "OFFER_UNPUBLISHED",
    "eventTime": "2019-02-21T01:01:08.000Z",
    "eventId": "03d34580-61d4-11ea-9e23-cd38810ff7cd"
  },
  "payload": {
    "partnerId": "12300014482",
    "sku": "83852627",
    "publishStatus": "UNPUBLISHED",
    "lifecycleStatus": "ACTIVE",
    "statusChangeReasons": {
      "SHIPPING_INFO_MISSING": "No shipping information was set up."
    }
  }
}
```

(Walmart's example from the [Offer unpublished event](https://developer.walmart.com/us-marketplace/docs/offer-unpublished-event) page.)

- `source.eventType` names the event. Some examples also carry `source.eventFilters` (reserved, may be null).
- `source.eventTime` is ISO 8601 UTC; many order fields (`statusDate`, `estimatedShipDate`) are epoch milliseconds.
- `source.eventId`: Walmart says to use it as the idempotency key. Its examples reuse one value across different events, so combine it with the event type and sub-type.
- The `eventVersion` (`V1`) is chosen when you subscribe and isn't in the body.
- Walmart adds fields over time and says to ignore unrecognised ones.

## Event Types

Available types vary by account. Call [Get event types](https://developer.walmart.com/us-marketplace/reference/geteventtypes) before subscribing.

| eventType | resourceName | Triggered when |
|---|---|---|
| `ORDER_UPDATES` | `ORDER` | Order lifecycle update; sub-event `PO_CREATED`, `PO_LINE_AUTOCANCELLED`, `INTENT_TO_CANCEL` or `FRAUD_CANCEL` |
| `PO_CREATED` | `ORDER` | New purchase order (legacy, removed December 15, 2026) |
| `PO_LINE_AUTOCANCELLED` | `ORDER` | A PO line is auto-cancelled (legacy, removed December 15, 2026) |
| `INTENT_TO_CANCEL` | `ORDER` | Customer requests cancellation (legacy, removed December 15, 2026) |
| `DRIVER_STATUS` | `ORDER` | Last-mile driver status changes (`payload.deliveryStatus`) |
| `INVENTORY_OOS` | `INVENTORY` | An item goes out of stock |
| `OFFER_PUBLISHED` | `ITEM` | An offer is published |
| `OFFER_UNPUBLISHED` | `ITEM` | An offer is unpublished, with `statusChangeReasons` |
| `BUY_BOX_CHANGED` | `PRICE` | Buy Box winner or price changes |
| `ASSORTMENT_GROWTH_RECOMMENDATIONS` | see Get event types | New assortment recommendations are published |
| `REPORT_STATUS` | `REPORTS` | A requested report reaches `READY` or `ERROR` |
| `RETURN_CREATED` | `ReturnsAndRefunds` | A customer starts a return |
| `RETURN_DELIVERED` | `ReturnsAndRefunds` | Returned items reach the return center |
| `RETURN_INVOICED` | `ReturnsAndRefunds` | A return is invoiced and the refund starts |
| `SELLER_PERFORMANCE_NOTIFICATIONS` | `FEEDS` | Shipping alarms or the weekly KPI report (`payload.notificationType`: `ALARMS` or `REPORT`) |
| `SELLER_PERFORMANCE_ALARMS` / `SELLER_PERFORMANCE_REPORT` | `ITEMS` | Listed in the Get event types sample; the performance guides deliver both as `SELLER_PERFORMANCE_NOTIFICATIONS` |
| `ORDER_STATUS_UPDATE` | MCS | A Multichannel Solutions order is acknowledged, shipped or cancelled |
| `ORDER_SHIPMENT_UPDATE` | MCS | MCS shipment tracking or carrier details change |
| `MCS_RETURN_ORDER_STATUS_UPDATE` | MCS | An MCS return changes status (`payload.header.eventName`) |

`PERFORMANCE_WARNING` is documented as "not available at launch": don't subscribe to it yet.

## Sub-types

- `ORDER_UPDATES`: Walmart's examples put the sub-event at `payload.meta.subEventType`; its prose says `payload.subEventType`. Read the first and fall back to the second. Walmart says more sub-events will be added.
- `SELLER_PERFORMANCE_NOTIFICATIONS`: `payload.notificationType`. `ALARMS` arrive based on seller activity; `REPORT` arrives Mondays at 5:00 AM PT.
- `MCS_RETURN_ORDER_STATUS_UPDATE`: `payload.header.eventName`, for example `MCS_RETURN_ORDER_CREATED`.

## Retries & Timeouts

- Respond `2xx` within **3 seconds**. Walmart times out longer requests.
- Without a `2xx`, Walmart retries 5 minutes later, then 15 minutes after the first retry, then 45 minutes after the second.
- Repeated failures can mark the endpoint broken and send a "Webhook Delivery Failure - Action Required" email to the account's administrator addresses only.
- Walmart says the same event may be delivered more than once. Ordering isn't documented.

## Full Event Reference

- [Notifications overview](https://developer.walmart.com/us-marketplace/docs/notifications-overview)
- [Get event types](https://developer.walmart.com/us-marketplace/docs/get-event-types)
- [Order management event](https://developer.walmart.com/us-marketplace/docs/order-management-event)
- [Performance webhooks](https://developer.walmart.com/us-marketplace/docs/performance-webhook)
- [MCS webhooks](https://developer.walmart.com/us-marketplace/docs/walmart-multichannel-solutions-mcs-webhooks-guide)
