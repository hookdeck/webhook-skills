# Infisical Webhooks Overview

## What Are Infisical Webhooks?

[Infisical](https://infisical.com) is an open-source secrets manager. A project can have webhooks that POST a JSON notification to your URL when something happens to its secrets: a secret is created, updated or deleted, a rotation fails, a honey token fires, or a change or access request moves. Use them to redeploy services, refresh cached configuration, or alert on suspicious access.

A webhook is scoped to one **environment** and an optional **secret path** (a folder glob), so it only fires for changes there. Infisical offers three webhook types: **General** (any HTTPS endpoint, the subject of this skill), **Slack** and **Microsoft Teams**. Only General webhooks send the JSON payloads below.

## Request Format

- Method: `POST`, `Content-Type: application/json`
- Body: a JSON object with `event`, event-specific fields, and a top-level `timestamp` (epoch milliseconds, when Infisical sent it)
- Header `x-infisical-signature: t=<epoch ms>;<hex HMAC-SHA256>`, only when the webhook has a secret key

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `secrets.modified` | Secrets in scope are created, updated or deleted | Redeploy, reload config, invalidate caches |
| `secrets.rotation-failed` | A secret rotation in scope fails | Page the owner, retry the rotation |
| `honey-token.triggered` | A honey token is used | Security alerting |
| `secrets.change-request.modified` | A change request is created, reviewed, closed, reopened or merged | Approval workflows, audit |
| `secrets.access-request.modified` | An access request is created, edited, reviewed or revoked | Access governance |
| `test` | You click **Test** on the webhook | Checking the endpoint |

By default a webhook receives every supported event; narrow it under **Advanced Settings** when creating or editing the webhook. `test` is always available through the Test button.

## Event Payload Structure

`secrets.modified`:

```json
{
  "event": "secrets.modified",
  "project": {
    "workspaceId": "the workspace id",
    "projectId": "the project id",
    "projectName": "the project name",
    "environment": "prod",
    "environmentName": "Production",
    "secretPath": "/backend",
    "changedBy": "Actor that changed the secret",
    "changedByActorType": "user"
  },
  "timestamp": 1787222520000
}
```

- `changedByActorType` is `service`, `user` or `identity`
- No secret names or values are included: fetch the secrets you need through the Infisical API or SDK
- `secrets.rotation-failed` adds `rotationName`, `errorMessage` and `triggeredManually` to `project`
- `honey-token.triggered` adds a `honeyToken` object (`name`, `eventName`, `sourceIp`, `awsRegion`)
- `secrets.change-request.modified` and `secrets.access-request.modified` carry `action`, `project: {id, name}` and a `request` object with its status, policy and requester
- `test` carries `event: "test"` and the webhook's `project` scope (`workspaceId`, `projectId`, `projectName`, `environment`, `environmentName`, `secretPath`)

## Delivery and Retries

- One POST per event, with a 30-second timeout. Infisical's source (`webhook-fns.ts`) shows no automatic retry
- The outcome is stored on the webhook as its last status (`success` or `failed` with the error message), visible in Project Settings > Webhooks
- A webhook can be disabled and re-enabled there

Because a missed delivery isn't retried, treat `secrets.modified` as a hint to resync, and make handlers idempotent (the same change can also produce several notifications).

## Full Event Reference

See [Infisical's webhook documentation](https://infisical.com/docs/documentation/platform/webhooks) and the webhook service in the [Infisical source](https://github.com/Infisical/infisical/blob/main/backend/src/services/webhook/webhook-fns.ts).
