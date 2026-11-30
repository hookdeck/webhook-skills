# Token.io Webhooks Overview

## What Are Token.io Webhooks?

[Token.io](https://token.io) is an open banking / account-to-account (A2A)
payments platform. When the state of a payment, refund, VRP, payout, or virtual
account changes, Token.io sends an HTTP POST to the webhook URL you registered.
This lets your application react to bank-driven status changes asynchronously
instead of polling the API.

Each delivery is **asymmetrically signed with Ed25519**:

- **`token-signature`** header — the Ed25519 signature of the raw POST body, base64url encoded.
- **`token-event`** header — the event type (e.g. `PAYMENT_STATUS_CHANGED`).

You verify with the Token.io Ed25519 **public** key from the Token Dashboard.
See [verification.md](verification.md) for details.

## Common Event Types

The event type is always delivered in the **`token-event`** HTTP header. Only
Payments v2 and settlement account low balance bodies repeat it as `eventType`,
so route on the header. Subscribe to the events you care about via `PUT /webhook/config`.

| Event (`token-event`) | Triggered When | Common Use Cases |
|-----------------------|----------------|------------------|
| `PAYMENT_STATUS_CHANGED` | A Payments v2 payment changes status | Update order state, trigger fulfilment |
| `TRANSFER_STATUS_CHANGED` | A Payments v1 transfer changes status | Legacy payment tracking |
| `REFUND_STATUS_CHANGED` | A refund changes status | Reconcile refunds |
| `VRP_STATUS_CHANGED` | A Variable Recurring Payment changes status | Subscriptions, sweeping |
| `VRP_CONSENT_STATUS_CHANGED` | A VRP consent / mandate changes status | Mandate lifecycle management |
| `VIRTUAL_ACCOUNT_CREDIT_RECEIVED` | A virtual account (payin) is credited | Reconcile inbound funds |
| `PAYOUT_STATUS_CHANGED` | A payout changes status | Settlement tracking |
| `SETTLEMENT_RULE_PAYOUT_EXECUTION_FAILED` | A settlement-rule payout fails to execute | Alerting, manual intervention |
| `SETTLEMENT_ACCOUNT_LOW_BALANCE` | A completed payout or refund takes a settlement account to or below your threshold | Top up before payouts fail |
| `VRP_CONSENT_INACTIVITY_WARNING` | A VRP consent has had no activity for 12 months | Reconfirm before revocation at 13 months |
| `BANK_AIS_OUTAGE_STATUS_CHANGED` | A bank's AIS (data) availability changes | Route around bank outages |
| `BANK_SIP_OUTAGE_STATUS_CHANGED` | A bank's SIP (payments) availability changes | Route around bank outages |

The bank outage example in Token.io's docs prints `token-event:BANK_OUTAGE_STATUS_CHANGED`,
while the subscription list names the AIS and SIP variants above. Log the
`token-event` value of your first outage delivery before routing on it.
`SETTLEMENT_ACCOUNT_LOW_BALANCE` needs a per-account threshold in
`settlementAccountLowBalanceConfigs` when you subscribe.

## Event Payload Structure

Every body has `createdAtMs` (epoch milliseconds, sometimes sent as a string)
and `id`, plus one object named for the event. This is Token.io's Payouts
example, with its inline comments removed:

```json
{
  "createdAtMs": 1729244291611,
  "id": "b23bd2f3-ff11-4f00-9580-d27d51e801fd",
  "payoutStatusChanged": {
    "payoutId": "po:yj6sSEf7ZYFP8yxN6XWi1KkMEcB:2gFUX1NDget",
    "bankTransactionId": "P210S4AXE6",
    "refId": "TX11DF2AE9EA2D1BXT",
    "status": "INITIATION_COMPLETED",
    "bankPaymentStatus": "VALIDATED",
    "memberId": "m:3nDxMMfKdwp3waRLgNWGcJie99bk:5zKtXEAq"
  }
}
```

For `PAYMENT_STATUS_CHANGED` (Payments v2), the body has `eventType` and a
`payment` object instead, with these fields among others:

| Field | Description |
|-------|-------------|
| `id` | Token.io payment identifier |
| `memberId` | Your TPP member ID from the original payment request |
| `status` | Token.io normalized payment status (see below) |
| `bankPaymentStatus` | Raw bank status, which can be an ISO 20022 payment status code |
| `bankPaymentId` | The bank's own payment identifier |
| `createdDateTime` / `updatedDateTime` | ISO 8601 timestamps |

## Payment Status Values

Common values of the normalized `status` (Payments v2). Token.io's
[Payment status](https://docs.token.io/products/tpp/sip/sip-v2/sip-v2-payment-status)
page lists them all, including the `INITIATION_PENDING*` steps.

| `status` | Meaning |
|----------|---------|
| `INITIATION_PROCESSING` | The bank acknowledged the initiation and is processing it |
| `INITIATION_COMPLETED` | Final: the initiation completed. This doesn't guarantee the payment settled |
| `INITIATION_REJECTED` | Final: the bank rejected the initiation (see `statusReasonInformation`) |
| `INITIATION_FAILED` | Final: Token.io couldn't reach the bank or authentication timed out |
| `SETTLEMENT_COMPLETED` | Final: with a Token.io settlement account as beneficiary, the payment was matched in it |

Drive your business logic off the normalized `status`. Keep `bankPaymentStatus`
for audit trails and debugging — it is the raw bank code and varies by ASPSP.

## Delivery & Retries

- Your endpoint **must return HTTP 200** to acknowledge a delivery.
- Non-200 responses are retried with **exponential backoff** (~10, 30, 70, 150 minutes, …).
- Retries continue for up to **72 hours** (~10 attempts). Token.io doesn't document what happens after that; if no webhook arrives, it suggests polling `GET /v2/payments/{paymentId}` every 120 minutes.
- Because deliveries can be retried, the **same status change can arrive more than once** — handle events idempotently (key off `payment.id` + `status`).

## Full Event Reference

For the complete list of events, payload schemas, and status codes, see the
[Token.io webhooks documentation](https://docs.token.io/products/tpp/integration-considerations/webhooks).
