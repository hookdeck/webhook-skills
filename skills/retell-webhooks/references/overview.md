# Retell AI Webhooks Overview

## What Are Retell AI Webhooks?

Retell AI uses webhooks to notify your application about the lifecycle of voice
calls and chat sessions handled by your agents. Instead of polling the Retell
API, your endpoint receives an HTTP `POST` the moment an event occurs — a call
starts, ends, or finishes post-call analysis.

Webhooks can be configured **account-level** (dashboard Webhooks tab, applies to
every agent) or **agent-level** (the `webhook_url` field on an agent, which
overrides the account-level URL for that agent). See
[setup.md](setup.md) for configuration.

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `call_started` | A call begins | Track live calls, update dashboards |
| `call_ended` | A call ends, transfers or errors (no `call_analysis`) | Persist call record, trigger follow-ups |
| `call_analyzed` | Post-call analysis completes | Store transcript, sentiment, summary, recording URL |
| `transcript_updated` | Each turn, plus a final update at the end (opt-in) | Live captions, real-time monitoring |
| `transfer_started` | A transfer is initiated (opt-in) | Log routing, notify downstream agents |
| `transfer_bridged` | A transfer bridges successfully (opt-in) | Update call state |
| `transfer_cancelled` | A transfer is cancelled or fails to connect (opt-in) | Revert routing state |
| `transfer_ended` | The transfer leg ends; carries updated `call_cost` on Retell telephony (opt-in) | Reconcile call legs |
| `chat_started` | A chat session begins | Track chat sessions |
| `chat_ended` | A chat session ends | Persist chat record |
| `chat_analyzed` | Post-chat analysis completes | Store chat summary, sentiment |

## Event Payload Structure

Call and transfer events share this shape: an `event` field plus a `call` object,
the same object the Get Call API returns. This is Retell's documented
`call_analyzed` example (phone numbers replaced; `[ ... ]` is Retell's own
elision):

```json
{
  "event": "call_analyzed",
  "call": {
    "call_type": "phone_call",
    "from_number": "+15555550100",
    "to_number": "+15555550101",
    "direction": "inbound",
    "call_id": "Jabr9TXYYJHfvl6Syypi88rdAHYHmcq6",
    "agent_id": "oBeDLoLOeuAbiuaMFXRtDOLriTJ5tSxD",
    "call_status": "ended",
    "metadata": {},
    "retell_llm_dynamic_variables": {
      "customer_name": "John Doe"
    },
    "start_timestamp": 1714608475945,
    "end_timestamp": 1714608491736,
    "disconnection_reason": "user_hangup",
    "transcript": "...",
    "transcript_object": [ ... ],
    "transcript_with_tool_calls": [ ... ],
    "call_analysis": {
      "call_summary": "The agent called the user to ask about their purchase inquiry. The user agreed to book an appointment next Monday at 10am.",
      "in_voicemail": false,
      "user_sentiment": "Positive",
      "call_successful": true,
      "custom_analysis_data": {
        "appointment_booked": true
      }
    }
  }
}
```

- `call_ended` carries every call field except `call_analysis`.
- `transcript_updated` events also include `transcript_with_tool_calls`.
- Transfer events (`transfer_*`) add top-level `transfer_destination` and, when
  available, `transfer_option`.
- Chat events (`chat_*`) carry the chat object from the Get Chat API. Retell
  prints no chat event example, so read `chat_id` defensively.

## Which Events Fire When

- `call_started` fires as soon as the call connects. Calls that never connect
  (dial failed, no answer, busy) skip it but still send `call_ended` and
  `call_analyzed`.
- `call_ended` fires when the audio stream is done — but analysis may not be
  ready yet.
- `call_analyzed` fires later, once Retell finishes post-call analysis
  (transcript, summary, sentiment). Use this event if you need the analysis.

## Retries & Idempotency

If your endpoint doesn't return a `2xx` status within **10 seconds** (an agent's
`webhook_timeout_ms` changes this), Retell retries the delivery **up to 3 times**.
Retell triggers a call's webhooks in order but doesn't wait for one to succeed, so
a retried `call_started` can arrive after `call_ended`. Deduplicate as Retell
recommends:

- Lifecycle events (`call_*`, `chat_*`): `event` + `call_id` (or `chat_id`).
- Transfer events: a call can hold several transfers, so add `start_timestamp`
  and, if needed, `transfer_destination`, and keep the handler idempotent.
- `transcript_updated`: fires many times per call; keep the latest payload.

Return `2xx` quickly (Retell expects no response body) and defer heavy work to a
queue.

## Other Retell Webhooks

- **Inbound call and SMS webhook**: set per phone number. Retell sends
  `call_inbound` or `chat_inbound` and reads a JSON reply under `call_inbound` or
  `chat_inbound` (override agent, dynamic variables, metadata, `reject: true`).
  The call keeps ringing until the reply arrives. Three attempts in all.
- **Alert rules**: `alert_triggered` and `alert_resolved`, signed the same way,
  sent once and never retried.

## Full Event Reference

For the complete list of events and payload fields, see
[Retell's webhook documentation](https://docs.retellai.com/features/webhook-overview).
