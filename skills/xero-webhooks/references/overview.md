# Xero Webhooks Overview

## What Are Xero Webhooks?

Xero webhooks notify your application when data changes in a connected Xero organisation, so you don't have to poll the API. When a subscribed resource is created or updated, Xero POSTs a small JSON payload to your endpoint. The payload is **thin**: it tells you *which* resource changed (a `resourceId` and a `resourceUrl`), not the record's full contents. You then call the `resourceUrl` with an authenticated request to fetch the current state.

Webhooks are configured **per app** in the [Xero developer portal](https://developer.xero.com/app/manage), and a single app can receive events across every organisation that has connected to it.

## Common Event Types

Each event has an `eventCategory` and an `eventType`. Together they describe what happened — conventionally written as `CATEGORY/TYPE`, e.g. `CONTACT/CREATE` or `INVOICE/UPDATE`.

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `CONTACT/CREATE` | A new contact is added | Sync new customers/suppliers into a CRM |
| `CONTACT/UPDATE` | An existing contact changes | Keep contact details in sync |
| `INVOICE/CREATE` | A new invoice is created | Trigger fulfilment, record receivables/payables |
| `INVOICE/UPDATE` | An invoice changes, including being archived | Reconcile payments, update order status |
| `CREDITNOTE/CREATE` | A new credit note is created | Track refunds and adjustments |
| `CREDITNOTE/UPDATE` | A credit note changes | Update refund/adjustment records |
| `PAYMENT/CREATE` | A new payment is created (`data.Status` AUTHORISED) | Mark invoices paid |
| `PAYMENT/UPDATE` | A payment is deleted (`data.Status` DELETED) | Reverse a recorded payment |
| `PREPAYMENT/CREATE` | A new prepayment is created | Record prepaid amounts |
| `PREPAYMENT/UPDATE` | A prepayment is updated | Track allocation and status |
| `OVERPAYMENT/CREATE` | A new overpayment is created | Record overpaid amounts |
| `OVERPAYMENT/UPDATE` | An overpayment is updated | Track allocation and status |
| `SUBSCRIPTION/CREATE` | A new Xero App Store subscription is created | Provision access on new subscription |
| `SUBSCRIPTION/UPDATE` | A Xero App Store subscription changes (upgrade, downgrade, cancel, renew) | Handle upgrades, cancellations, renewals |

- **`eventCategory`** values: `CONTACT`, `INVOICE`, `CREDITNOTE`, `PAYMENT`, `PREPAYMENT`, `OVERPAYMENT`, `SUBSCRIPTION`
- **`eventType`** values: `CREATE`, `UPDATE`. Some of Xero's page examples print `Update`, so compare case-insensitively.

You choose categories when you create the webhook; each category sends both `CREATE` and `UPDATE`. Credit note, payment, prepayment and overpayment events also carry a `data` object with the type and status.

## Event Payload Structure

The body is a JSON object with an `events` array plus sequencing/validation fields:

```json
{
  "events": [
    {
      "resourceUrl": "https://api.xero.com/api.xro/2.0/Contacts/717f2bfc-c6d4-41fd-b238-3f2f0c0cf777",
      "resourceId": "717f2bfc-c6d4-41fd-b238-3f2f0c0cf777",
      "eventDateUtc": "2024-06-21T01:15:39.902",
      "eventType": "UPDATE",
      "eventCategory": "CONTACT",
      "tenantId": "c2cc9b6e-9458-4c7d-93cc-f02b81b0594f",
      "tenantType": "ORGANISATION"
    }
  ],
  "lastEventSequence": 1,
  "firstEventSequence": 1,
  "entropy": "S0m3r4Nd0mt3xt"
}
```

**Top-level fields:**

| Field | Type | Description |
|-------|------|-------------|
| `events` | array | The events that occurred (may contain more than one) |
| `firstEventSequence` | integer | Sequence number of the first event in the list |
| `lastEventSequence` | integer | Sequence number of the last event in the list |
| `entropy` | string | Random string used to keep the signature payload unpredictable |

**Each event object:**

| Field | Type | Description |
|-------|------|-------------|
| `resourceUrl` | string (URI) | Authenticated URL to fetch the changed resource |
| `resourceId` | string (UUID) | ID of the changed resource (e.g. ContactID, InvoiceID) |
| `eventDateUtc` | string (date-time) | When the event occurred (UTC) |
| `eventType` | enum | `CREATE` or `UPDATE` |
| `eventCategory` | enum | `CONTACT`, `INVOICE`, `CREDITNOTE`, `PAYMENT`, `PREPAYMENT`, `OVERPAYMENT`, `SUBSCRIPTION` |
| `tenantId` | string (UUID) | The organisation the event relates to (use as `Xero-tenant-id`), or the application for subscription events |
| `tenantType` | enum | `ORGANISATION` or `APPLICATION` |

## Batching, Ordering, and Retries

- **Batching:** One delivery can carry several events, so always iterate the whole `events` array.
- **Retries:** Your endpoint must answer with a 2xx within 5 seconds. If it doesn't, Xero retries immediately, then keeps retrying for up to 24 hours, then disables the webhook and emails the app's collaborators. Events raised while the webhook is retrying or disabled are kept for up to 31 days and replayed in order once it's healthy (re-enabling needs Intent to Receive again).
- **Duplicates:** Xero says consumers must implement idempotency and support replay, and events have no ID. Dedupe on `eventCategory` + `eventType` + `resourceId` + `eventDateUtc`.
- **Fetch to confirm:** Because payloads are thin, always fetch the resource from `resourceUrl` to get the authoritative current state. Use the `tenantId` from the event as the `Xero-tenant-id` header on that request.

## Fetching the Changed Resource

The payload only points at the record. To read it, call `resourceUrl` with a valid OAuth2 access token for the tenant:

```
GET {resourceUrl}
Authorization: Bearer {access_token}
Xero-tenant-id: {tenantId}
Accept: application/json
```

The official SDKs help here: [`xero-node`](https://github.com/XeroAPI/xero-node) (Node.js) and [`xero-python`](https://github.com/XeroAPI/xero-python) (Python) wrap the Accounting API and OAuth2 token management. Note they do **not** provide a webhook-signature helper — verify signatures manually (see [verification.md](verification.md)).

## Full Event Reference

For the complete, authoritative list, see [Xero's webhook documentation](https://developer.xero.com/documentation/guides/webhooks/overview/).
