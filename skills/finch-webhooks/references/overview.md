# Finch Webhooks Overview

## What Are Finch Webhooks?

[Finch](https://www.tryfinch.com/) is a unified API for employment systems (HRIS, payroll and benefits providers). Finch sends a signed `POST` to your registered endpoint when:

- an employer **connection** changes status (`account.updated`),
- a **job** finishes (`job.{job_type}.completed`, or `job.initial_data_sync_*.succeeded` the first time an initial sync succeeds),
- **data changes** for a connection after the initial sync (`{endpoint}.created|updated|deleted`).

Webhooks are not available on Finch's legacy Free or Build plans. Data change events are sent for automated connections only; assisted connections send account updates and benefit job events.

## What Are the Common Finch Webhook Event Types?

Dispatch on the body's `event_type` field.

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `account.updated` | A connection's status changes (`data.status`: `pending`, `processing`, `connected`, `reauth`, `error_permissions`, `error_no_account_setup`, `disconnected`) | On `reauth`, prompt the employer to re-authenticate through Finch Connect |
| `job.initial_data_sync_org.succeeded` | The initial org data sync first succeeds | Start reading `company`, `directory`, `individual`, `employment` |
| `job.initial_data_sync_payroll.succeeded` | The initial payroll data sync first succeeds | Start reading `payment`, `pay_statement` |
| `job.data_sync_all.completed` | An automated data sync job finishes (success or error) | Check the job's status, then refresh data |
| `job.w4_form_employee_sync.completed` | An automated W-4 form sync job finishes | Check the job's status |
| `job.benefit_create.completed`, `job.benefit_register.completed`, `job.benefit_enroll.completed`, `job.benefit_unenroll.completed`, `job.benefit_update.completed` | A benefit write job finishes (success **or** failure) | Retrieve the manual job with `data.job_id` to see the outcome |
| `company.updated` | Company data changed (`data` is `null`) | Re-fetch the company |
| `directory.created` / `.updated` / `.deleted` | A directory record changed | Re-fetch `data.individual_id` |
| `employment.created` / `.updated` / `.deleted` | Employment data changed | Re-fetch `data.individual_id` |
| `individual.created` / `.updated` / `.deleted` | Individual data changed | Re-fetch `data.individual_id` |
| `payment.created` / `.updated` / `.deleted` | A payment changed (`data.payment_id`, `data.pay_date`) | Sync payroll runs |
| `pay_statement.created` / `.updated` / `.deleted` | A pay statement changed (`data.payment_id`, `data.individual_id`) | Sync pay statements (one event per statement) |
| `test` | You sent a test from the Developer Dashboard | Check your endpoint and verification |

One data change event fires per changed record (10 updated individuals = 10 events). The examples handle `account.updated`, the job events and the data change families, and log everything else.

## What Does a Finch Webhook Payload Look Like?

Headers:

```
Content-Type: application/json
Finch-Event-Id: msg_2SFMDibF3lmRw8DzX4t1JjiEZQl
Finch-Timestamp: 1688737757
Finch-Signature: v1,8rFENj/WpNAMx+Kh5R1NLQunmpaBx4vOntjJdbGKbvM=
```

Body:

```json
{
  "company_id": "720be419-0293-4d32-a707-32179b0827ab",
  "account_id": "fa872170-b49d-4fb5-aa39-fb1515db0925",
  "connection_id": "0057d3d2-fb43-4815-9f71-01ba4862d09f",
  "event_type": "account.updated",
  "data": { "status": "connected", "authentication_method": "assisted" },
  "entity_id": "61a9f5ba-95be-465d-a19b-34e19a07dd1c"
}
```

| Field | Description |
|-------|-------------|
| `company_id` | Finch ID of the company whose data changed |
| `account_id` | Deprecated; use `connection_id` |
| `connection_id` | The connection between your app and the employer's provider; use it to route events |
| `entity_id` | Entity within the connection (multi-entity mode); required in later API calls for multi-entity connections |
| `event_type` | The event name |
| `data` | Event-specific fields (see the table above); job events carry `job_id` and `job_url` |

## How Does Finch Deliver and Retry Webhooks?

- On failure Finch retries immediately, then after 5 seconds, 5 minutes, 30 minutes and 2 hours. After that the event is dropped.
- Events can arrive **more than once** and **out of order** (an `updated` before a `created`). Use `Finch-Event-Id` for idempotency and re-fetch the record from the API.
- Respond `200` quickly and process asynchronously.
- No webhook system guarantees delivery: pair webhooks with a recurring sync of the endpoints you use.

## Full Event Reference

See [Finch's webhook documentation](https://developer.tryfinch.com/developer-resources/Webhooks). The Developer Dashboard shows the current list of event types when you register an endpoint.
