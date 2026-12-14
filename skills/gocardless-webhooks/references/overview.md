# GoCardless Webhooks Overview

## What Are GoCardless Webhooks?

GoCardless is a bank debit and recurring payments platform (Bacs, SEPA, ACH,
Autogiro, and more). Because bank debit payments settle over hours or days rather
than instantly, **webhooks are the primary way to learn the outcome** of a payment,
mandate, payout, refund, or subscription.

GoCardless delivers webhooks as **batches**: a single POST contains a JSON body with
an `events` array (up to 250 events per request). Each event describes one change to
one resource. The request is signed with an HMAC-SHA256 signature in the
`Webhook-Signature` header.

Delivery is at-least-once: GoCardless retries a failed webhook (9 attempts in all),
and the same event can appear in more than one webhook. Your handler must be
**idempotent** — dedupe on each `event.id`, not on `meta.webhook_id`, which
identifies the delivery attempt.

## Event Payload Structure

```json
{
  "events": [
    {
      "id": "EV123",
      "created_at": "2014-08-04T12:00:00.000Z",
      "action": "cancelled",
      "resource_type": "mandates",
      "links": {
        "mandate": "MD123",
        "organisation": "OR123"
      },
      "details": {
        "origin": "bank",
        "cause": "bank_account_disabled",
        "description": "Your customer closed their bank account.",
        "scheme": "bacs",
        "reason_code": "ADDACS-B"
      }
    }
  ],
  "meta": { "webhook_id": "WB0123..." }
}
```

> **Confirmed against a live sandbox delivery (2026-08).** Real deliveries carry
> a top-level `meta.webhook_id` alongside `events` (the SDK's `parseWithMeta`
> reads it). `resource_type` is **plural on the wire** — e.g. an observed
> delivery had `"resource_type":"billing_requests"`, `"action":"select_institution"`,
> with `details{origin,cause,description}` and `links{customer,billing_request}`.
> Observed request headers: `origin: https://api-sandbox.gocardless.com`,
> `user-agent: gocardless-webhook-service/1.2`, `content-type: application/json`.

Key fields on each event:

| Field | Description |
|-------|-------------|
| `id` | Unique event ID (e.g. `EV123`). **Use this for idempotency.** |
| `created_at` | ISO 8601 timestamp of when the event occurred |
| `resource_type` | The kind of resource: `payments`, `mandates`, `payouts`, `refunds`, `subscriptions`, etc. |
| `action` | What happened to the resource (e.g. `confirmed`, `failed`, `cancelled`) |
| `links` | IDs of related resources (e.g. `payment`, `mandate`, `payout`, `organisation`) |
| `details` | Context: `origin`, `cause`, `description`, `scheme`, `reason_code` |

You typically dispatch on the combination of `resource_type` + `action`.

## Event Types

Each resource type has its own action catalog in the API reference. The tables
below are the **complete documented action list** for the five resource types
most integrations handle, plus `billing_requests`.

