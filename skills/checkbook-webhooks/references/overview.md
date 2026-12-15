# Checkbook Webhooks Overview

## What Are Checkbook Webhooks?

[Checkbook](https://checkbook.io) sends digital checks and payouts over many rails (ACH, mailed and printed checks, RTP, FedNow, push to card, PayPal, Venmo, Interac, wire...). Instead of polling the API, you configure one webhook URL and Checkbook POSTs a small JSON object to it whenever a payment, invoice, bank account, wallet, checkbook order or user changes.

## Request Format

```http
POST /webhooks/checkbook HTTP/1.1
Content-Type: application/json
signature: nonce=1243549809,signature=ee23a8e152384caa501647cf550c9b7c3e74162af2811863d1c5f62f67b93bb2

{ "status": "PAID", "id": "8b0ececd521c425db52cddf8d6930d54", "type": "CHECK", "deposit_option": "ACH", "event_ts": "2026-08-24T23:21:24.608" }
```

- One request per change, with a JSON body
- `type` names the object, `id` is the object's ID, `status` its new status
- The `signature` header carries a nonce and the HMAC (see `verification.md`)

## Webhook Types and Payloads

| `type` | Triggered when | Fields |
|--------|----------------|--------|
| `CHECK` | A payment changes status, e.g. `UNPAID` to `IN_PROCESS` | `status`, `id`, `type`, `deposit_option`, `event_ts` |
| `INVOICE` | An invoice changes status, e.g. `IN_PROCESS` to `PAID` | `status`, `id`, `type` |
| `ACCOUNT` | A bank account changes status, e.g. `DEPOSIT_ONLY` to `VERIFIED` after microdeposits | `status`, `id`, `type`, `user_id` |
| `PREFUND_ACCOUNT` | Incoming funds are applied to a wallet | `amount`, `balance`, `id`, `type`, `user_id`, `description` |
| `CHECKBOOK` | A checkbook order changes status, e.g. `IN_PROCESS` to `MAILED` | `status`, `id`, `type` |
| `USER` | A user changes status, e.g. `PENDING` to `VERIFIED` | `status`, `id`, `type` |

### Status values

- **Payment (`CHECK`):** `IN_PROCESS`, `PAID`, `FAILED`, `PRINTED`, `VOID`, `EXPIRED`, `MAILED`, `REFUNDED`. `PAID` means the funds were sent to the recipient; settlement time depends on the rail
- **Payment `deposit_option`:** `ACH`, `MAIL`, `PRINT`, `INSTANT`, `RTP`, `WALLET`, `PAYPAL`, `VENMO`, `INTERAC`, `WIRE`, `SWIFT`
- **Invoice:** `CANCELED`, `PAID`, `IN_PROCESS`, `FAILED`, `UNPAID`, `REFUNDED`
- **Bank account:** `VERIFIED`, `PENDING`, `INACTIVE`, `DEPOSIT_ONLY`
- **Checkbook order:** `PENDING`, `IN_PROCESS`, `MAILED`, `CANCELED`, `RETURNED`
- **User:** `UNVERIFIED`, `PENDING`, `VERIFIED`, `SUSPENDED`, `CLOSED`

Checkbook's tip: `PREFUND_ACCOUNT` is the best indicator that funds have been applied to a wallet. The list of supported events "may evolve over time", so log and accept types you don't handle.

## Delivery and Retries

- Respond with a **2xx** (e.g. `200 OK`, `202 Accepted`). Any other status, or no response within **10 seconds**, is a failure
- The first retry comes **30 seconds** after the initial request, then exponential backoff (1 minute, 2 minutes, ...), for a **maximum of 11 attempts**
- All webhooks are sent from `52.10.180.255` and `54.70.79.20`
- There is no event ID or delivery ID. A retry repeats the same object, so dedupe on `type` + `id` + `status` (and `event_ts` for payments)

## Full Event Reference

See [Checkbook's webhook documentation](https://docs.checkbook.io/docs/api/webhooks/) ("Supported Events").
