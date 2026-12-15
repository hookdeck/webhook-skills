# Billit Webhooks Overview

## What Are Billit Webhooks?

[Billit](https://www.billit.be) is a Belgian invoicing, e-invoicing and Peppol access-point platform (also used for France PA, Italy SDI, Poland KSeF and others). Billit webhooks push HTTPS `POST` requests with a JSON payload to your endpoint when a document or its transport status changes, so you don't have to poll the API for e-invoice statuses.

You subscribe per **entity type** and **update type** through the API (there are no dotted event names). Billit refuses to deliver to non-HTTPS endpoints. Webhooks don't expire.

## What Entity and Update Types Are There?

| Entity type | Covers |
|-------------|--------|
| `Order` | Orders, invoices, credit notes, delivery notes, ...: document creation and updates |
| `Message` | Transport messages for all transport types (Peppol, SDI, email, ...): status feedback and details |

| Update type | Meaning |
|-------------|---------|
| `I` | A new entity (insert) |
| `U` | An updated entity |
| `D` | A deleted entity |

## Common Event Types

| `UpdatedEntityType` / `WebhookUpdateTypeTC` | Triggered When | Common Use Cases |
|---------------------------------------------|----------------|------------------|
| `Order` / `I` | A document is created | Store the `OrderID` to match later status messages |
| `Order` / `U` | A document is updated | Fetch `GET /v1/orders/{orderID}` and sync |
| `Order` / `D` | A document is deleted | Remove or archive it locally |
| `Message` / `I` | A message is created: the first message for an outgoing order, or an incoming IMR (Invoice Message Response) | Track delivery attempts, store IMR file IDs |
| `Message` / `U` | A message is updated, e.g. delivery succeeded | Update the invoice's `EInvoiceFlowState` |

Billit's e-invoice guide recommends four subscriptions per party: `Order` I, `Order` U, `Message` I, `Message` U. The examples also accept `D` and log anything they don't recognise.

### What Are the EInvoiceFlowState Values?

Message payloads carry `EntityDetail.AdditionalMessageInformation.EInvoiceFlowState`:

| Value | Meaning |
|-------|---------|
| `Sent` | Billit's sending queue picked up the invoice; receiver data and content comply with the network |
| `Accepted` | The network acknowledged the invoice (some networks only) |
| `Delivered` | Optional final state: the customer sent a positive response (Peppol IMR/MLR) |
| `Refused` | Optional final state: refused by the customer or government system; may include `AdditionalFlowStateInformation` (e.g. `"No Valid VAT"`) |

## Event Payload Structure

A documented `Message` update (Peppol, invoice sent):

```json
{
  "UpdatedEntityID": 690998,
  "UpdatedEntityType": "Message",
  "WebhookUpdateTypeTC": "U",
  "EntityDetail": {
    "OrderMessage": {
      "OrderID": 2615999,
      "FileID": "bc9996b3-e2ef-4476-9873-28de2c61d999",
      "CreationDate": "2026-05-04T09:55:34.063",
      "TransportType": "Peppol",
      "Success": true,
      "Trials": 0,
      "Destination": "9925:BE0759529999",
      "MessageDirection": "Outgoing"
    },
    "AdditionalMessageInformation": {
      "EInvoiceFlowState": "Sent"
    }
  }
}
```

| Field | Notes |
|-------|-------|
| `UpdatedEntityID` | The Message ID (or Order ID for `Order` webhooks). An update keeps the ID of its insert |
| `UpdatedEntityType` | `Order` or `Message` |
| `WebhookUpdateTypeTC` | `I`, `U` or `D` |
| `EntityDetail.OrderMessage.OrderID` | The Billit document the message belongs to; match on it |
| `EntityDetail.OrderMessage.Success` / `Trials` | Delivery result and retry count |
| `EntityDetail.OrderMessage.MessageDirection` | `Outgoing` (your send) or `Incoming` (e.g. an IMR from the receiver) |

Billit notes that `Order` payloads are "much shorter". Its documented `Refused` example also nests fields differently (`EntityDetail.OrderID`, `EntityDetail.MessageAdditionalInformation`), and the signature page's sample body starts `{"OrderID":12345,"EntityType":"Order", ...}`. The examples read `UpdatedEntityType` / `WebhookUpdateTypeTC` / `UpdatedEntityID` first and fall back to those other shapes, so check a real delivery from your account before relying on deeper fields.

## Full Event Reference

- [Webhooks](https://docs.billit.be/docs/webhooks)
- [Use webhooks to catch E-Invoice statuses](https://docs.billit.be/docs/use-webhooks-to-catch-e-invoice-statuses)
- [Webhook Feedback (France example)](https://docs.billit.be/docs/webhook-feedback)
