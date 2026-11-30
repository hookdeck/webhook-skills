# Quoter Webhooks Overview

## What Are Quoter Webhooks?

Quoter is a sales quoting / CPQ platform. Webhooks let Quoter notify your application in real time when a **Quote**, **Person**, or **Payment** object is created or updated. When a subscribed object changes, Quoter sends an HTTP `POST` to the URL you configure under **Settings → Integrations**.

Unlike most modern webhook providers, Quoter:

- Sends payloads as **`application/x-www-form-urlencoded`**, not `application/json`.
- Puts the actual payload inside a form field named **`data`** (a JSON or XML **string**).
- Signs with a legacy **MD5 shared-secret hash** carried in a form field named **`hash`** — not an HTTP header, and not HMAC-SHA256.

## The Request Shape

Every delivery is a `POST` with a form body containing exactly three fields:

| Field | Description |
|-------|-------------|
| `hash` | `md5(HASH_KEY + timestamp + data)` — the verification hash (hex). Quoter only sends a hash when a Hash Key is set on the webhook. |
| `timestamp` | GMT UNIX timestamp (seconds) when Quoter sent the request. |
| `data` | The payload as a **string** — JSON or XML, depending on the format chosen at setup. |

## Object Types (No Event Names)

Quoter does **not** use dotted event names like `quote.published`, `quote.won`, or `quote.lost`. You subscribe an **object type** via the "Applies To" setting, and the webhook fires on **create or update** of that object.

| Object Type ("Applies To") | Triggered When | Common Use Cases |
|----------------------------|----------------|------------------|
| `Quote` | A quote is created or updated | Sync quotes to a CRM/ERP, trigger fulfillment when a quote is accepted/ordered |
| `Person` | A person/contact is created or updated | Keep contact records in sync, enrich CRM data |
| `Payment` | A payment is created or updated (the `data` document is the transaction record) | Reconcile payments, update accounting, send receipts |

The object type is not sent in the form fields or an HTTP header, and one webhook's "Applies To" options can cover more than one type. Create **one webhook per object type** so you know the type **from your endpoint configuration**. Since Quoter lets you set the full target URL, add a hint your handler can read, e.g. `https://yourapp.com/webhooks/quoter?object=quote`. The examples in this skill dispatch on this `object` query parameter (`quote`, `person`, or `payment`). With the XML format, the `data` document's root element (`<quote>` or `<transaction>`) also names the record; JSON has no equivalent.

### Create vs Update

Each object type fires on **both create and update** — Quoter's documentation does not define a separate event name or a documented field to tell them apart. (Quoter's Quote JSON example ends with `"new": "true"`, but the docs don't explain it.) The same record `id` therefore arrives with each change, so **don't deduplicate on `id`**: you'd drop real updates. Make processing idempotent instead (upsert by `id`), and if you need to know whether a record is new, compare against your own store.

## Event Payload Structure

After URL-decoding the form body, parse the `data` field as JSON (assuming JSON format was selected). The exact fields depend on the object type and your Quoter account. Quoter's "Quote JSON" example opens like this (abridged here; the full example in Quoter's docs adds discount, totals, taxes, person, owner, currency, form and line items):

```json
{
  "id": "666634",
  "name": "Quote Name",
  "number": "Full Quote #1",
  "status": "pending",
  "new": "true"
}
```

Quoter prints no Person example. The Payment webhook's data is the transaction record (Quoter's "Transaction XML" example), which includes the amount, the payment processor and the quote it pays.

Notes:

- Field names and available fields depend on the object type and your Quoter account. Treat the payload defensively — check for a field before using it.
- If you selected **XML** format at setup, `data` is an XML string; parse it with an XML parser instead of `JSON.parse`. Verification is identical — hash the `data` string exactly as received.

## Retry Behavior

Quoter documents no webhook timeout or retry interval. Its general integration docs say a push is attempted three times before Quoter emails an error notice (at most one email per integration per 24 hours), and **Settings → Integrations → Integration Requests Status** lists successful and failed attempts, shows the error for each, and has a "Retry this integration request" action to resend by hand. Design your handler to be **idempotent** and return a `2xx` quickly. For guaranteed delivery, automatic retries, and replay, front your endpoint with [Hookdeck](https://hookdeck.com).

## Full Event Reference

See Quoter's official documentation: [Integrate with Webhooks](https://help.quoter.com/hc/en-us/articles/32085971955355-Integrate-with-Webhooks).
