# Picqer Webhooks Overview

## What Are Picqer Webhooks?

[Picqer](https://picqer.com) is a warehouse management system (WMS). Webhooks
("hooks") let Picqer notify your application in real time when something happens
in a warehouse — an order is created, a picklist is closed, stock changes, and
so on — instead of you polling the API.

Each hook is registered for a **single event** and delivers an HTTP `POST`
request to your endpoint whenever that event fires. Hooks can be managed in
the dashboard (**Settings > Webhooks**) or created and managed entirely
through the API (`POST /api/v1/hooks`).

## Common Event Types

Picqer sends the event name in the payload's `event` field (there is no event
header). These are the most commonly handled events:

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `orders.created` | A new order is created | Sync order to ERP, trigger downstream flows |
| `orders.completed` | Every product in an order has shipped | Notify customer, close order in other systems |
| `orders.status_changed` | An order's status changes | Keep external order state in sync |
| `picklists.created` | A picklist is created | Kick off picking workflows |
| `picklists.closed` | A picklist is closed | Trigger packing / shipping |
| `picklists.shipments.created` | A shipment is created for a picklist | Send tracking info to the customer |
| `products.created` | A product is created | Sync catalog to storefront |
| `products.stock_changed` | A normal product's real stock changes | Track physical stock (use `products.free_stock_changed` for sellable stock) |
| `purchase_orders.created` | A purchase order is created | Notify suppliers, sync procurement |
| `returns.created` | A return is created | Start return handling / refunds |

## Full Event List

Picqer supports many more events, grouped by resource:

- **Orders:** `orders.created`, `orders.allocated`, `orders.closed`, `orders.paused`, `orders.resumed`, `orders.status_changed`, `orders.completed`, `orders.notes.created`
- **Picklists:** `picklists.created`, `picklists.changed`, `picklists.paused`, `picklists.resumed`, `picklists.closed`, `picklists.cancelled`, `picklists.snoozed`, `picklists.unsnoozed`, `picklists.shipments.created`, `picklists.shipments.cancelled`
- **Picklist batches:** `picklist_batches.created`, `picklist_batches.changed`, `picklist_batches.completed`
- **Products:** `products.created`, `products.changed`, `products.free_stock_changed`, `products.stock_changed`, `products.assembled_stock_changed`, `products.stock_on_location_changed`, `products.parts.changed`
- **Purchase orders:** `purchase_orders.created`, `purchase_orders.changed`, `purchase_orders.purchased`, `purchase_orders.receipts.created`
- **Receipts:** `receipts.created`, `receipts.completed`, `receipts.product_received`, `receipts.product_reverted`
- **Returns:** `returns.created`, `returns.changed`, `returns.status_changed`, `returns.products_received`
- **Other:** `comments.created`, `movements.moved`, `location_stock_counts.completed`, `tasks.created`, `tasks.changed`, `tasks.deleted`, `tasks.completed`, `tasks.uncompleted`, `webshop_orders.imported`

For the authoritative, up-to-date list, see the
[Picqer webhooks documentation](https://picqer.com/en/api/webhooks).

## Event Payload Structure

Every webhook delivery has the same top-level shape:

Picqer's own example (from its webhooks docs, `data` shortened here):

```json
{
  "idhook": 228,
  "name": "Stock change notifications",
  "event": "products.free_stock_changed",
  "event_triggered_at": "2018-12-01 02:09:12",
  "data": { "idproduct": 138 }
}
```

| Field | Description |
|-------|-------------|
| `idhook` | The ID of the hook that produced this delivery |
| `name` | The name you gave the hook when creating it |
| `event` | The event type (dispatch on this) |
| `event_triggered_at` | When the event fired, as `YYYY-MM-DD HH:MM:SS` with no time zone |
| `data` | The full resource that triggered the event (order, picklist, product, …) |

Picqer does **not** send an event ID. Apply `data` as an upsert keyed on the
resource ID (e.g. `data.idorder`, `data.idpicklist`) and skip a payload whose
`event_triggered_at` is older than the one you stored.

## Delivery, Retries & Timeouts

- Your endpoint must respond with `200`, `201`, or `202` within **10 seconds**.
- Failed deliveries are retried **15 times over ~17 hours**.
- A hook is **automatically deactivated after 5 complete failures within 24 hours**.
- Picqer's API rate limit is normally **500 requests/minute** (dynamic); exceeding
  it returns HTTP `429` with Picqer error code `28`. This applies to your API
  calls, not to webhook deliveries.

Because deliveries are retried, handlers must be **idempotent**. Don't dedupe on
the resource ID plus `event_triggered_at` alone: the timestamp is to the second,
so two real changes to one object in the same second would look like one.

`purchase_orders.receipts.created` is deprecated; Picqer says to use
`receipts.completed` instead.

## Full Documentation

For complete details, see the
[Picqer webhooks documentation](https://picqer.com/en/api/webhooks).
