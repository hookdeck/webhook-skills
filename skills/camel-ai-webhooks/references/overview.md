# camelAI Webhooks Overview

## What Are camelAI Webhooks?

[camelAI](https://camelai.com) is a platform whose hosted agent runtime is **camelRun**. camelRun webhooks push events about agent runs, human input requests, memory consolidation and voice calls to an HTTPS endpoint you register. Deliveries are signed with an `X-CamelRun-Signature` HMAC-SHA256 hex header and dispatched asynchronously through a Cloudflare Queue. (This is unrelated to CAMEL-AI.org, the open-source multi-agent framework.)

This document describes camelRun **v2**, the current scheme. For what changed from v1 and how to migrate a handler, see [verification.md](verification.md#camelrun-v1-legacy).

## Event Types

camelAI documents ten event types.

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `run.completed` | An agent run finished (`status: "completed"`) | Collect results, notify users |
| `run.failed` | An agent run failed (`status: "failed"`, includes `error`) | Alerting, retries |
| `run.cancelled` | An agent run was aborted or cancelled | Release held resources, close records |
| `run.input_required` | A run paused waiting for human approval, question, or MCP elicitation | Route a question to a person, unblock the run |
| `agent.dream_completed` | A memory consolidation pass finished writing `/workspace/MEMORY.md` | Audit or snapshot agent memory |
| `voice.session.started` | A managed voice call started | Open a call record |
| `voice.utterance` | A voice call recorded a speaker utterance | Live transcripts |
| `voice.agent.replied` | A voice call agent tool call completed | Trace agent turns in a call |
| `voice.session.ended` | A managed voice call ended | Close a call record |
| `usage.recorded` | Usage was recorded for a metered voice call or model call | Metering and cost tracking |

Subscribe by passing `events` when you register the endpoint; omit it or pass `["*"]` to receive all events.

### Deprecated in v2 (as of 2026-12-14)

These were documented under camelRun v1 and are **absent from camelAI's current webhooks documentation**. They are listed so an older handler is recognisable; do not build new handlers against them, and expect a v2 endpoint never to receive them.

| Deprecated event | Notes |
|------------------|-------|
| `run.started` | No v2 equivalent documented — v2 lists terminal run states only |
| `input.requested` | No v2 equivalent documented; `run.input_required` covers the same situation |
| `input.resolved` | No v2 equivalent documented |
| `voice.session.error` | No v2 equivalent documented |
| `voice.speech.started` | No v2 equivalent documented; v2's voice events are `voice.utterance` and `voice.agent.replied` |
| `voice.speech.ended` | No v2 equivalent documented; v2's voice events are `voice.utterance` and `voice.agent.replied` |
| `billing.balance.low` | Not in the v2 event list |
| `billing.balance.depleted` | Not in the v2 event list |
| `end_user.balance.low` | Not in the v2 event list |
| `end_user.allowance.low` | Not in the v2 event list |
| `end_user.credit.exhausted` | Not in the v2 event list |
| `end_user.credit.granted` | Not in the v2 event list |
| `end_user.credit.refunded` | Not in the v2 event list |
| `end_user.credit.adjusted` | Not in the v2 event list |

camelAI documents no replacement mapping for these, so the "no v2 equivalent" notes describe what the current event list contains, not a migration path camelAI has stated. If you depended on the billing or end-user credit events, check with camelAI rather than assuming another event now carries that signal — camelRun has a usage/spend API surface, but whether it can substitute for these webhooks is not something the webhooks page settles.

Note that `run.completed`, `run.failed`, `usage.recorded`, `voice.session.started`, `voice.session.ended` and `voice.utterance` span both versions — they kept their names through the rewrite, so their presence in a handler is not by itself a sign it is on v1. The signing scheme is what tells the versions apart.

## Event Payload Structure

Every event is a JSON envelope:

```json
{
  "id": "evt_...",
  "type": "run.completed",
  "tenantId": "tnt_...",
  "createdAt": 1763760000000,
  "data": {
    "agentId": "agt_...",
    "agentKey": "support-42",
    "runId": "run_...",
    "text": "...",
    "output": null,
    "usage": { "inputTokens": 412, "outputTokens": 98, "costUsd": 0.001804, "vmMs": 0 },
    "filesChanged": []
  }
}
```

- `id` (`evt_...`) also appears as the `X-CamelRun-Delivery` header and stays the same across retries.
- `type` is one of the event types above, and is repeated in the `X-CamelRun-Event` header.
- `tenantId` (`tnt_...`) identifies the tenant the event belongs to.
- `createdAt` is Unix **milliseconds**. (v1's `created` was seconds — a handler that treats this as seconds will date every event to 1970.)
- `data` holds the event-specific fields. The shape above is the one camelAI documents, for a run event; voice and usage events carry different fields, which camelAI does not enumerate per event type.

## Delivery Behavior

- At least once. Return any `2xx` quickly and process heavy work asynchronously.
- Deliveries go through a Cloudflare Queue. Responses of `5xx`, **and network-layer failures**, are retried by the queue consumer — up to 3 retries by default.
- A `4xx` is not documented as retried, so don't return one to request a redelivery.
- Retries can reorder events. Order by `createdAt` and dedupe by `id`.

## Full Event Reference

For the complete list of events and payloads, see [camelAI's webhook documentation](https://camelai.com/docs/camelrun/webhooks). A machine-readable copy of that page is published at [webhooks.md](https://camelai.com/docs/camelrun/webhooks.md).
