# Synctera Webhooks Overview

## What Are Synctera Webhooks?

Synctera is a Banking-as-a-Service (BaaS) platform. Webhooks let your application
receive real-time notifications when banking resources change — accounts, cards,
transactions, customers, disputes, and more — even when those changes aren't
initiated directly by your API calls (e.g. a card network authorization or a
posted transaction).

You register HTTPS endpoints with Synctera and subscribe to the event types you
care about. When a matching event occurs, Synctera POSTs a signed JSON payload to
your endpoint.

## Event Type Naming

Event names use the format:

```
<resource>.[<sub-resource>.]<action>
```

For example `ACCOUNT.UPDATED`, or the three-segment `TRANSACTION.POSTED.CREATED`
(resource `TRANSACTION`, sub-resource `POSTED`). The webhooks guide's naming
paragraph spells it `TRANSACTIONS.POSTED.CREATED`; the API enum, the transactions
guide and the fees guide use the singular, which is the value to match.

**Wildcards** subscribe to every event under a resource, including events added in
the future. For example, `CUSTOMER.*` subscribes to all customer events.

## Common Event Types

The full list is the `event_type_explicit` enum in Synctera's API reference
([Create a webhook](https://docs.synctera.com/v2/reference/createwebhook)), plus
`DISPUTE.CREATED` and `DISPUTE.UPDATED`, which the
[Transaction Disputes guide](https://docs.synctera.com/v2/docs/transaction-disputes)
documents but the enum lacks.

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `ACCOUNT.UPDATED` | An account changed | Sync status, notify users |
| `TRANSACTION.PENDING.CREATED` | A pending transaction (such as a hold) was created | Show pending activity |
| `TRANSACTION.PENDING.UPDATED` | A pending transaction's amount or status changed | Update or clear holds |
| `TRANSACTION.POSTED.CREATED` | A transaction posted | Reconcile ledger, update balances |
| `CARD.CREATED` | A card was created | Provision card in your UI |
| `CARD.UPDATED` | A card's status, fulfillment or details changed | Track shipping and activation |
| `CARD.DIGITALWALLETTOKEN.CREATED` | Provisioning to a digital wallet was requested | Track wallet provisioning |
| `CUSTOMER.KYC_OUTCOME.UPDATED` | A customer's KYC outcome changed | Onboarding progress |
| `STATEMENT.CREATED` | A statement was generated | Notify users, store statement |
| `DISPUTE.UPDATED` | A dispute changed | Update dispute status |

## Event Payload Structure

Payloads are JSON:

- `id` — the event ID; retries and resends repeat it, so deduplicate on it
- `type` — the event type string (e.g. `TRANSACTION.POSTED.CREATED`)
- `webhook_id` — the webhook that sent the request
- `url` — the webhook's URL
- `event_time` — when the event was raised
- `metadata` — the string you set on the webhook
- `event_resource` — the resource after the change, as an **escaped JSON string**
  (parse it again); absent on events fired with `POST /v0/webhooks/trigger`
- `event_resource_changed_fields` — update events only: a JSON string with the
  previous values of the top-level fields that changed

Always key your handler off `type` and verify the signature before parsing.

## Delivery, Retries, and Retention

- Respond with a **200 within 5 seconds**. A timeout or any 4xx or 5xx is a
  failure, and Synctera retries.
- Retries use **exponential backoff** for up to ~55 hours.
- Events are **retained for 60 days**.

## Full Event Reference

For the complete list of event types, see the `event_type_explicit` enum on
Synctera's [Create a webhook](https://docs.synctera.com/v2/reference/createwebhook)
API reference. The [Webhooks guide](https://docs.synctera.com/v2/docs/webhooks-guide)
covers delivery and signing.
