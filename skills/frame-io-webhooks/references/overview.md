# Frame.io Webhooks Overview

## What Are Frame.io Webhooks?

Frame.io (Adobe) webhooks are push notifications from the Frame.io V4 API. When something happens in a workspace (a file finishes transcoding, a comment is added, a project is created), Frame.io sends a `POST` with a small JSON payload to the HTTPS URL you registered. Webhooks are created per **workspace** through the API and receive events from every project in that workspace, but only for the event types you subscribed to.

Payloads carry **IDs only**. If you need names, media links or comment text, call the V4 API with the `resource.id`.

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `file.created` | A file is created (before the upload finishes) | Track new uploads; don't fetch media yet |
| `file.upload.completed` | A file has finished uploading | Start ingest or copy workflows |
| `file.ready` | All transcodes have completed | Fetch proxies/thumbnails, sync to a DAM/MAM |
| `file.versioned` | A new version of a file is created | Update version stacks downstream |
| `comment.created` | A comment or reply is created | Post review notes to Slack or a ticketing system |
| `comment.completed` | A comment is marked completed | Close the matching task |
| `project.created` | A project is created | Provision matching folders or channels |
| `share.viewed` | A share is viewed | Notify the owner of client activity |

The examples handle `file.created`, `file.upload.completed`, `file.ready` and `comment.created`, and log every other type.

### All V4 event types

| Resource | Events |
|----------|--------|
| Projects | `project.created`, `project.updated`, `project.deleted` |
| Files | `file.created`, `file.ready`, `file.updated`, `file.deleted`, `file.upload.completed`, `file.versioned`, `file.copied` |
| Folders | `folder.created`, `folder.updated`, `folder.deleted`, `folder.copied` |
| Comments | `comment.created`, `comment.updated`, `comment.deleted`, `comment.completed`, `comment.uncompleted` |
| Metadata | `metadata.value.updated` |
| Collections | `collection.created`, `collection.updated`, `collection.deleted` |
| Custom fields | `customfield.created`, `customfield.updated`, `customfield.deleted` |
| Shares | `share.created`, `share.updated`, `share.deleted`, `share.viewed` |

`file.copied` and `folder.copied` appear in the Create webhook API reference's list of valid events but not in the webhooks guide's tables.

Legacy (V2) `asset.*` events were split into `file.*` and `folder.*` events in V4. Legacy webhooks are disabled when an account migrates and must be updated before they are reactivated.

## Event Payload Structure

```json
{
  "account": { "id": "6f70f1bd-7e89-4a7e-b4d3-7e576585a181" },
  "project": { "id": "7e46e495-4444-4555-8649-bee4d391a997" },
  "resource": { "id": "d3075547-4e64-45f0-ad12-d075660eddd2", "type": "file" },
  "type": "file.ready",
  "user": { "id": "56556a3f-859f-4b38-b6c6-e8625b5da8a5" },
  "workspace": { "id": "378fcbf7-6f88-4224-8139-6a743ed940b2" }
}
```

| Field | Description |
|-------|-------------|
| `type` | The event type, e.g. `file.ready`. Dispatch on this. |
| `resource.id` / `resource.type` | The object the event is about (`file`, `folder`, `comment`, ...) |
| `account.id`, `workspace.id`, `project.id` | Where it happened, useful for filtering and cache lookups |
| `user.id` | The user who triggered the event |

## Delivery, Retries and Rate Limits

- Three attempts in total (the first plus 2 retries), with exponential back-off starting at 15 seconds plus jitter.
- `4xx` responses (including `429`) and `500`, `501`, `505` are **not** retried. Other `5xx` responses, connection errors and timeouts over **5 seconds** are retried.
- Per-account limits shared with Custom Actions: 1,000 events per minute and 20,000 per hour. Events over the limit are **dropped**, not queued or retried.
- Respond `2xx` quickly and process asynchronously. Because retries are few and dropped events are not replayed, a queue such as Hookdeck in front of your handler helps.

## Full Event Reference

- [Frame.io webhooks guide](https://next.developer.frame.io/platform/docs/guides/webhooks)
- [Create webhook API reference](https://developer.frame.io/platform/v4/api-reference/webhooks/create)
