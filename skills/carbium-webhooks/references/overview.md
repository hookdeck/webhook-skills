# Carbium Webhooks Overview

## What Are Carbium Webhooks?

Carbium is a Solana API provider. A webhook watches a list of Solana addresses and sends one signed
POST to your HTTPS URL for each **finalized** transaction that touches one of them. A program id
counts as an address, and so does an address loaded from a lookup table. Vote transactions are
never sent. The webhook's `tx_status` setting picks all, only successful or only failed transactions.

## Common Event Types

There is no event type field. The shape of the one item in the body tells what arrived:

| Form | Sent when | Common use |
|------|-----------|------------|
| Finalized transaction | A transaction that touches a listed address is finalized | Record a payment, update a balance, start a job |
| Short form (`truncated: true`) | The full body would be larger than 65,536 bytes | Fetch the transaction with `getTransaction` |
| Test delivery (`test: true`) | You send a test from the dashboard or the API | Check the endpoint and the signature |

## Event Payload Structure

The body is always a **JSON array of one item**.

A finalized transaction, in the shape `getTransaction` returns (shortened here):

```json
[
  {
    "slot": 485311810,
    "blockTime": 1798097000,
    "indexWithinBlock": 412,
    "transaction": { "signatures": ["5h6x..."], "message": { "accountKeys": ["..."], "instructions": [] } },
    "meta": { "err": null, "fee": 5000, "preBalances": [], "postBalances": [], "preTokenBalances": [], "postTokenBalances": [] },
    "version": 0
  }
]
```

- `blockTime` is `null` while it is not known.
- `meta.err` is `null` when the transaction succeeded.
- `version` is `"legacy"`, `0` or `1`.

The short form of a large transaction:

```json
[{ "slot": 485311810, "blockTime": 1798097000, "indexWithinBlock": 412, "signature": "5h6x...", "err": null, "status": { "Ok": null }, "truncated": true }]
```

A test delivery has `slot` 0, a `signature` of 64 ones and `"test": true`. Skip it before any
`getTransaction` call: there is no such transaction.

## Delivery

- Headers: `webhook-id`, `webhook-timestamp`, `webhook-signature`, `content-type: application/json`,
  and `authorization` when you set `auth_header` on the webhook.
- Success is any **2xx within 15 seconds**. A redirect is not followed and counts as a failed try.
- A failed try is repeated after 5 s, 5 min, 30 min, 2 h, 5 h, 10 h and 10 h: 8 tries over about 27
  hours, then the event is dropped.
- Delivery is **at least once and unordered**. `webhook-id` is the same on every try: dedupe on it.
- After 5 days without one success the webhook is switched off (`disabled`).
- At most 200 transactions of one slot are sent per webhook. After an outage, compare with
  `getSignaturesForAddress`.

## Full Event Reference

See the [Carbium webhooks documentation](https://carbium.sh/docs/webhooks).
