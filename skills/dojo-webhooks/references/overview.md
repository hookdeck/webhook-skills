# Dojo Webhooks Overview

## What Are Dojo Webhooks?

[Dojo](https://dojo.tech) is a UK card payments provider (online payments and card terminals). Dojo webhooks notify your server when a payment intent or a terminal session changes: Dojo sends a `POST` with a JSON body to the URL of each webhook subscription, signed with the subscription's secret in the `dojo-signature` header.

You subscribe a URL to a list of events, either in the [Developer Portal](https://developer.dojo.tech) or with the Webhooks API (`POST /webhooks`). `GET /webhooks/events` lists every event your account can subscribe to.

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `payment_intent.status_updated` | A payment intent changes status | Mark orders paid, refunded or canceled (Dojo's recommended subscription) |
| `payment_intent.created` | A payment intent is created | Record new checkouts |
| `payment_intent.send-receipt` | A receipt should be sent (note the hyphen) | Email the customer a receipt |
| `terminal_session.created` | A terminal session is initiated | Track in-person payments |
| `terminal_session.status_updated` | A terminal session moves to a new state (`data.state`, e.g. `Authorized`, `Captured`, `Canceled`, `Expired`, `Declined`) | Update the till / POS |
| `terminal_session.signature_verification_required` | The cardholder must verify their signature | Prompt staff to check the signature |
| `terminal_session.notification` | The terminal shows a prompt to the cardholder (`data.state`, e.g. `InsertCard`, `RemoveCard`) | Mirror terminal prompts in your UI |

`payment_intent.*` statuses (`data.paymentStatus`): `Created`, `Authorized`, `Captured`, `Reversed`, `Refunded`, `Canceled`. `data.captureMode` is `Auto` or `Manual`.

## Event Payload Structure

Payment intent event (the body Dojo's docs sign in their worked example):

```json
{
  "id": "evt_hnnHxIKR_Uy6bhZCusCltw",
  "event": "payment_intent.created",
  "accountId": "acc_test",
  "createdAt": "2022-02-01T13:07:41.8667859Z",
  "data": {
    "paymentIntentId": "pi_vpwd4ooAPEqyNAQe4z89WQ",
    "paymentStatus": "Created",
    "captureMode": "Auto"
  }
}
```

Terminal session event:

```json
{
  "id": "evt_hnnHxIKR_Uy6bhZCusCltw",
  "event": "terminal_session.status_updated",
  "accountId": "acc_example",
  "createdAt": "2026-06-08T13:07:41.8667859Z",
  "data": {
    "terminalSessionId": "ts_vpwd4ooAPEqyNAQe4z89WQ",
    "state": "Authorized",
    "terminalId": "tm_9b2c1d9b2c1d",
    "sessionType": "Payment",
    "paymentIntentId": "pi_vpwd4ooAPEqyNAQe4z89WQ",
    "paymentDetails": { "cardScheme": "Visa", "maskedPan": "476173******0119", "authCode": "123456" }
  }
}
```

| Field | Meaning |
|-------|---------|
| `id` | Unique event id: use it to deduplicate retries |
| `event` | Event type: dispatch on it |
| `accountId` | Your Dojo account |
| `createdAt` | ISO 8601 UTC time the event was created |
| `data` | Event data: `paymentIntentId`/`paymentStatus`/`captureMode` for payment intents; `terminalSessionId`/`state`/`terminalId`/... for terminal sessions |

`paymentDetails` is only filled once card data is available, so it can be missing on early terminal events.

## Delivery and Retries

- Any **2xx** response confirms delivery
- A **4xx or 5xx** response is retried **up to 12 times** with exponential backoff. Return 2xx quickly and deduplicate on `id`
- Terminal session events are delivered **in order** per `data.terminalSessionId`

## Full Event Reference

For the complete list of events and payloads, see [Dojo's webhooks documentation](https://docs.dojo.tech/development-resources/webhooks).
