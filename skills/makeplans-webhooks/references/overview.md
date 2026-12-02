# MakePlans Webhooks Overview

## What MakePlans Sends

A webhook is "a user-defined callback in the form of an HTTP POST which is invoked when something happens". The JSON body describes the event and the changed object, and the `X-MakePlans-Signature` header signs it.

## Payload

| Field | Type | Meaning |
|---|---|---|
| `event` | String | Type of event |
| `idempotency_id` | String | Unique ID for this webhook |
| `generated_at` | String | When the event was initialised |
| `performed_by` | Object | Info about the user who performed the event |
| `data` | Object | The related object |

`data` holds `object` (the type), `id` (an integer) and a key named after the object type (`booking`, `person`, `event`, `message`) with the object's payload. The root also repeats `object`, `id` and the object key. Those copies are deprecated and will be removed.

## Events

From the [webhooks guide](https://developer.makeplans.com/guide/webhooks/):

- `booking.cancelled`, `booking.confirmed`, `booking.created`, `booking.declined`, `booking.deleted`, `booking.modified`, `booking.verified`, `booking.waitlist_promoted`, `booking.waitlisted`
- `event.created`, `event.deleted`, `event.modified`
- `message.processed`
- `person.created`, `person.deleted`, `person.updated`

Use `*` for all events or `booking.*` for one group.

Removing a booking sends `booking.deleted`; a cancellation sends `booking.cancelled` (changelog, 2019-11-26). Subscribe to both if you track bookings that go away.

The [examples page](https://developer.makeplans.com/examples/webhooks/) prints one full request, for `booking.confirmed`, with `Content-Type: application/json; charset=utf-8` and `User-Agent: MakePlans API`. Its `performed_by` is `{"user": {"id": ..., "name": ...}}`, and its `X-MakePlans-Signature` is the placeholder `sha256=foobar`, so it isn't a test vector.

## Delivery

- MakePlans retries after **any 4xx or 5xx** response, "as they may be caused by temporary issues on the receiving end". The maximum is **20 retries**. The [changelog](https://developer.makeplans.com/changelog/)'s 2021-05-31 entry says retries were cut from 20 to 5, so the docs disagree. No retry interval is published.
- The timeout is **10 seconds**.
- A **`410 Gone`** response isn't retried. It deactivates the webhook.
- Dedupe on `idempotency_id`.

## Other Authentication

Besides the signature, you can put HTTP Basic Auth credentials or a secret query parameter in the webhook URL.
