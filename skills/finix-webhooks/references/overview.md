# Finix Webhooks Overview

## What Are Finix Webhooks?

[Finix](https://finix.com) is a payments infrastructure platform (card and bank payments, payouts, platform onboarding). Finix webhooks push an event to your HTTPS URL whenever a resource changes state: a transfer is created, a merchant is approved, a dispute is opened. There is one request per event, sent as soon as the state change happens.

## Request Format

```http
POST /webhooks/finix HTTP/1.1
Content-Type: application/json
Finix-Signature: timestamp=1764948460, sig=0f0250ab7266dbe7a4d4cf7a502c9df1e76683cc739de289e30d0cc01bb8efd5
Authorization: Bearer <your token>          (only if the webhook uses BEARER or BASIC auth)

{
  "id" : "event_cgGzzdKrV3fbsd74ugymaX",
  "type" : "updated",
  "entity" : "transfer",
  "occurred_at" : "2023-01-05T21:58:48.022174",
  "_embedded" : { "transfers" : [ { "id" : "TR3CpnVVxM1iapJgxdyb5Hsz", "state" : "SUCCEEDED", "amount" : 662154, "currency" : "USD", ... } ] }
}
```

| Field | Meaning |
|-------|---------|
| `id` | Unique event ID (`event_...`); use it to skip duplicates |
| `entity` | The resource kind, e.g. `transfer` |
| `type` | What happened, e.g. `created`, `updated`, `underwritten` |
| `occurred_at` | When the event happened |
| `_embedded` | The resource snapshot, under its plural name (`transfers`, `application_profiles`, ...) |

Finix pretty-prints the JSON (`"id" : "..."`), so verify the bytes you received, never a re-serialised copy.

## Webhook Events (entity / type)

Events marked *default* are subscribed to by a new webhook that doesn't set `enabled_events`.

| Entity | Types | Notes |
|--------|-------|-------|
| `transfer` | `created` (default), `updated` (default) | `transfer.type` and `transfer.state` (`PENDING`, `SUCCEEDED`, `RETURNED` for ACH returns) |
| `authorization` | `created`, `updated` | Needs capture; a capture also sends the transfer's event; voids have `void_state` `PENDING` |
| `dispute` | `created`, `updated` (default) | Chargeback started; state changes |
| `evidence` | `created` (default), `updated` | Dispute evidence files |
| `merchant` | `created` (default), `updated` (default), `underwritten` (default) | `onboarding_state`: `APPROVED`, `REJECTED`, `UPDATE_REQUESTED` |
| `settlement` | `created` (default), `updated`, `accruing_started` | `created` means the settlement closed (`total_amount`, `net_amount`) |
| `instrument_history` | `created` (default) | A stored card's details were updated |
| `identity`, `instrument`, `verification`, `fee`, `fee_profile`, `file`, `external_link`, `compliance_form`, `onboarding_form`, `checkout_form`, `payment_link`, `subscription`, `merchant_profile`, `risk_profile`, `gateway_integration`, `transfer_attempt`, `funding_transfer_attempt` | `created`, `updated` | |
| `payout_profile` | `created` | A merchant's payout settings changed |
| `three_d_secure_session` | `created`, ... | 3D Secure session |
| `application`, `application_profile`, `balance_transfer` | `created`, `updated` | Core customers only |

Finix occasionally adds events; webhooks subscribed to all events receive them automatically, so log and accept events you don't handle.

## Common Use Cases

| Event | Use case |
|-------|----------|
| `transfer` `created` / `updated` | Mark orders paid, record refunds, detect ACH returns |
| `authorization` `created` | Capture or void card authorizations |
| `dispute` `created` | Open a chargeback case, gather evidence |
| `merchant` `underwritten` | Let a newly approved seller start taking payments |
| `settlement` `created` | Reconcile payouts |

## Delivery and Retries

- Any **2xx** counts as delivered and stops retries
- A non-2xx response or no response is retried **up to 10 times** with exponential backoff capped at 15 minutes (about 1, 1.5, 2, 3, 5, 9, 15, 15, 15, 15 minutes, with jitter). After that the event is not resent; query the API to reconcile
- Finix may disable a webhook whose URL hasn't accepted events for an extended period (in live environments it contacts you first)
- Requests come from multiple IP addresses; there's no fixed list to allowlist
- The Dashboard's **Webhook Logs** show the last 30 days of deliveries

## Full Event Reference

See Finix's [Webhook Events](https://docs.finix.com/additional-resources/developers/webhooks/webhook-events) and [Integrating into Webhooks](https://docs.finix.com/additional-resources/developers/webhooks/integrating-into-webhooks).
