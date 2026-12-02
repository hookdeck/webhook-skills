# Utila Webhooks Overview

## What Are Utila Webhooks?

[Utila](https://utila.io) is a digital-asset operations platform (wallets,
transactions, and treasury). Webhooks push a notification to your HTTPS endpoint
whenever a transaction or wallet changes state, so your systems can react without
polling the API.

Webhooks are configured per **vault** in the Utila Console under
**Vault Settings → Webhooks**. Each webhook has a destination URL and a set of
selected events. Deliveries are signed with Utila's RSA-4096 key pair; you verify
them with the public key Utila prints on its Webhooks reference page, which is the
same for all customers. See [setup.md](setup.md).

## Common Event Types

Utila documents five event types. The value appears in the payload's `type`
field as SCREAMING_SNAKE_CASE:

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `TRANSACTION_CREATED` | A new transaction is created | Record a pending transfer, start tracking |
| `TRANSACTION_STATE_UPDATED` | A transaction changes state | Credit a deposit on `newState: CONFIRMED`; skip `MINED_FAILED` / `FAILED` |
| `WALLET_CREATED` | A new wallet is created | Provision downstream accounts, index the wallet |
| `WALLET_ADDRESS_CREATED` | A new address is generated for a wallet | Register deposit addresses, update address book |
| `TRANSACTION_AML_SCREENING_RESULT_READY` | An AML screening result is available | Gate settlement on compliance, alert on hits |

The Console's **Test** button sends a test event whose `type` is `TEST` (Utila's
TypeScript example checks for it). Its body isn't documented.

## Event Payload Structure

Utila payloads are **thin** — they identify *what* changed, not the full object.
Fetch the complete resource from the Utila API using the `resource` path.

Common fields present across events:

| Field | Description |
|-------|-------------|
| `id` | Event identifier. Utila's examples print the same `id` on three different event types, so don't dedupe on it alone |
| `vault` | The vault the event belongs to |
| `type` | The event type (one of the five above, or `TEST`) |
| `resourceType` | `TRANSACTION`, `WALLET`, or `WALLET_ADDRESS` |
| `resource` | Full resource path (use to fetch the object via the API) |
| `details` | Optional, event-specific data (e.g. `transactionStateUpdated`, `transactionAmlScreeningResultReady`) |

Example from [Utila's docs](https://docs.utila.io/reference/webhooks):

```json
{
  "id": "9c683b37-bfb6-42f4-bcaa-1a6f46d3b6f8",
  "vault": "vaults/3bf247bc8ee2c",
  "type": "TRANSACTION_STATE_UPDATED",
  "details": {
    "transactionStateUpdated": {
      "newState": "CONFIRMED"
    }
  },
  "resourceType": "TRANSACTION",
  "resource": "vaults/3bf247bc8ee2c/transactions/b6e3cd2e8217"
}
```

## Delivery & Retries

- Your endpoint must return **HTTP 200** to acknowledge receipt.
- Failed deliveries (non-200 or unreachable) are retried with **exponential
  back-off for up to 24 hours**, after which the event is considered undeliverable
  and discarded.
- There is **no timestamp header** and thus no built-in replay protection. Make
  handlers idempotent: Utila's deposit guide keys this on the transaction
  `resource` plus the state you acted on (for example `CONFIRMED`).

## Full Event Reference

For the complete, authoritative list of events and payloads, see
[Utila's webhook documentation](https://docs.utila.io/reference/webhooks).
