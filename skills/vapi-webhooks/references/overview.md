# Vapi Webhooks Overview

## What Is the Server URL?

**Vapi** is a voice-AI agent platform. Its outbound webhook endpoint is called
the **Server URL**. When something happens on a call, chat, or session, Vapi
POSTs a JSON message to your Server URL. Unlike most webhook products, the Server
URL is **bidirectional**: for a handful of message types Vapi *waits on your JSON
response* and uses it to drive the live call (pick an assistant, return tool
results, choose a transfer destination, supply knowledge-base documents).

## The Envelope

Every POST body wraps the event in a `message` object. **The event type is nested
at `message.type`** — there is no top-level `type` field.

```json
{
  "message": {
    "type": "status-update",
    "status": "in-progress",
    "call": { "id": "8f8...", "orgId": "..." },
    "phoneNumber": { "id": "...", "number": "+1..." },
    "assistant": { "id": "..." },
    "customer": { "number": "+1..." },
    "timestamp": 1712345678000,
    "artifact": { "messages": [], "recordingUrl": null, "transcript": "" }
  }
}
```

Common fields across most messages:

| Field | Description |
|-------|-------------|
| `message.type` | The server-message type — dispatch on this |
| `message.call` | The Call object the event relates to (`call.id` ties messages to a call) |
| `message.phoneNumber` | The phone number involved (for phone calls) |
| `message.assistant` | The assistant handling the call |
| `message.customer` | The other party |
| `message.timestamp` | Unix milliseconds when Vapi created the message (unchanged on retries) |
| `message.artifact` | Recording URL, transcript, and message history (as they become available) |

> Field availability varies by message type and configuration — treat
> type-specific fields defensively. Trust the
> [Server Events reference](https://docs.vapi.ai/server-url/events) for the
> authoritative envelope and catalog.

## Message Types

### Request/response types: a JSON body is REQUIRED

Vapi uses your reply to these five to steer the call. A bare `200` (or the wrong
shape) breaks the call.

| `message.type` | Fires When | You Respond With |
|----------------|------------|------------------|
| `assistant-request` | An inbound call's number has no assistant configured | `{ "assistantId" }`, transient `{ "assistant" }`, `{ "squadId" }`, `{ "squad" }`, `{ "destination" }`, or `{ "error" }` |
| `tool-calls` | The assistant invoked a function/tool | `{ "results": [ { "name", "toolCallId", "result" } ] }` |
| `transfer-destination-request` | A `transferCall` tool ran without a destination | `{ "destination": {…}, "message": {…} }`, or `{ "error" }` to refuse |
| `knowledge-base-request` | The assistant uses a `custom-knowledge-base` | `{ "documents": [ { "content", "similarity", "uuid" } ] }` |
| `handoff-destination-request` | The model wants a handoff but the destination is unknown | `{ "destination": { "type": "assistant", … } }` |

**`assistant-request` has a fixed 7.5-second end-to-end limit**, and Vapi never
retries it. The telephony provider caps call setup at 15 seconds and Vapi reserves
about 7.5 for its own setup; `timeoutSeconds` doesn't change it. Vapi suggests
hosting the handler close to `us-west-2` and aiming for under about 6 seconds.
Every other type gets the server's `timeoutSeconds`, 20 seconds by default.

### Informational types: a bare `200` is enough

Any `2xx` acknowledges them, and Vapi ignores the body:

`status-update`, `end-of-call-report`, `hang`, `conversation-update`,
`transcript`, `speech-update`, `model-output`, `transfer-update`,
`user-interrupted`, `language-change-detected`, `phone-call-control`, and the
`chat.created` / `chat.deleted` / `session.created` / `session.updated` /
`session.deleted` / `call.deleted` / `call.delete.failed` /
`call.artifact.upload` messages.

> `end-of-call-report` is the one to persist: it carries the transcript,
> recording links, costs, ended reason and structured outputs. By default it's
> sent once and not retried, so save it when it arrives. Its presigned recording
> links expire at `presignedUrlsExpiresAt`.

## Dedicated URLs (not the main Server URL)

Two message types are delivered to *separate* configured URLs, not your main
Server URL, and one does not use JSON at all:

- `voice-request` → `assistant.voice.server.url`; reply with **raw 1-channel
  16-bit PCM audio** at the requested sample rate, not JSON.
- `call.endpointing.request` → the smart-endpointing plan's `server.url`; reply
  with `{ "timeoutSeconds": <number> }`.

Handle these only if you configure those URLs; they are out of scope for the main
handler.

## Server URL Priority

Only one URL receives a given event: the highest-priority server URL set for it.

**Function tool > Assistant > Phone Number > Organization.**

The end-of-call report goes to the assistant's URL, else the phone number's, else
the org's. For a squad call, one report goes to the URL of the assistant active
when the call ends.

Each level can carry its own `credentialId` (auth). See
[setup.md](setup.md).

## Idempotency

Vapi doesn't retry by default. With a `backoffPlan`, a retry can deliver the same
message again, identical to the first attempt. For `end-of-call-report` (one per
call), Vapi's advice is to skip a `message.call.id` you've already saved. Other
types such as `status-update`, `transcript` and `conversation-update` repeat within
a call, so `call.id` alone would drop real messages: make those handlers idempotent
instead. Don't rely on message order either. See
[webhook-handler-patterns / idempotency](https://github.com/hookdeck/webhook-skills/blob/main/skills/webhook-handler-patterns/references/idempotency.md).

## Full Documentation

- [Server URL](https://docs.vapi.ai/server-url)
- [Server Events (authoritative envelope + catalog)](https://docs.vapi.ai/server-url/events)
- [Server Authentication](https://docs.vapi.ai/server-url/server-authentication)
- [End-of-call report](https://docs.vapi.ai/server-url/end-of-call-report)
