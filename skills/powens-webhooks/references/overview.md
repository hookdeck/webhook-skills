# Powens Webhooks Overview

## What Are Powens Webhooks?

[Powens](https://www.powens.com) (formerly Budget Insight / Budgea) is an open banking aggregation API. After you've set up a user's bank connection, webhooks push you new data (users, connections, accounts, transactions, documents, payments) instead of you polling the API.

A **webhook** is a registration of one event (`CONNECTION_SYNCED`, `USER_CREATED`...) with a URL, made in the Powens administration console. The **webhook data** is the `POST` sent to that URL when the event happens. Webhooks fire only for **permanent** users (you must have a permanent access token for the user); events for a temporary user are sent once the user is made permanent.

Webhooks fire after an action you request through the API and after background synchronisations (every 24 hours by default).

## Request Format

- `POST` with a JSON body (`autosync.cfonb` switches `ACCOUNT_FOUND`, `CONNECTION_SYNCED` and `USER_SYNCED` to the CFONB format)
- JSON bodies include an integer `id_webhook_data` that identifies the payload uniquely: use it for deduplication
- The body **doesn't name the event**: Powens sends to the URL you registered for that event. Several events share a shape, so register separate URLs when you need to tell them apart
- With `webhooks.compression.enabled`, the body is gzip-compressed and `Content-Encoding: gzip` is set

Authentication headers depend on the auth mechanism (see `verification.md`). With an `hmac_signature` auth provider:

| Header | Meaning |
|--------|---------|
| `BI-Signature` | Base64 HMAC-SHA256 of `POST.<endpoint path>.<BI-Signature-Date>.<body>` |
| `BI-Signature-Date` | UTC ISO 8601 datetime generated when the request was created |

## Available Events

| Event | Triggered When | Body |
|-------|----------------|------|
| `USER_CREATED` | A permanent user is created | User |
| `USER_DELETED` | A user is deleted | User |
| `USER_SYNCED` | *Deprecated*: several connections of a user synced | `user`, `connections` |
| `CONNECTION_SYNCED` | A connection has been synced | `user`, `connection` (with `connector`, `sources`, `accounts` and their new `transactions`, `subscriptions`...) |
| `CONNECTION_DELETED` | A connection has been deleted | Connection |
| `CONNECTION_CERTIFICATE_AVAILABLE` | A connection synced for the first time and an account ownership certificate can be requested | |
| `ACCOUNTS_FETCHED` | During a sync, bank accounts synchronised but transactions not yet processed | `user`, `connection` (with `accounts`) |
| `ACCOUNT_SYNCED` | During a sync, a bank account was processed, including new transactions | BankAccount + `transactions`, `investments` |
| `ACCOUNT_CATEGORIZED` | During a sync, after transactions are processed (not sent when there are no new transactions) | |
| `ACCOUNT_MERCHANT_TAGGED` | An account's transactions were tagged with their merchant | |
| `ACCOUNT_FOUND` | A new bank account was discovered (disabled by default) | BankAccount |
| `ACCOUNT_DISABLED` / `ACCOUNT_ENABLED` | A bank account was disabled / enabled | BankAccount |
| `ACCOUNT_OWNERSHIPS_FOUND` | New ownership data found during an API-triggered sync | |
| `TRANSACTION_ATTACHMENTS_FOUND` | Transaction attachments found during a sync | |
| `SUBSCRIPTION_SYNCED` / `SUBSCRIPTION_FOUND` | A documents subscription was processed / discovered | Subscription |
| `PAYMENT_STATE_UPDATED` | A payment was updated | Payment |

## Delivery and Retries

- Respond with any **2XX**; anything else means the data wasn't received
- Failed webhook data is retried by a "flusher" until it is accepted. The flusher stops after 10 consecutive failures (or 2 timeouts) per webhook and tries again at its next run
- Set the `biapi.manager.email` config key to get an email when the flusher fails (`webhooks.alerts_frequency` limits how often); a recovery email follows once it works again
- A webhook's `health_data` property shows its average sending duration and success rate
- The first sync of a connection can produce payloads of several MB: make sure your server accepts large bodies (compression exists, but which bytes are signed with it isn't documented; see `setup.md`)

## Full Event Reference

See [Powens' webhooks guide](https://docs.powens.com/documentation/integration-guides/webhooks) and the linked API reference pages for each event's payload.
