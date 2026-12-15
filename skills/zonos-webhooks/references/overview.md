# Zonos Webhooks Overview

## What Are Zonos Webhooks?

[Zonos](https://zonos.com) provides cross-border commerce infrastructure: landed cost (duties, taxes, fees), checkout, classification and shipping labels. Zonos webhooks notify your systems when orders, shipments, order modifications or returns change, so you can update an order management system, tell a fulfilment provider about a voided shipment, or audit status changes.

A webhook is created through the GraphQL API with one `type` (a `WebhookType` value) and a `url`. Each event is an HTTP POST whose JSON body is that event's object.

## Request Format

- Method: `POST`, JSON body
- `zonos-signature: timestamp=<epoch ms>,hmac=<base64 HMAC-SHA256 of the raw body>`
- Any custom headers you configured on the webhook (`headers` in `webhookCreate`), sent verbatim

## Common Event Types

| Type | Triggered When | Common Use Cases |
|------|----------------|------------------|
| `ORDER_CREATED` | A new order is created | Create the order in your OMS/ERP |
| `ORDER_STATUS_CHANGED` | An order's status changes | Sync fulfilment and accounting |
| `ORDER_CANCELED` | An order is canceled | Stop fulfilment, release stock |
| `SHIPMENT_CREATED` | A shipment is created | Send tracking to the customer |
| `SHIPMENT_CANCELED` | A shipment is voided | Notify the warehouse or carrier integration |
| `ORDER_MODIFICATION_COMMITTED` | A landed-cost modification is applied to an order | Update the order's totals |
| `ORDER_RETURN_CREATED` | A return is requested | Start an RMA |
| `ORDER_RETURN_COMPLETED` | A return is completed and closed | Close the RMA (it doesn't refund the shopper) |

The [event types guide](https://zonos.com/docs/supply-chain/webhooks/event-types) documents 11 types: `ORDER_CREATED`, `ORDER_CANCELED`, `ORDER_STATUS_CHANGED`, `ORDER_MODIFICATION_CREATED`, `ORDER_MODIFICATION_STATUS_CHANGED`, `ORDER_MODIFICATION_COMMITTED`, `ORDER_RETURN_CREATED`, `ORDER_RETURN_STATUS_CHANGED`, `ORDER_RETURN_COMPLETED`, `SHIPMENT_CANCELED` and `SHIPMENT_CREATED`. The [`WebhookType` enum](https://zonos.com/developer/types/WebhookType) also lists types without published payloads, such as `ORDER_UPDATED`, `ORDER_SHIPPING`, `ORDER_REFUND_CREATED`, `ORDER_COMBINED`, `ORDER_PAYOUT_DETAILS_READY`, `COLLECT_PAYMENT_SUCCEEDED`, `INCLUSIVE_PRICE_CONFIGURATION_CHANGED` and `LANDED_COST_COMPLIANCE_READY`.

## Event Payload Structure

**Order types** (`ORDER_CREATED`, `ORDER_STATUS_CHANGED`, `ORDER_CANCELED`): the Order itself, **without** an event type field:

```json
{
  "id": "order_[ID]",
  "mode": "LIVE",
  "type": "CHECKOUT",
  "accountOrderNumber": "[ACCOUNT_ORDER_NUMBER]",
  "status": "OPEN",
  "zonosOrderId": "100001",
  "orderId": "[STORE_ID]-100001",
  "orderStatus": "IGLOBAL_ORDER_IN_PROCESS",
  "amountSubtotals": { "items": 199.98, "shipping": 22.71, "duties": 12.5, "taxes": 8.4, "fees": 2, "variance": 0 },
  "createdAt": 1721751537.104,
  "currencyCode": "USD",
  "items": [ ... ],
  "parties": [ ... ]
}
```

`orderStatus` is the legacy status (`OPEN` is `IGLOBAL_ORDER_IN_PROCESS`, `FRAUD_HOLD` is `IGLOBAL_ORDER_ON_HOLD`, `CANCELED` is `IGLOBAL_ORDER_CANCELLED`, `COMPLETED` is `VENDOR_END_OF_DAY_COMPLETE`). `createdAt` and `expiresAt` are Unix timestamps in **seconds**. Fields the event doesn't load are `null`.

**Shipment types**: the Shipment plus `"eventType": "SHIPMENT_CREATED"` (or `SHIPMENT_CANCELED`), with `parties`, `serviceLevel`, `tracking` and `shipmentCartons`.

**Modification and return types**: only the type and an ID:

```json
{ "eventType": "ORDER_RETURN_CREATED", "orderReturnId": "order_return_[ID]" }
```

Query `orderModification(id)` or `orderReturn(id)` for details. The query returns the current state, which may already have moved past the status the event was about.

## Delivery

Zonos's docs describe neither a retry schedule nor a delivery window. Every request is recorded in webhook logs (`webhookLogs` query: `type`, `url`, `createdAt`, `responseStatus`). Make handlers idempotent: subscribing to both `ORDER_RETURN_STATUS_CHANGED` and `ORDER_RETURN_COMPLETED` (or the modification equivalents) sends two webhooks for one change.

## Full Event Reference

See [Zonos webhooks](https://zonos.com/docs/supply-chain/webhooks) and the [event types guide](https://zonos.com/docs/supply-chain/webhooks/event-types).
