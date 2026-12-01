# Zoom Webhooks Overview

## What Are Zoom Webhooks?

Zoom webhooks notify your application in real time when events happen on your
Zoom account — meetings starting and ending, participants joining or leaving,
cloud recordings completing, and more. Instead of polling the Zoom API, you
register an event notification endpoint on a Zoom App (in the
[Zoom App Marketplace](https://marketplace.zoom.us/)) and Zoom sends an
HTTP `POST` to your URL each time a subscribed event fires.

Every request is signed with HMAC-SHA256 so you can verify it genuinely came
from Zoom before acting on it. See [verification.md](verification.md).

## The URL Validation Handshake

When you click **Validate** on a new or changed endpoint URL, and again every 72
hours, Zoom sends an `endpoint.url_validation` event. Your endpoint must respond
within 3 seconds with a 200 or 204 and a JSON body proving you hold the Secret Token:

```json
{
  "plainToken": "<the plainToken Zoom sent>",
  "encryptedToken": "<HMAC-SHA256(plainToken, secretToken) as hex>"
}
```

If your endpoint does not answer this challenge correctly, Zoom won't let you
save the subscription, and after six failed revalidations in a row it stops
sending events and disables the subscription. Handle it in the same route as your event handling — see the
examples.

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `endpoint.url_validation` | Zoom validates your endpoint URL (on Validate and every 72 hours) | Must be answered to save the subscription and keep it enabled |
| `meeting.started` | A meeting starts | Start recording bots, notify teams, begin tracking |
| `meeting.ended` | A meeting ends | Trigger follow-ups, calculate duration, close sessions |
| `meeting.participant_joined` | A participant joins a meeting | Attendance tracking, greetings, presence updates |
| `meeting.participant_left` | A participant leaves a meeting | Attendance tracking, drop-off analytics |
| `recording.completed` | A cloud recording finishes processing | Download recordings, transcribe, publish, notify |

## Event Payload Structure

Zoom event payloads share a common envelope:

```json
{
  "event": "meeting.started",
  "event_ts": 1626230691572,
  "payload": {
    "account_id": "Wk9PTV9BQ0NPVU5UX0lE",
    "object": {
      "id": "1234567890",
      "uuid": "Wk9PTV9NRUVUSU5HX0lE",
      "host_id": "Wk9PTV9VU0VSX0lE",
      "topic": "My Meeting",
      "type": 8,
      "start_time": "2021-07-13T21:44:51Z",
      "timezone": "America/Los_Angeles",
      "duration": 60
    }
  }
}
```

- `event` — the event type string (e.g. `meeting.started`).
- `event_ts` — when the event occurred (milliseconds).
- `payload.account_id` — the Zoom account the event belongs to.
- `payload.object` — the event-specific object (a meeting, participant, or recording).

The `endpoint.url_validation` payload is different — it contains
`payload.plainToken` instead of `payload.object`.

## Full Event Reference

For the complete list of events, see
[Zoom's webhook documentation](https://developers.zoom.us/docs/api/webhooks/).
