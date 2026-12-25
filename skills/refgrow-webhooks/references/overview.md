# Refgrow Webhooks Overview

## What Are Refgrow Webhooks?

[Refgrow](https://refgrow.com) is affiliate and referral program software for SaaS. It reads payments from Stripe, Paddle, Lemon Squeezy, Polar, Dodo Payments and Creem, and credits each sale to the partner who brought it. Webhooks tell your own systems about it with a signed JSON `POST`. Each webhook has its own URL, secret and list of events.

## Common Event Types

The name is in the body's `event` field.

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `conversion.created` | A sale or signup is credited to a partner | Notify the team, update a CRM |
| `conversion.updated` | A conversion is recorded (right after `conversion.created`) or changed through the API | Keep records in sync |
| `affiliate.created` | A partner is added or invited in the dashboard, or created through the API | Welcome message, CRM record |
| `affiliate.updated` | A partner is edited in the dashboard | Keep records in sync |
| `referral.created` | A referred user is created through `POST /api/v1/referrals` | Tag the user as referred |
| `payout.created` | A payout to a partner is recorded | Bookkeeping |
| `test` | You send a test event from the dashboard | Check the endpoint |

The dashboard lists `payout.created` as "Payout Completed".

### Older event names

Webhooks created before November 2026 can still receive these:

| Event | Triggered When |
|-------|----------------|
| `referral_signed_up` | A user signs up through a referral link |
| `referral_converted` | A referred user pays (same fields as `conversion.created`) |
| `referral_updated` | A conversion is recorded or changed (same fields as `conversion.updated`) |
| `referral_canceled` | A payment is refunded or a subscription is canceled |

## Event Payload Structure

Every event has `event`, `timestamp` (Unix seconds) and `project_id`. The other objects depend on the event. A `test` event has `event`, `data` and `created_at` instead.

```json
{
  "event": "conversion.created",
  "timestamp": 1798200000,
  "project_id": "123",
  "referrer": { "id": "456", "email": "partner@example.com" },
  "referred": { "id": "789", "email": "customer@example.com" },
  "conversion": {
    "id": "1001",
    "amount": 99,
    "commission_amount": 19.8,
    "base_value": 99,
    "reference": "in_123",
    "timestamp": 1798200000
  }
}
```

| Event | Objects |
|-------|---------|
| `conversion.*` | `referrer` (the partner), `referred` (the customer), `conversion` (absent for a signup) |
| `affiliate.*` | `affiliate` |
| `referral.created` | `referral` with `id`, `email`, `affiliate_id`, `conversion_status` |
| `payout.created` | `payout` with `id`, `amount`, `method`, `payment_date`, `conversions_settled`, and `affiliate` |

- `referrer.payout_preferences` is present when the partner saved PayPal or Wise details. Don't log it.
- `referred.email` is the string `"hidden"` when the customer's email isn't known.
- In `affiliate.*` events the address is in `email` for partners created through the API and in `user_email` for partners added or edited in the dashboard. Read both.

## Delivery

- Return any `2xx` within 10 seconds. Redirects aren't followed.
- Failed deliveries aren't retried. The delivery log on the webhooks page shows the status and the response.
- Refgrow sends no event id in the body. Deduplicate on the `X-Refgrow-Delivery` header.

## Full Event Reference

See [Refgrow's webhook documentation](https://refgrow.com/docs/webhooks).
