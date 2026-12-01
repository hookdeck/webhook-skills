# zerohash Webhooks Overview

## What Are zerohash Webhooks?

[zerohash](https://zerohash.com) (older pages write Zero Hash) is crypto and
stablecoin infrastructure for platforms. Its webhooks notify your platform when
participants, payments, trades, balances, deposits, withdrawals and other
records change, so you don't have to poll the API.

Each notification is an HTTPS `POST` with a JSON body to the URL zerohash
configured for your environment (CERT or PROD). Every subscribed payload type
arrives at that one URL. Requests are signed with your platform's security
method (see [verification.md](verification.md)).

Connect, a separate zerohash product, sends its own webhooks
(`connect_deposit.status_changed`, `connect_withdrawal.status_changed`) to URLs
set in your Connect Organization settings, signed with a different scheme. This
skill doesn't cover them; see https://docs.zerohash.com/reference/connect-webhooks.

## Payload Types

The payload type travels in the **`x-zh-hook-payload-type` header**. Bodies
don't carry it.

| `x-zh-hook-payload-type` | Sent when | Docs |
|--------------------------|-----------|------|
| `participant_status_changed` | A participant's status changes (submitted, approved, rejected, locked, disabled, divested, closed) | [participant-status-updates](https://docs.zerohash.com/reference/participant-status-updates) |
| `participant_updated` | A participant completes parts of SDK onboarding | [participant-onboarding-status-update](https://docs.zerohash.com/reference/participant-onboarding-status-update) |
| `customer_account.status_changed` | A multi-tenant customer account changes status | [customer-account-status-update](https://docs.zerohash.com/reference/customer-account-status-update) |
| `payment_status_changed` | A fiat (ACH, RTP) or blockchain payment changes status | [payments-status-changes](https://docs.zerohash.com/reference/payments-status-changes) |
| `external_account_status_changed` | A linked bank or crypto account changes status | [external-account-status-updates](https://docs.zerohash.com/reference/external-account-status-updates) |
| `deposit_fund_complete` | An Account Funding deposit completes (overview table only) | [overview](https://docs.zerohash.com/reference/overview) |
| `asset_mover_updated` (overview: `asset_mover_update`) | An asset's price moves 5, 10 or 15% within 1, 12 or 24 hours | [asset-price-change-updates](https://docs.zerohash.com/reference/asset-price-change-updates) |
| `account_balance.changed` | An `available` or `collateral` balance changes | [account-balance](https://docs.zerohash.com/reference/account-balance) |
| `enriched_account_balance.changed` | Opt-in: a balance change plus the trade, deposit, withdrawal or transfer behind it | [enriched-account-balance-update](https://docs.zerohash.com/reference/enriched-account-balance-update) |
| `trade.status_changed` | A trade is `accepted`, `active` or `terminated` | [trade-status](https://docs.zerohash.com/reference/trade-status) |
| `deposit.status_changed` / `auth_deposit.status_changed` | A blockchain or AUTH deposit changes state | [deposit-status-updates](https://docs.zerohash.com/reference/deposit-status-updates) |
| `withdrawal.status_changed` / `auth_withdrawal.status_changed` | A withdrawal or AUTH withdrawal changes state | [withdrawal-status-updates](https://docs.zerohash.com/reference/withdrawal-status-updates) |
| `virtual_account.status_changed` / `virtual_account_deposit.status_changed` | A virtual account, or a deposit into one, changes status | [virtual-account-updates](https://docs.zerohash.com/reference/virtual-account-updates) |
| `staking.updated` | A stake, unstake or staking reward changes; the body's `event_type` gives the finer name (`stake.submitted`, `unstake.confirmed`, `staking_reward.received`, ...) | [staking-webhooks](https://docs.zerohash.com/reference/staking-webhooks) |
| `trade_strategy.operation.status_changed`, `trade_strategy.execution.status_changed`, `trade_strategy.trader.created` | Portfolio strategy activity | [trade-strategy-1](https://docs.zerohash.com/reference/trade-strategy-1) |
| `payout.status_updated` | A Single API Call payout reaches a new step; `sub_status` names it | [beta-payouts-webhooks](https://docs.zerohash.com/reference/beta-payouts-webhooks) |

Names mix underscores and dots, so copy them exactly. There is no
`trade_status_changed`; older write-ups that used it were wrong.

## Example: `trade.status_changed`

The body follows `GET /trades/{trade_id}` without some fields (fees,
settlement timestamps and others), so call that endpoint when you need them.
Trimmed from zerohash's example:

```json
{
  "client_trade_id": "b3fbcf52-95f9-4624-9309-4f1306bdb176",
  "symbol": "ETH/USD",
  "timestamp": 1745554838289,
  "trade_id": "26d68f16-f9d2-4ab3-847e-bccf6f03a35e",
  "trade_state": "terminated"
}
```

## Example: `payment_status_changed`

ACH and RTP bodies use `type`, `transaction_id` and `payment_status`;
blockchain payment bodies use `payment_type`, `payment_id` and `status`.
zerohash's ACH credit example:

```json
{
  "participant_code": "ABC123",
  "type": "credit",
  "transaction_id": "e8641f4b-2098-4f86-95ba-711151cee6a9",
  "account_label": "general",
  "payment_status": "posted",
  "expected_settlement_date": "2024-03-01"
}
```

## Delivery

- **Retries:** after a failed attempt, 4 fast retries 250 ms apart, then 3 with
  exponential backoff: up to 8 attempts over roughly seven minutes. Then the
  notification is dropped, and you must recover state from the API. zerohash
  doesn't replay webhooks on request.
- **Ordering:** don't rely on arrival order. Sort by the payload's `timestamp`.
- **Idempotency:** deduplicate on `x-zh-hook-notification-id`. With multiple
  endpoints (up to 5 per platform), every copy carries the same ID.
- **Timeout:** zerohash doesn't publish one. Respond quickly and process later.

## Full Reference

- Overview: https://docs.zerohash.com/reference/overview
- Webhook security: https://docs.zerohash.com/reference/webhook-security
- Security methods (RSA, Shared Secret, OAuth 2.0): https://docs.zerohash.com/reference/authenticating-zerohash-webhooks-with-oauth-20
- Multiple endpoints: https://docs.zerohash.com/reference/multiple-webhook-endpoints
