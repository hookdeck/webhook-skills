# Personio Webhooks Overview

## What Are Personio Webhooks?

Personio (HR platform) sends v2 webhooks when people, employments, absences, attendances and documents change. You manage subscriptions through the [Webhooks API](https://developer.personio.de/reference/get_v2-webhooks) (`/v2/webhooks`), choosing the HTTPS URL and an `enabled_events` list. Each event is a JSON `POST` signed with HMAC-SHA256 (see [verification.md](verification.md)).

Delivery rules from Personio's docs:

- Acknowledge with a `2xx` within **3 seconds**. Redirects are not followed.
- Timeouts and `5xx` responses (except `501`) are retried for up to **3 days**: up to 6 attempts with growing delays, each with up to 2 fast requests, so at most 14 HTTPS requests per event.
- Payloads are thin (IDs only). Fetch the current record from the Personio API, and make handlers idempotent because retries can deliver an event more than once.

## How Do I Tell Personio Events Apart?

Dispatch on the body's `event_name` field.

## Event Catalog

### Person and Employment

| Event | Triggered When |
|-------|----------------|
| `person.created` | A new person (employee) is created |
| `person.updated` | First name, last name, preferred name, gender, email, language or any custom profile attribute changes |
| `person.deleted` | A person is deleted |
| `employment.created` | A new employment is created |
| `employment.updated` | Department, office, subcompany, position, supervisor, probation period, status, employment type, hire date, last day of work, termination date/reason/type, effective termination date, contract end, weekly hours or team changes |
| `employment.updated.cost-centers` | Only the employment's cost centers change |
| `employment.deleted` | An employment is deleted |

### Effective Date Notifications

| Event | Triggered When |
|-------|----------------|
| `employment.started` | 00:00 UTC on the employment's `hire_date` |
| `employment.terminated` | 23:59 UTC on the employment's `termination_date` |

### Absence and Attendance Periods

| Event | Triggered When |
|-------|----------------|
| `absence-period.created` | An absence period is created |
| `absence-period.updated.status` | An absence period's status changes |
| `absence-period.updated.timerange` | An absence period's time range changes (directly, or via holiday calendars) |
| `absence-period.deleted` | An absence period is deleted |
| `attendance-period.created` | An attendance period is created |
| `attendance-period.updated` | An attendance period is updated |
| `attendance-period.deleted` | An attendance period is deleted |

### Documents (employee-owned only)

| Event | Triggered When |
|-------|----------------|
| `document.created` | A document is created |
| `document.updated` | A document field changes (typically `virus_scan.status` right after creation) |
| `document.deleted` | A document is deleted |
| `document.signed` | A document is signed by all recipients |

### Test events

`POST /v2/webhooks/{id}/ping` sends a `ping` event. `POST /v2/webhooks/{id}/test-event` sends an enabled event type with a custom payload.

The examples handle `person.created`, `person.updated`, `employment.created`, `employment.updated` and `ping`, and log everything else.

## Event Payload Structure

Every payload has `company_id`, `occurred_at`, `event_name` and `payload` (required) plus an optional `meta` map:

```json
{
  "company_id": "121315",
  "occurred_at": "2024-02-05T18:07:02.069Z",
  "payload": { "person": { "id": "343536" } },
  "meta": {},
  "event_name": "person.created"
}
```

The `payload` object depends on the event family:

| Family | `payload` |
|--------|-----------|
| `person.*` | `{ "person": { "id": "…" } }` |
| `employment.*` | `{ "employment": { "person_id": "…" } }` |
| `absence-period.*` | `{ "person": { "id": "…" }, "absence_period": { "id": "…" } }` |
| `attendance-period.*` | `{ "person": { "id": "…" }, "attendance_period": { "id": "…" } }` |
| `document.*` | `{ "document": { "id": "…", "owner": { "id": "…" } } }` |

A person ID is interchangeable with an employee ID in Personio's APIs.

## Full Event Reference

For the complete list of events and payloads, see [Personio's webhook documentation](https://developer.personio.de/reference/webhooks).
