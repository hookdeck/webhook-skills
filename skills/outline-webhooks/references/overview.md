# Outline Webhooks Overview

## What Are Outline Webhooks?

[Outline](https://www.getoutline.com) is a team knowledge base and wiki, available as a hosted service (getoutline.com) or self-hosted. Its webhooks notify an external server when something changes in a workspace: a document is published, a comment is added, a user joins, and so on.

- A workspace admin creates webhooks in **Settings → Webhooks** (or with the `webhookSubscriptions.create` API).
- Each webhook has a name, a URL, an optional **signing secret** and a list of events. You can pick individual events, whole groups (for example `documents`) or `*` for everything.
- Deliveries are `POST` requests with a JSON body (`Content-Type: application/json`) and, when a secret is set, an `Outline-Signature` header.
- Events in personal collections are not delivered.

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `documents.create` | A document (or draft) is created | Track new drafts |
| `documents.publish` | A document is published | Notify a channel, index the document in search |
| `documents.update` | A document is edited | Re-index or sync content |
| `documents.delete` | A document is moved to the trash | Remove it from an index |
| `collections.create` | A collection is created | Mirror the structure elsewhere |
| `comments.create` | A comment is added to a document | Notify the document owner |

Event names are `<model>.<action>`. The groups and events you can subscribe to in the Outline UI:

| Group | Events |
|-------|--------|
| `documents` | `documents.create`, `documents.publish`, `documents.unpublish`, `documents.delete`, `documents.permanent_delete`, `documents.archive`, `documents.unarchive`, `documents.restore`, `documents.move`, `documents.update`, `documents.title_change`, `documents.add_user`, `documents.remove_user`, `documents.add_group`, `documents.remove_group` |
| `collections` | `collections.create`, `collections.update`, `collections.delete`, `collections.add_user`, `collections.remove_user`, `collections.add_group`, `collections.remove_group`, `collections.move`, `collections.permission_changed` |
| `comments` | `comments.create`, `comments.update`, `comments.delete` |
| `revisions` | `revisions.create` |
| `users` | `users.create`, `users.signin`, `users.update`, `users.suspend`, `users.activate`, `users.delete`, `users.invite`, `users.promote`, `users.demote` |
| `groups` | `groups.create`, `groups.update`, `groups.delete`, `groups.add_user`, `groups.remove_user` |
| `shares` | `shares.create`, `shares.update`, `shares.revoke` |
| `attachments` | `attachments.create`, `attachments.update`, `attachments.delete` |
| `fileOperations` | `fileOperations.create`, `fileOperations.update`, `fileOperations.delete` |
| `integrations` | `integrations.create`, `integrations.update` |
| `pins` | `pins.create`, `pins.update`, `pins.delete` |
| `teams` | `teams.update` |
| `views` | `views.create` |
| `webhookSubscriptions` | `webhookSubscriptions.create`, `webhookSubscriptions.update`, `webhookSubscriptions.delete` |

Outline's delivery task also sends a few events the form does not list (for example `collections.archive`, `collections.restore`, `stars.*`, `users.signout`, `users.invite_accepted`) when a subscription covers their group or `*`. Handle unknown events by logging them and returning `200`.

## Event Payload Structure

Every delivery has the same envelope:

```json
{
  "id": "5f2b6a4e-0d55-4c43-9a0b-3c8f0f1f6a11",
  "actorId": "0a9c8f3e-6c1d-4b2e-8f4a-1b2c3d4e5f60",
  "webhookSubscriptionId": "7d3e2c1b-9a8f-4e5d-b6c7-0f1e2d3c4b5a",
  "createdAt": "2026-12-15T12:00:00.000Z",
  "event": "documents.publish",
  "payload": {
    "id": "b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e",
    "model": {
      "id": "b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e",
      "title": "Onboarding guide",
      "url": "/doc/onboarding-guide-AbC123xyZ9",
      "text": "# Welcome ...",
      "collectionId": "...",
      "publishedAt": "2026-12-15T12:00:00.000Z"
    }
  }
}
```

| Field | Description |
|-------|-------------|
| `id` | UUID of this delivery. Use it to deduplicate |
| `actorId` | UUID of the user who triggered the event |
| `webhookSubscriptionId` | UUID of the webhook that sent it (Outline's guide misspells it `webhookSubsriptionId`; the real field is `webhookSubscriptionId`) |
| `createdAt` | When the delivery was created (ISO 8601) |
| `event` | Event name, for example `documents.publish` |
| `payload.id` | UUID of the affected object |
| `payload.model` | The object as Outline's API presents it (document, collection, comment, user, ...). Document events include the text. Can be `null` if the object no longer exists |

## Delivery Behavior

- Respond with a `2xx` within **5 seconds**; do heavier work in a background job.
- Redirects are **not** followed: the webhook URL must answer directly.
- Cloud-hosted workspaces require an HTTPS URL.
- Webhooks that fail repeatedly are **disabled automatically** and the creator is emailed; re-enable the webhook in Settings after fixing the endpoint. Outline's guide says failed deliveries are retried with exponential backoff; don't rely on a fixed retry schedule, and make handlers idempotent on the delivery `id`.

## Full Event Reference

- [Outline webhooks guide](https://docs.getoutline.com/s/guide/doc/webhooks-gB7HYhS6yq)
- [Outline API reference (WebhookSubscriptions)](https://www.getoutline.com/developers)
- Source: [`plugins/webhooks/server/tasks/DeliverWebhookTask.ts`](https://github.com/outline/outline/blob/main/plugins/webhooks/server/tasks/DeliverWebhookTask.ts)
