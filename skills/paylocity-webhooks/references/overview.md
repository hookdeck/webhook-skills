# Paylocity Webhooks Overview

## What Paylocity Sends

Paylocity's Webhooks API notifies your subscription URL when employee data changes in a company you have access to. It is **Early Access**: available only to approved participants, and Paylocity advises against relying on it in production unless explicitly authorized.

Paylocity lists 12 event types in two categories (Webhooks Event Types):

| Category | Types |
|---|---|
| Employee Demographics | `employee.person.v1`, `employee.assignment.v1`, `employee.assignment.status.v1`, `employee.assignment.payrate.v1`, `employee.assignment.position.v1`, `employee.assignment.reviewer.v1`, `employee.assignment.supervisor.v1`, `employee.assignment.costcenter.v1`, `employee.assignment.workcontact.v1`, `employee.assignment.worklocation.v1` |
| Punch Detail | `employee.workedshift.v1`, `employee.paytypetransaction.v1` |

A hire or rehire commonly sends both `employee.assignment.v1` and `employee.assignment.status.v1`. See Paylocity's Webhook Event Types page for each type's `data`.

## Payload

A CloudEvents-style envelope:

| Field | Meaning |
|---|---|
| `id` | Event ID. Use it to skip duplicates |
| `type` | Event type, such as `employee.assignment.v1` |
| `mutation` | `created`, `updated` or `deleted` |
| `time` | When the event happened |
| `correlationId` | Trace ID to give Paylocity support |
| `data` | Type-specific identifiers: `companyId` and `assignmentId` (equal to the Employee ID) for person and assignment events; `companyId`, `employeeId`, `relativeStart` and `relativeEnd` for Punch Detail events |

## Delivery

- **Method:** `POST` with a JSON body to your HTTPS `url`.
- **Headers:** `x-pcty-timestamp` and `x-pcty-signature`. See [verification.md](verification.md).
- **Response:** return `2xx` quickly and process asynchronously.
- **Retries:** unreachable endpoints (including timeouts) are retried for about 24 hours, with waits that roughly double from 1 minute. Paylocity-side errors are retried for up to 72 hours. `400`, `404`, `409`, `422` and `500` are **not** retried; return `503` to ask for a retry.
- **Unreachable:** a subscription that stays unreachable is marked `UNREACHABLE` and gets no events until it is fixed and re-verified.
- **Ordering:** best-effort. Delivery is at least once.

## Idempotency

Store each event `id` and ignore repeats.
