# Recurly Webhooks Overview

## What Are Recurly Webhooks?

Recurly is a subscription management and recurring billing platform. Webhooks
(Recurly calls them **notifications**) are HTTP POST requests Recurly sends to
your endpoint whenever something happens on your site — a subscription is
created, a payment succeeds or fails, an invoice is issued, and so on.

Each notification is delivered as a separate request. A signup that triggers
both a subscription event and a payment event produces two notifications.

Endpoints are configured in the **Recurly Admin UI** (they cannot be configured
via the API). A site can have up to **ten endpoints**, and each endpoint opts in
to only the notifications it needs.

## Payload Formats: JSON vs XML

Each endpoint receives one format, chosen when you configure it:

- **JSON (recommended).** Lightweight, and **signed** with a `recurly-signature`
  header so you can verify authenticity.
- **XML.** Not signed. The notification type is the XML root element
  (`<new_subscription_notification>`), and the body carries full account,
  subscription or transaction details. If you must use XML, secure the endpoint
  with HTTP Basic Auth and an IP allowlist instead of a signature.

### JSON payload structure

A JSON notification names the event with two fields, `object_type` and
`event_type`, and identifies the object; it doesn't carry the object itself.
Recurly's documented examples:

```json
{
  "id": "ra8foq26o2dt",
  "object_type": "subscription",
  "site_id": "qc326l1hl8k9",
  "event_type": "created",
  "event_time": "2022-07-26T22:01:56Z",
  "uuid": "63ab531e1d5b1d47eaf1ef44eeb853c3"
}
```

```json
{
  "id": "ra8fzs41jdxd",
  "object_type": "charge_invoice",
  "site_id": "qc326l1hl8k9",
  "event_type": "created",
  "event_time": "2022-07-26T22:03:39Z",
  "invoice_number": 1031
}
```

Route on the pair, because `event_type` repeats across objects:

```javascript
const notification = JSON.parse(rawBody);
const eventKey = `${notification.object_type}.${notification.event_type}`;
```

Then fetch the object from the Recurly API (by `uuid`, `account_code`,
`invoice_number`, ...) to read its current state. Recurly treats webhooks as
triggers to confirm state, not as the source of truth.

## Common Notifications

### Subscriptions

| `object_type.event_type` | Triggered When |
|--------------------------|----------------|
| `subscription.created` | A subscription is created |
| `subscription.updated` | A plan, quantity or renewal date change takes effect |
| `subscription.canceled` | A subscription is set not to renew |
| `subscription.expired` | A subscription ends |
| `subscription.renewed` | A subscription enters a new term |
| `subscription.reactivated` | A canceled subscription is reactivated |
| `subscription.paused` / `subscription.resumed` | A subscription is paused or resumed |
| `subscription.renewal.scheduled` | A subscription renews or expires in a day (prerenewal) |

### Payments

| `object_type.event_type` | Triggered When |
|--------------------------|----------------|
| `payment.succeeded` | A payment succeeds, or a manual payment is recorded |
| `payment.failed` | A payment is declined |
| `payment.refunded` | A refund is issued |
| `payment.voided` | A payment is voided before it settles |
| `payment.scheduled` / `payment.processing` | An ACH or other asynchronous payment progresses |

### Accounts

| `object_type.event_type` | Triggered When |
|--------------------------|----------------|
| `account.created` | An account is opened |
| `account.updated` | An account's details change |
| `account.closed` | An account is closed |
| `billing_info.updated` | Billing information is added or updated |

### Invoices and dunning (sites with Credit Invoices)

| `object_type.event_type` | Triggered When |
|--------------------------|----------------|
| `charge_invoice.created` | A charge invoice is created |
| `charge_invoice.paid` | A charge invoice is paid |
| `charge_invoice.past_due` | A charge invoice goes past due |
| `charge_invoice.failed` | A charge invoice fails |
| `credit_invoice.created` | A credit invoice is created |
| `dunning_event.created` | An invoice enters or stays in dunning |

Older sites also send legacy `invoice.*` notifications for invoices issued
before Credit Invoices was enabled. Gift card, item, usage and external (app
store) subscription notifications follow the same pattern.

## Delivery & Retries

- Your endpoint must answer with a **2xx within five seconds**, on port 80 or
  443. Recurly doesn't follow redirects.
- Failed deliveries are retried up to **ten times** with exponential backoff
  (`10 + x * 2^(x + 5)` seconds), then marked Failed. Notifications and their
  delivery status are visible in the Admin console for **15 days**, where you can
  retry them.
- Every JSON webhook carries a `recurly-notification-id` header that stays the
  same across retries. Deduplicate on it.
- Recurly may resend a notification and deliver notifications out of order, so
  handle them idempotently and confirm state with the API.

## Full Event Reference

For every notification and its JSON and XML examples, see
[Recurly's Notifications reference](https://docs.recurly.com/recurly-subscriptions/docs/account-notifications)
and the [Webhooks overview](https://docs.recurly.com/recurly-subscriptions/docs/overview-webhooks).
