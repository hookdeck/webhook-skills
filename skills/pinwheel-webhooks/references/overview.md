# Pinwheel Webhooks Overview

## What Are Pinwheel Webhooks?

Pinwheel is an API for payroll connectivity: direct deposit switching, income and employment data, paystubs, bill switching and verification reports. Its webhooks tell your server when a job finishes or new data is ready. You subscribe a URL to an explicit list of events (`enabled_events`) with `POST /v1/webhooks`, and Pinwheel sends each event as a `POST` with a JSON body over HTTPS.

Most events are summaries, not the data itself: use `payload.account_id` to call the matching endpoint (Get Income, Get Employment, Get Paystub, and so on).

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `account.added` | A user logs in to a payroll or merchant account through Link | Store `account_id` against your user |
| `account.monitoring_status.updated` | An account's monitoring status changes | Prompt re-authentication on `user_action_required` |
| `direct_deposit_switch.added` | A direct deposit switch job completed | Confirm the switch (`params.action`: `full_switch` / `partial_switch`) |
| `direct_deposit_allocations.added` | Direct deposit allocation data is available | Fetch allocations |
| `income.added` | Income data is available | Call Get Income |
| `employment.added` | Employment data is available | Call Get Employment |
| `identity.added` | Identity data is available | Call Get Identity |
| `paystubs.added` | Paystubs were added (`added`) or removed (`deleted`) | Fetch the listed paystubs |
| `paystubs.fully_synced` | All historical paystubs are synced | Run income calculations |
| `verification_reports.refreshed` | A Verify (VOE / VOIE) report was refreshed | Fetch the report |

Other events in the `enabled_events` enum: `account.additional_connections_recommended`, `bill_switch.added`, `bill_switch.cancelled`, `company_connect.census.added`, `company_connect.employments.added`, `company_connect.incomes.added`, `company_connect.status.updated`, `documents.added`, `earnings_stream.payouts.refreshed`, `paycheck_viewer.added`, `paystubs.documents.added`, `paystubs.seven_days_synced`, `paystubs.thirty_days_synced`, `paystubs.ninety_days_synced`, `shifts.added`, `shifts.seven_days_synced`, `shifts.thirty_days_synced`, `shifts.ninety_days_synced`, `shifts.fully_synced`, `tax_forms.added`.

The examples handle `account.added`, `direct_deposit_switch.added`, `income.added`, `employment.added` and `paystubs.added`, and log the rest.

## Event Payload Structure

Every webhook body has the same envelope:

```json
{
  "event": "direct_deposit_switch.added",
  "event_id": "5a141122-4235-4fa1-bd76-0628573880b0",
  "payload": {
    "account_id": "449e7a5c-69d3-4b8a-aaaf-5c9b713ebc65",
    "platform_id": "fce3eee0-285b-496f-9b36-30e976194736",
    "platform_name": "Justworks",
    "end_user_id": "my_user_12345",
    "link_token_id": "4787acbc-11cf-4db3-998c-5ea7c4feebcd",
    "name": "direct_deposit_switch",
    "timestamp": "2021-01-12T02:36:01.287148+00:00",
    "outcome": "success",
    "params": { "action": "full_switch" }
  }
}
```

| Field | Description |
|-------|-------------|
| `event` | The event name, e.g. `direct_deposit_switch.added` |
| `event_id` | Unique per event; use it to deduplicate and log it for troubleshooting |
| `payload` | Event-specific attributes |
| `payload.account_id` | The payroll account; use it as the main identifier |
| `payload.outcome` | Job events: `success`, `error` or `pending` (with `error_code` / `error_type` on error) |

A `pending` outcome means the job is being retried; another event with `success` or `error` follows within 24 hours.

## Request Headers

| Header | Description |
|--------|-------------|
| `x-pinwheel-signature` | `v2=<hex HMAC-SHA256>` (see [verification.md](verification.md)) |
| `x-timestamp` | Unix time in seconds when the request was sent |
| `x-pinwheel-webhook-id` | ID of the webhook registration that sent the event |
| `pinwheel-version` | The webhook's version, which sets the payload format |

## Delivery and Retries

- Pinwheel expects a response within **15 seconds**.
- It redelivers on `5xx` responses or network errors: up to 5 more attempts, with exponential backoff and jitter, in the 15 minutes after the first attempt. A `4xx` is not retried.
- Delivery is **at least once**, so the same `event_id` can arrive more than once.
- An endpoint that hasn't returned a successful response for 30 consecutive days is set to `status: paused`.

## Full Event Reference

- [Webhooks guide](https://docs.pinwheelapi.com/public/docs/webhooks-1)
- [Webhook event reference](https://docs.pinwheelapi.com/public/reference/account-webhook-events) (account, direct deposit, income and employment, documents, tax forms, Verify, bill switch)