> **Verified 2026-12-14** against the per-resource event-type pages of the
> GoCardless API reference —
> [payment](https://docs.gocardless.com/docs/api-reference/events/payment),
> [mandate](https://docs.gocardless.com/docs/api-reference/events/mandate),
> [billing-request](https://docs.gocardless.com/docs/api-reference/events/billing-request),
> [payout](https://docs.gocardless.com/docs/api-reference/events/payout),
> [refund](https://docs.gocardless.com/docs/api-reference/events/refund),
> [subscription](https://docs.gocardless.com/docs/api-reference/events/subscription).
> These are the authoritative catalogs. The
> [stay up to date with webhooks](https://docs.gocardless.com/docs/getting-started/stay-up-to-date-with-webhooks)
> guide and the
> [mandate events](https://docs.gocardless.com/docs/collect-payments/events-and-webhooks/mandate-events)
> / [billing request events](https://docs.gocardless.com/docs/collect-payments/events-and-webhooks/billing-request-events)
> guides only show a handful of illustrative events and defer to the API
> reference, so don't treat their short lists as the full set.
>
> Watch out when reading the guide pages: they also tabulate mandate
> **statuses** (`pending_submission`, `submitted`, `active`, `failed`,
> `cancelled`, `expired`, `consumed`) and `details.cause` values
> (`bank_account_closed`, `customer_approval_denied`, …). A status or a cause is
> **not** an `action` — some strings appear as all three across different
> resources, so always match on `resource_type` + `action` together.

### `payments`

| Action | Triggered When |
|--------|----------------|
| `created` | Payment created |
| `customer_approval_granted` | Extra customer approval needed before submission was granted |
| `customer_approval_denied` | Extra customer approval needed before submission was denied |
| `submitted` | Payment submitted to the banks |
| `confirmed` | Funds collected from the customer and held by GoCardless |
| `chargeback_cancelled` | The customer's bank cancelled the chargeback request |
| `paid_out` | Payment included in a payout to your bank account |
| `late_failure_settled` | A late failure that had already been paid out was debited from a payout |
| `chargeback_settled` | A chargeback on an already-paid-out payment was debited from a payout |
| `surcharge_fee_debited` | A surcharge fee was charged because the payment failed or was charged back |
| `failed` | Payment failed (e.g. insufficient funds) — check `will_attempt_retry` |
| `charged_back` | Customer charged the payment back under the Direct Debit Guarantee |
| `cancelled` | Payment cancelled |
| `resubmission_requested` | Resubmission requested via the retry endpoint, or scheduled by Success+ |
| `sds_settlement_delayed` | Payment withheld from same-day settlement due to a higher failure risk |

### `mandates`

| Action | Triggered When |
|--------|----------------|
| `created` | Mandate created |
| `customer_approval_granted` | Extra customer approval (e.g. a second signatory) granted |
| `customer_approval_skipped` | Extra approval was thought to be needed but has been skipped |
| `active` | Mandate set up and ready to collect |
| `cancelled` | Mandate cancelled (e.g. bank account closed) |
| `failed` | Mandate setup failed |
| `transferred` | Mandate transferred to a different bank account |
| `expired` | Mandate expired through inactivity |
| `submitted` | Mandate submitted to the banks |
| `resubmission_requested` | Resubmission requested via the reinstate endpoint |
| `reinstated` | A cancelled/expired mandate became active again |
| `replaced` | Mandate cancelled and replaced by a new one (e.g. new Service User Number) |
| `consumed` | Mandate used to create a payment and can no longer be reused |
| `blocked` | Mandate blocked by a global or merchant blocklist entry; cannot be unblocked |

### `billing_requests`

| Action | Triggered When |
|--------|----------------|
| `created` | Billing request created |
| `flow_created` | A billing request flow was created against it |
| `flow_visited` | The billing request flow was visited |
| `flow_exited` | The payer exited the flow |
| `collect_customer_details` | Customer details collected |
| `select_institution` | Institution selected |
| `collect_bank_account` | Bank account details collected |
| `payer_details_confirmed` | Payer confirmed all their details |
| `bank_authorisation_visited` | The bank authorisation link was visited |
| `bank_authorisation_authorised` | The payer authorised at their bank |
| `bank_authorisation_denied` | The payer denied the bank authorisation |
| `bank_authorisation_expired` | The bank authorisation expired |
| `bank_authorisation_failed` | The bank authorisation failed |
| `choose_currency` | Currency selected |
| `collect_amount` | Amount collected |
| `payer_geo_blocked` | Payer blocked for 24 hours for paying from an unsupported location |
| `fulfilled` | Billing request fulfilled; the underlying resources were created |
| `cancelled` | Billing request cancelled; no resources were created |
| `failed` | Billing request failed |

### `payouts`

| Action | Triggered When |
|--------|----------------|
| `paid` | Payout sent to your bank account |
| `paid_again` | Payout sent again after it bounced |
| `fx_rate_confirmed` | Payout exchange rate confirmed |
| `tax_exchange_rates_confirmed` | Tax exchange rates for the payout's items confirmed |

### `refunds`

| Action | Triggered When |
|--------|----------------|
| `created` | Refund created |
| `paid` | Refund paid to the customer |
| `refund_settled` | Refund settled |
| `failed` | Refund failed |
| `funds_returned` | Refund funds returned |

### `subscriptions`

| Action | Triggered When |
|--------|----------------|
| `created` | Subscription created |
| `customer_approval_granted` | Extra customer approval needed before activation was granted |
| `customer_approval_denied` | Extra customer approval needed before activation was denied |
| `amended` | Subscription amount changed |
| `payment_created` | A payment was created for the subscription |
| `cancelled` | Subscription cancelled; no further payments will be created |
| `finished` | Subscription reached its end; no further payments will be created |
| `paused` | Subscription paused |
| `resumed` | Subscription resumed |
| `scheduled_pause` | A pause has been scheduled for a future date |
| `scheduled_pause_cancelled` | An upcoming pause was cancelled |
| `scheduled_resume` | A paused subscription has been scheduled to resume |

## Full Event Reference

The resource types above are the common ones, not all of them. GoCardless also
publishes event catalogs for `instalment_schedules`, `creditors`, `customers`,
`payer_authorisations`, `scheme_identifiers`, `exports`, `outbound_payments`,
and `payment_account_transactions` — each at
`https://docs.gocardless.com/docs/api-reference/events/{resource}` (singular,
hyphenated: e.g. `.../events/instalment-schedule`). The index is the
[Event types reference](https://docs.gocardless.com/docs/api-reference/events);
see also the [webhooks reference](https://docs.gocardless.com/docs/api-reference/webhooks)
and [stay up to date with webhooks](https://docs.gocardless.com/docs/getting-started/stay-up-to-date-with-webhooks).

Note the URL shape when looking an event catalog up: the path segment is the
**singular** resource name with no `-events` suffix —
`/docs/api-reference/events/mandate`, not `/docs/api-reference/events/mandate-events`
(which 404s). The lifecycle *guides* at
`/docs/collect-payments/events-and-webhooks/{mandate,billing-request}-events` do
carry the `-events` suffix, but they are narrative guides, not the full catalogs.
