# Telnyx Webhooks Overview

## What Are Telnyx Webhooks?

Telnyx sends webhooks to notify your application about events across its products —
messaging (SMS/MMS), voice / Call Control, Verify, number orders, and more. When an event
occurs, Telnyx makes an HTTP `POST` to the webhook URL you configured, with a JSON body
describing the event.

This skill focuses on **messaging webhooks**. Telnyx products that document Ed25519 signing
(messaging, Voice API, fax) share the scheme described in [verification.md](verification.md)
and the account public key; only the `event_type` values and `payload` shape differ.

Telnyx has two webhook API versions, configured per messaging profile / connection:

- **v2 (recommended, signed)** — every request carries an Ed25519 signature in the
  `telnyx-signature-ed25519` and `telnyx-timestamp` headers. This skill targets v2.
- **v1 (legacy)** — an older payload format signed with HMAC-SHA256 in the
  `X-Telnyx-Signature` header. This skill doesn't verify it; use v2 for new integrations.

## Common Event Types (Messaging)

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `message.received` | An inbound SMS/MMS arrives on one of your Telnyx numbers | Auto-replies, support routing, keyword handling (STOP/HELP) |
| `message.sent` | An outbound message is accepted by the carrier | Mark message as sent, start delivery tracking |
| `message.finalized` | A message reaches a terminal delivery state | Update status to delivered/failed, retry or alert on failure |

> Other Telnyx products emit their own event types over the same signed transport — for
> example Call Control emits `call.initiated`, `call.answered`, `call.hangup`, etc. Verify
> the exact event names for those products in the Telnyx docs.

## Event Payload Structure

Every Telnyx webhook is wrapped in a `data` envelope:

```json
{
  "data": {
    "record_type": "event",
    "event_type": "message.finalized",
    "id": "2c60c1c6-1234-4b6a-9f3f-abcdef012345",
    "occurred_at": "2024-02-02T22:25:27.521Z",
    "payload": {
      "id": "40385f64-1234-4b0e-8c1f-0123456789ab",
      "record_type": "message",
      "direction": "outbound",
      "from": { "phone_number": "+13125550001", "carrier": "Telnyx" },
      "to": [
        { "phone_number": "+13125550002", "status": "delivered", "carrier": "Verizon" }
      ],
      "text": "Hello from Telnyx",
      "type": "SMS",
      "completed_at": "2024-02-02T22:25:28.000Z"
    }
  },
  "meta": {
    "attempt": 1,
    "delivered_to": "https://example.com/webhooks/telnyx"
  }
}
```

Key fields:

- `data.event_type` — the event name you switch on (e.g. `message.sent`).
- `data.id` — unique event ID. Use it for **idempotency** (Telnyx retries and replays deliver
  the same event more than once).
- `data.occurred_at` — ISO 8601 timestamp of when the event occurred.
- `data.payload` — the resource that changed (the message object for messaging events).
- `meta.attempt` — which delivery attempt this is (1 for the first).

## Delivery, Timeouts & Retries

- Messaging endpoints must return a **2xx within 2 seconds** (API v2) or the attempt fails.
- Telnyx makes up to 3 attempts per URL with exponential backoff, then tries the configured
  **failover URL**. Telnyx's pages disagree on the total (6 on the webhooks page, 4 on the
  receive-message tutorial).
- Voice API retries `408`, `429` and `5xx` responses and not other `4xx`; its timeout is set per
  connection with `webhook_timeout_secs`.
- Because of retries, always process events **idempotently** using `data.id`.

## Full Event Reference

For the complete list of events and payload fields, see
[Telnyx: Receiving webhooks](https://developers.telnyx.com/docs/messaging/messages/receiving-webhooks).
