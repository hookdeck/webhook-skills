# Zift Webhooks Overview

## What Are Zift Webhooks?

Zift (a payments platform / gateway) delivers **notifications** to an HTTPS
endpoint you register with Zift support. Each notification is an **HTTPS POST
with a JSON body** describing a billing or processing event (a subscription was
created, a chargeback arrived, an ACH return occurred, etc.).

Two things make Zift notifications different from most webhook providers:

1. **No signature to verify.** There is no HMAC, no `X-Zift-Signature` header,
   and no Basic/token auth on the delivery. Authenticity relies on HTTPS +
   endpoint-URL secrecy, optionally reinforced with IP allowlisting.
2. **You acknowledge by echoing the id.** To confirm receipt your endpoint must
   return a JSON body containing the notification's `notificationId`. That
   response *is* the acknowledgement — see
   [verification.md](verification.md). Failing to ack triggers retries.

## Event Payload Structure

Every notification uses the same envelope:

```json
{
  "notificationId": 81104,
  "eventCode": "billing.transaction-created",
  "eventDate": 1685741738000,
  "dataType": "object",
  "data": {
    "objectType": "payment",
    "accountId": 7128001,
    "customerId": 189924,
    "customerCode": "189924",
    "id": 1824364,
    "code": "1824364",
    "type": "RI"
  }
}
```

| Field | Type | Meaning |
|-------|------|---------|
| `notificationId` | int or string | Unique delivery id. **Echo this back to acknowledge.** Zift accepts either an integer (`272638`) or a string (`"272638"`), per its release 9.2.3 notes. |
| `eventCode` | string | Dotted event name, `category.entity-action`, e.g. `billing.subscription-created`. |
| `eventDate` | number | Event timestamp in **epoch milliseconds**. |
| `dataType` | string | Names the shape of `data`: `object` for billing, `transaction` for processing. |
| `data` | object | The event-specific payload. |

## Event Categories

Notifications split into two families, carried in the `eventCode` prefix:

- **`billing.*`** — recurring-billing events (subscriptions, payment options,
  allocations, scheduled payments).
- **`processing.*`** — transaction/processing events (chargebacks, ACH returns,
  reversals, Notices of Change).

Dispatch on the prefix (`billing` / `processing`), then branch on the specific
`eventCode`. The prefix split is stable even if a specific suffix differs from
the table below.

## Common Event Types

Zift prints only three `eventCode` values and doesn't publish which code each
setup trigger sends. Dispatch on the `billing` / `processing` prefix, and log
any code you haven't seen before adding an equality check.

| `eventCode` | Category | Where Zift prints it |
|-------------|----------|----------------------|
| `billing.subscription-created` | billing | Example value in the Billing Webhook Fields table |
| `billing.transaction-created` | billing | Billing Notifications sample payload (`data.objectType: payment`) |
| `processing.return-processed` | processing | Processing Notifications sample payload (`data.objectType: return`) |

Setup trigger names, which never appear in the body:

| Setup trigger name | Category | Triggered when |
|--------------------|----------|----------------|
| `subscription~create` | billing | A recurring subscription is created |
| `payment-option~create` | billing | A payment option (method) is added |
| `allocation~create` | billing | A billing allocation is created |
| `payment~process` | billing | A billing payment is processed |
| `chargeback` | processing | A cardholder disputes a transaction |
| `return` | processing | An ACH transaction is returned |
| `reversal` | processing | The merchant wins a chargeback dispute |
| `NOC` | processing | An ACH Notice of Change arrives |

The `return` trigger's sample carries `processing.return-processed`, which is
why guessing codes from trigger names (`processing.return`,
`processing.chargeback`) isn't safe.

> **ACH detail.** Return and NOC notifications carry ACH detail in `data`:
> `responseCode` and `responseMessage`, and for a NOC `tokenUpdated`,
> `accountNumberUpdated`, `accountAccessoryUpdated` (routing number) and
> `accountTypeUpdated`. Zift's field table names the replaced token
> `tokenOriginal`, while its release notes call it `originalToken`; read both.

## Retry Behaviour

If your endpoint does not acknowledge with the `notificationId`, Zift retries at:

1. **+5 minutes**
2. **+15 minutes**
3. **+60 minutes**
4. **+24 hours**

After the final attempt the notification is marked **`Failed`** and is **not**
redelivered. Because a retry may deliver an event you already processed, make
your handler idempotent (dedupe on `notificationId`).

## Full Event Reference

Zift's webhook behaviour is documented at
[api.zift.io](https://api.zift.io/#webhooks). The public docs don't
enumerate every `eventCode`, so confirm the codes and `data` shapes you will
receive with Zift support during onboarding.
