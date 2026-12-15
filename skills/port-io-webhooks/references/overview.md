# Port (port.io) Webhooks Overview

## What Are Port Webhooks?

Port is an internal developer portal. Its **self-service actions** (forms a developer runs, such as "scaffold a microservice") and **automations** (logic that runs when catalog entities or action runs change) each have a backend. With the **Webhook** backend, Port sends an HTTP request to your URL for every invocation, signed with `x-port-signature` and `x-port-timestamp`.

Port now labels actions and automations as legacy components and recommends Workflows for new work; existing actions and automations remain supported, and the signature verification docs cover them. The Workflows webhook node docs don't describe these signature headers, so check for them before relying on this skill there.

## What Does the Payload Look Like?

There is no fixed schema. Each backend has a **payload mapping**: a JSON object whose values (and keys) can be jq expressions in `{{ }}`, evaluated against the **trigger data** that Port builds for each execution. The examples in this skill expect one of these two mappings.

### Self-service actions (Port's default body)

```json
{
  "{{ spreadValue() }}": "{{ .inputs }}",
  "port_context": {
    "runId": "{{ .run.id }}",
    "action": "{{ .action.identifier }}"
  }
}
```

Produces, for example:

```json
{
  "service_name": "payments-api",
  "language": "Python",
  "port_context": { "runId": "r_Q0YotCZMKxDLdlaU", "action": "scaffold_microservice" }
}
```

The action trigger data also has `trigger.by.user` (the executing user's email, name and ID), `entity` (when the action runs on an entity) and `action.blueprint`. Add what you need, e.g. `"executing_user_email": "{{ .trigger.by.user.email }}"`.

### Automations (forward the trigger event)

```json
{
  "port_context": { "runId": "{{ .run.id }}" },
  "event": "{{ .event }}"
}
```

`event` is the trigger data's event object:

```json
{
  "port_context": { "runId": "r_k86OUzq80jRlxFV0" },
  "event": {
    "action": "UPDATE",
    "resourceType": "entity",
    "trigger": { "by": { "orgId": "org_...", "userId": "auth0|..." }, "origin": "UI", "at": "2024-06-09T12:28:18.477Z" },
    "context": { "blueprintIdentifier": "service", "entityIdentifier": "example-service-identifier", "propertyIdentifier": null },
    "diff": {
      "before": { "identifier": "example-service-identifier", "title": "Example service", "blueprint": "service", "properties": { "language": "TypeScript" } },
      "after":  { "identifier": "example-service-identifier", "title": "Example service renamed", "blueprint": "service", "properties": { "language": "Python" } }
    }
  }
}
```

For action-run triggers, `resourceType` is `"run"`, `context.action` describes the action, and `diff.before` / `diff.after` are action-run objects (`id`, `status`, `action`, `properties`, `payload`, ...).

## Common Event Types

The trigger type is configured on the automation (`trigger.event.type`) and isn't a field in the trigger data. The examples derive it from `event.resourceType` and which side of `event.diff` is `null`, as Port documents:

| Trigger type | Triggered When | How the examples recognise it | Common Use Cases |
|--------------|----------------|-------------------------------|------------------|
| *(self-service action)* | A user runs an action with a Webhook backend | No `event` object in the body | Scaffolding, deployments, day-2 operations |
| `ENTITY_CREATED` | An entity of the selected blueprint is created | `resourceType: "entity"`, `before: null` | Provision resources, notify owners |
| `ENTITY_UPDATED` | An entity of the selected blueprint is updated | `resourceType: "entity"`, both sides set | React to property changes (often with a JQ condition) |
| `ENTITY_DELETED` | An entity of the selected blueprint is deleted | `resourceType: "entity"`, `after: null` | Clean up resources |
| `ANY_ENTITY_CHANGE` | Any of the three above | As above, per change | One handler for all entity changes |
| `TIMER_PROPERTY_EXPIRED` | A timer property on an entity expires | Only `after` is set (looks like a creation) | TTL enforcement |
| `RUN_CREATED` | An action run is created (the action is executed) | `resourceType: "run"`, `before: null` | Audit, chain follow-up work |
| `RUN_UPDATED` | An action run is patched or approved (logs don't count) | `resourceType: "run"`, both sides set | React to run status, e.g. `SUCCESS` / `FAILURE` |
| `ANY_RUN_CHANGE` | Any of the two above | As above | One handler for run changes |

If you use `TIMER_PROPERTY_EXPIRED`, add a literal field to that automation's body (for example `"trigger_type": "TIMER_PROPERTY_EXPIRED"`) and branch on it, because its diff looks like a creation.

## Reporting Back to Port

- **Async (default):** respond `200` quickly, then update the run with `PATCH https://api.port.io/v1/actions/runs/{runId}` (status `SUCCESS` / `FAILURE`, links, logs via `POST .../runs/{runId}/logs`). US-region orgs use `https://api.us.port.io`.
- **Sync (`synchronized: true`):** Port marks the run from your HTTP status code and response body.

## Full Event Reference

- [Webhook backend](https://docs.port.io/workflows/actions-and-automations/setup-backend/webhook/)
- [Action payload and trigger data](https://docs.port.io/workflows/actions-and-automations/create-self-service-experiences/setup-the-backend/)
- [Automation trigger data](https://docs.port.io/workflows/actions-and-automations/define-automations/setup-action/)
- [Automation trigger types](https://docs.port.io/workflows/actions-and-automations/define-automations/setup-trigger/)
