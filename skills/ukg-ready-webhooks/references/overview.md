# UKG Ready Webhooks Overview

## What Are UKG Ready Webhooks?

UKG Ready (formerly Kronos Workforce Ready) Webhook Subscriptions "automatically send
real-time data to an external system when a specific event occurs — such as when an employee is
hired or their account is updated." This covers **UKG Ready only**; UKG Pro webhooks are a
different product (Svix-style signed) and are not covered here.

Webhooks carry no signature. The only credential is the `Authorization` header
(see [verification.md](verification.md)).

## What Events Can I Subscribe To?

You create a subscription in Global Setup and pick a **Category** and **Event**. The
[Webhooks Events Catalog](https://secure.saashr.com/ta/docs/rest/public/Webhooks_Events_Catalog.html)
has a page for each of 30 events: Account Created, Account Updated (deprecated), eight focused
account events that replace it (Employee Identity, Employment Dates, Contact Information,
Address, Manager / Reporting Chain, Cost Center, National ID and HR Custom Fields Changed),
Account Base Compensation Changed, Account Status Changed, HR Announcement Created, HR Event
Created, Applicant Applied For Job, seven timesheet events, five time-off request events, Open
Shifts Posted, Shift Swap Accepted and Employee Schedule Update.

UKG prints the wire `EventType` for only a few of them:

| EventType | Event | Where it's printed |
|-----------|-------|--------------------|
| `ACCOUNT_CREATED` | Account Created | Catalog example payload |
| `EMPLOYEE_SCHEDULE_UPDATE` | Employee Schedule Update | Event page example payload |
| `ACCOUNT_UPDATED` | Account Updated (deprecated) | User Guide, as a Category value |

For every other event, capture one delivery and read its `EventType` before routing on it.

## Payload

Every delivery uses one envelope: `EventId`, `EventTime` (UTC), `EventType`, `CompanyName` and
`Payload`, which holds "the latest values of all selected fields". The webhook fires when any
selected field changes, and fires nothing if none of them change. The available fields are
specific to the selected event, and the **Payload Preview** in the subscription form shows them.
The Employee Schedule Update example puts `CompanyName` inside `Payload` rather than at the top
level, so read both.

The docs don't say whether a retry resends the same `EventId`, so upsert by an identifier you
selected (such as `EmployeeId`) as well as skipping seen `EventId` values.

## Delivery, Retries and Logs

- The HTTP method isn't stated in the docs; the examples accept `POST`.
- **Test Connection** only validates reachability; it sends no payload.
- Every webhook is logged: My Reports > System Reports > System Utilities > Webhook Events Log.
- Failed events are retried automatically each night, up to 5 attempts in all (manual retries
  from **Retry Failed Events** count too). The docs say certain HTTP response codes are ignored
  by the retry job. Make handlers idempotent.

## Full Reference

See the Webhooks User Guide: https://secure.saashr.com/ta/docs/rest/public/Webhooks_User_Guide.html
