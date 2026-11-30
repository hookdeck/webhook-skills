# Svix Webhooks Overview

## What Are Svix Webhooks?

[Svix](https://www.svix.com/) is webhook-sending infrastructure. Many services
("powered by Svix") use it to deliver their outbound webhooks. A webhook is a
`POST` request Svix sends to your endpoint when an event occurs in the upstream
service. Every request is signed so you can verify it is authentic and was not
tampered with or replayed.

Svix implements the [Standard Webhooks](https://www.standardwebhooks.com/) spec.
The verification scheme in this skill therefore applies to **any** sender that
delivers via Svix or Standard Webhooks — the headers and signature format are the
same across senders.

## Event Types and Payloads

Svix transports whatever payload the upstream service defines. There is **no
Svix event catalog**, and Svix doesn't add the event type to the body: the
sender names its events, shapes the payload and decides where the type goes.
Svix's docs say most senders use a top-level key called `type`, `event_type`
or `eventType`.

- Look up the event types in your sender's docs or the App Portal's Event Catalog.
- Route on the key your sender uses, and keep a branch for unknown types that
  still returns a `2xx`.
- The App Portal's **Testing** tab sends example events so you can see the real shape.

## Svix Operational Webhooks

Svix itself sends [Operational Webhooks](https://docs.svix.com/incoming-webhooks)
to Svix account holders, the senders, about their Svix environment. They don't
reach a sender's customers. Their types are listed in the
[Webhook section of Svix's API reference](https://api.svix.com/docs#tag/Webhook), for example:

| Event | Triggered When |
|-------|----------------|
| `endpoint.disabled` | An endpoint is disabled after continuous failures, or through the API |
| `endpoint.created` / `endpoint.updated` / `endpoint.deleted` | An endpoint changes |
| `message.attempt.exhausted` | All delivery attempts for a message have failed |
| `message.attempt.failing` | A message has failed four times |
| `message.attempt.recovered` | A message succeeds after an earlier failure notice |
| `background_task.finished` | A background task finished |

## Delivery Expectations

- Return a `2xx` (200–299) response within 30 seconds to acknowledge receipt. Any other status, `3xx` redirects included, is a failure.
- Failures are retried with exponential backoff: immediately, then after 5 seconds, 5 minutes, 30 minutes, 2 hours, 5 hours, 10 hours and 10 hours more.
- After the last attempt the message is marked failed; an endpoint whose attempts all fail for 5 days is disabled. Recover failed messages from the App Portal.
- Use the `svix-id` header as an idempotency key — Svix delivers at least once, and retries keep the same id.
- Order is best effort: messages are delivered independently.

## Full Event Reference

Events are defined by the upstream sender. For the receiving-side scheme, see the
[Svix receiving documentation](https://docs.svix.com/receiving/introduction) and the
[retry schedule](https://docs.svix.com/retries).
