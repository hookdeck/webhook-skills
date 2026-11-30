# Statsig Webhooks Overview

## What Are Statsig Webhooks?

Statsig's **Event Webhook** (surfaced in the dashboard as the **Generic
Webhook** integration) delivers a stream of Statsig activity to an HTTPS
endpoint you control. Depending on how you configure **Event Filtering**, you
receive:

- **Exposures** — events emitted when a user is exposed to a feature gate,
  experiment, or dynamic config.
- **Config Changes** — notifications when a feature gate, experiment, dynamic
  config, or other entity is created or updated.

You configure a single **destination URL** under **Project Settings →
Integrations → Generic Webhook**. Statsig POSTs signed JSON to that URL.

## Request Flow

1. You add the Generic Webhook integration in Project Settings and enter your
   destination URL.
2. You choose which activity to receive with **Event Filtering** (Exposures,
   Config Changes, or both).
3. Statsig POSTs signed JSON **batches** to your endpoint.
4. Every request is signed with HMAC-SHA256. Verify the signature on every
   request before processing the body. See
   [verification.md](verification.md).

## Payload Shapes

Statsig delivers events in **batches**, and the top-level shape depends on the
subscription:

### Exposures — top-level JSON array

Exposure `eventName` values are the fixed strings `statsig::gate_exposure`,
`statsig::config_exposure`, and `statsig::experiment_exposure`; the specific
gate/config/experiment name lives in `metadata`.

Statsig's gate exposure example (one element of the array; `user` and
`statsigMetadata` are elided in the docs):

```json
{
  "eventName": "statsig::gate_exposure",
  "user": { ... },
  "userID": "a_user",
  "timestamp": "1655231253265",
  "statsigMetadata": { ... },
  "value": "",
  "metadata": {
    "gate": "a_gate",
    "gateValue": "false",
    "ruleID": "default",
    "reason": "Network",
    "time": "1655231249644"
  },
  "timeUUID": "8d7c1040-ec11-11ec-g123-abe2c32fcf46",
  "unitID": "userID"
}
```

The same array also carries custom events logged through the SDKs or HTTP API,
under the name they were logged with (for example `page_view`).

### Config Changes — `{ "data": [...] }` envelope

Statsig documents the envelope as `{"data": [<config-change>, <config-change>]}`,
with one or more changes per request. Its gate change example:

```json
{
  "data": [
    {
      "user": {
        "name": "Test User",
        "email": "user1@example.com"
      },
      "timestamp": 1709660061095,
      "eventName": "statsig::config_change",
      "metadata": {
        "type": "Gate",
        "name": "layout_v2",
        "description": "Description: Change default page layout",
        "action": "created"
      }
    }
  ]
}
```

Normalize both shapes with:

```javascript
const items = Array.isArray(payload) ? payload : (payload.data || []);
```

## Config-Change Metadata

Config-change items carry a `metadata` object:

| Field | Description |
|-------|-------------|
| `type` | The entity type, e.g. `"Gate"`, `"Experiment"` |
| `name` | The name of the changed entity |
| `description` | Human-readable description of the change |
| `action` | What happened, e.g. `"created"`, `"updated"` |

Statsig doesn't list every config change type; it suggests logging deliveries
to see the full range. Its signature example carries `environment` and no
`action`, so don't assume every change has `action`.

## Response Requirements

Return a `2xx` response quickly. If your handler has slow downstream work,
acknowledge with `200` immediately and process the batch asynchronously (queue,
background worker, etc.).

## Retry Behavior

Statsig does **not** document its webhook retry behavior. Design handlers to
be **idempotent** in case the same event arrives more than once. Runtime events
(exposures and custom events) carry `timeUUID`, documented as a UUID for the
event, so deduplicate those on it. Config changes carry no ID: two changes can
share a millisecond `timestamp`, so make their handling idempotent (for example
re-read the config's current state) rather than keying on the timestamp.

## Reference

- [Event Webhook documentation](https://docs.statsig.com/integrations/event_webhook)
- [Webhook signature](https://docs.statsig.com/integrations/event_webhook#webhook-signature)
