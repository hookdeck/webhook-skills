# Scalr Webhooks Overview

## What Are Scalr Webhooks?

Scalr is a Terraform and OpenTofu automation platform. Its webhooks send an HTTP `POST` with a JSON body to your endpoint when a run reaches certain states. Webhooks are created at the **account scope** (UI, API or the Scalr Terraform provider's `scalr_webhook` resource) and then assigned to environments. Every workspace in an assigned environment triggers the webhook for the events you selected.

Each request is signed: `X-Signature` is the hex HMAC-SHA256 of the raw body followed by the `Date` header, keyed with the secret key set on the webhook. See [verification.md](verification.md).

## Which Scalr Webhook Events Exist?

Scalr lists the available events through its [List Event Definitions](https://docs.scalr.io/reference/list_event_definitions) API. There are three, all for runs:

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `run:completed` | The run is successful | Notify a channel, kick off downstream deploys or tests |
| `run:errored` | A run stops due to an error in the code, manual cancellation, or a policy failure | Page the owner, open a ticket, post the run URL |
| `run:needs_attention` | A human needs to review a plan because the workspace has no auto-apply, or a policy override is required | Ask an approver to confirm the run, track pending approvals |

The event name is in the body's `event-name` field. Dispatch on it and log anything you don't recognise.

## What Does a Scalr Webhook Payload Look Like?

From Scalr's docs (abridged):

```json
{
  "environment": {
    "id": "env-u0b83rvjmsjk123",
    "name": "Research-Development",
    "url": "https://example.scalr.io/v2/e/env-u0b83rvjmsjk123/"
  },
  "event-name": "run:completed",
  "payload-version": 1,
  "run": {
    "created-at": "2024-07-03T16:25:44",
    "created-by": { "email": "example@scalr.com", "id": "user-stp8qjepev3a123", "username": "example@scalr.com" },
    "id": "run-v0oe5ki1pnaptv123",
    "message": "",
    "source": "dashboard-workspace",
    "status": "applied",
    "updated-at": "2024-07-03T16:28:07",
    "url": "https://example.scalr.io/v2/e/env-u0b83rvjmsjk123/workspaces/ws-v0oapbepcjdj9d123/runs/run-v0oe5ki1pnaptv123/"
  },
  "variables": { "some_variable": "some_value" },
  "webhook": { "id": "wh-v0o8vscu2ccgva123", "name": "dev" },
  "workspace": {
    "id": "ws-v0oapbepcjdj9d123",
    "name": "blue_green",
    "url": "https://example.scalr.io/v2/e/env-u0b83rvjmsjk123/workspaces/ws-v0oapbepcjdj9d123/"
  }
}
```

| Field | Description |
|-------|-------------|
| `event-name` | `run:completed`, `run:errored` or `run:needs_attention` |
| `payload-version` | Payload schema version (`1`) |
| `run` | Run id, `status`, `source`, `message`, creator, timestamps and the run's UI `url` |
| `workspace` / `environment` | Where the run happened (id, name, UI url) |
| `webhook` | Which Scalr webhook sent the delivery |
| `variables` | Variables included with the payload |

Field names use **hyphens** (`event-name`, `payload-version`, `created-at`), so use bracket access in JavaScript (`event['event-name']`).

## How Does Scalr Deliver and Retry?

- Each webhook has a configurable **timeout** (seconds) and **max attempts** (retries).
- You can add your own static headers in the webhook's **Headers** tab.
- The **Deliveries** tab shows each delivery's status and details and lets you resend one.
- Respond `2xx` quickly and do slow work asynchronously. Make handlers idempotent (key on `run.id` + `event-name`), since retries and resends can deliver the same event twice.

## Full Event Reference

See [Scalr's webhook documentation](https://docs.scalr.io/docs/webhooks) and the [event definitions API](https://docs.scalr.io/reference/list_event_definitions).
