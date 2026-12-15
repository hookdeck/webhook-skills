# Mixmax Webhooks Overview

## What Are Mixmax Webhooks?

Mixmax is a sales engagement platform for Gmail. Its webhooks come from two places:

- **Rules.** A rule has a trigger (an event such as `message:received` or `call:completed`, a schedule, an inbound webhook or a Salesforce date), an optional filter and actions. The **Post to webhook** action (`postToWebhook`) sends the event to your HTTPS endpoint as a JSON `POST`.
- **The call recording webhook.** `call:recording-available` is set up by workspace admins under **Admin center > API keys**, not as a rule (limited beta).

Both are signed the same way when the webhook has a signing secret (see [verification.md](verification.md)).

## Common Event Types

The body's `eventName` field names the event. Dispatch on it.

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `call:recording-available` | A recorded Mixmax Dialer call's recording is ready (beta) | Download audio from `recordingUrl` |
| `call:started` | A call is dialed with the Mixmax Dialer | Log call activity in a CRM |
| `call:completed` | A Mixmax Dialer call ends and is logged | Update call outcomes, match to the recording by `callId` |
| `message:sent` | You send an email | Sync sent mail to a CRM |
| `message:received` | An email is received (bounces arrive as this event with `bouncedRecipientEmails`) | Route support email, detect bounces |
| `opened` | A recipient opens a tracked email | Engagement scoring |
| `clicked` | A recipient clicks a tracked link | Lead alerts |
| `replied` | A recipient replies | Stop outreach, notify the owner |
| `meetinginvites:confirmed` | A guest books a time from a meeting invite | Create the meeting in your system |
| `sequencerecipients:added` / `sequencerecipients:exited` | A recipient joins or leaves a sequence | Sync sequence status |
| `unsubscribe:created` | A recipient clicks an unsubscribe link | Update suppression lists |

Other rule events include `downloaded`, `meetinginvites:canceled`, `poll:voted`, `qa:submit`, `reminder:triggered`, `mixmaxtasks:created` and `mixmaxtasks:completed`. The examples handle `call:recording-available`, `call:started`, `call:completed`, `message:received` and `opened`, and log the rest.

## Event Payload Structure

There is no common envelope: each event has its own fields, plus `eventName`. If the action uses `transforms` or a custom payload, Mixmax sends that body instead and does **not** add `eventName`.

`call:recording-available`:

```json
{
  "eventName": "call:recording-available",
  "eventId": "65f000000000000000000001:recording-available",
  "callId": "65f000000000000000000001",
  "userId": "65f000000000000000000002",
  "workspaceId": "65f000000000000000000003",
  "recordingStartedAt": "2026-10-08T14:03:11.000Z",
  "recordingDurationSeconds": 184,
  "occurredAt": "2026-10-08T14:06:20.412Z",
  "recordingUrl": "https://api.mixmax.com/v1/calls/65f000000000000000000001/recording"
}
```

`call:completed` (`call:started` has the same shape without `completedAt`):

```json
{
  "eventName": "call:completed",
  "callId": "65f000000000000000000001",
  "userId": "65f000000000000000000002",
  "created": 1791468184512,
  "fromPhoneNumber": { "phoneNumber": "+15555550100", "friendlyName": "(555) 555-0100" },
  "phoneNumber": "+15555550123",
  "email": "contact@example.com",
  "fullName": "Example Contact",
  "startedAt": "2026-10-08T14:03:05.000Z",
  "completedAt": "2026-10-08T14:06:15.000Z"
}
```

Email events such as `message:received` carry `userId`, `to`, `cc`, `bcc`, `from`, `subject`, `sent`, `id`, `threadId` and `plaintextBody`. Tracking events such as `opened` carry `message`, `messageId`, `recipientEmail`, `recipientName`, `userAgent` and `timestamp`.

The **Send test event** delivery for the call recording webhook has `"test": true` and placeholder ids. Acknowledge it with `2xx` and don't process it.

## Delivery and Duplicates

- Respond `2xx` within 30 seconds; process asynchronously if needed.
- A `404` pauses the rule immediately. Other failures are retried about every 5 minutes (up to 12 attempts), then the rule is paused.
- Delivery is at least once and unordered. `call:recording-available` often arrives before `call:completed`.
- Deduplicate on `eventId` for `call:recording-available`, and on `callId` + `eventName` for `call:started` / `call:completed`. Never on `X-Mixmax-Webhook-Id`, which changes on every attempt.

## Full Event Reference

- [Rules and webhooks](https://developer.mixmax.com/reference/rules-and-webhooks-guide)
- [Create a rule (triggers and events)](https://developer.mixmax.com/reference/rules-1)
- [call:recording-available](https://developer.mixmax.com/reference/callrecordingavailablewebhook), [call:started](https://developer.mixmax.com/reference/callstartedwebhook), [call:completed](https://developer.mixmax.com/reference/callcompletedwebhook)
- [Mixmax Webhook event structure](https://success.mixmax.com/en/articles/8066486-mixmax-webhook-event-structure)
