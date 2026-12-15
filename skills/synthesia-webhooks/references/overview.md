# Synthesia Webhooks Overview

## What Are Synthesia Webhooks?

Synthesia is an AI video generation platform. Video creation through the Synthesia API is asynchronous: you submit a video, and Synthesia renders it in the background. Instead of polling `GET /v2/videos/{id}`, you can subscribe a webhook and Synthesia sends an HTTP `POST` to your URL when a video finishes or fails.

Webhooks are created through the API (`POST https://api.synthesia.io/v2/webhooks`), each with a `url` and a list of `events`. Every delivery is signed with that webhook's secret (see [verification.md](verification.md)).

## Which Events Does Synthesia Send?

Synthesia documents two event types:

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `video.completed` | A video finishes processing. Not sent when a template preview completes | Download the video from `data.download`, store `data.duration`, captions and thumbnails, notify the user, match `data.callbackId` to your own record |
| `video.failed` | A video fails to process | Surface `data.message` to the user, mark the job failed, alert or retry with a fixed script |

## What Does the Event Payload Look Like?

Every event has two top-level keys: `type` (the event type) and `data` (the event payload).

### video.completed

```json
{
  "type": "video.completed",
  "data": {
    "callbackId": "john@example.com",
    "captions": { "srt": "https://...", "vtt": "https://..." },
    "createdAt": 1602512112,
    "description": "This is my first synthetic video, made with the Synthesia API!",
    "download": "https://...",
    "duration": "0:00:59.000000",
    "id": "1234-...",
    "lastUpdatedAt": 1602512112,
    "status": "complete",
    "thumbnail": { "image": "https://...", "gif": "https://..." },
    "title": "Hello, World!",
    "visibility": "private"
  }
}
```

| Field | Description |
|-------|-------------|
| `id` | Unique identifier for the video |
| `callbackId` | Arbitrary metadata you set when creating the video. Use it to link the event to your own record |
| `status` | `in_progress`, `complete`, `error` or `rejected` (rejected in moderation) |
| `download` | **Time-limited** URL to download the video (only when `status` is `complete`) |
| `duration` | Duration of the video, as a string (only when `complete`) |
| `captions` | Time-limited URLs for `srt` and `vtt` captions |
| `thumbnail` | Time-limited URLs for the static `image` (`.jpg`) and, when present, animated `gif` |
| `title`, `description` | Shown on the video's share page |
| `visibility` | `public` (share page active) or `private` |
| `createdAt`, `lastUpdatedAt` | Unix timestamps (seconds) |

The `download`, `captions` and `thumbnail` URLs expire. Copy the files you need soon after the event, or fetch fresh URLs later with `GET /v2/videos/{id}`.

### video.failed

```json
{
  "type": "video.failed",
  "data": {
    "id": "1234-...",
    "title": "Hello, World!",
    "description": "This is my first synthetic video, made with the Synthesia API!",
    "status": "error",
    "createdAt": 1602512112,
    "message": "Video failed: User does not have access to Avatar 1234-abcd"
  }
}
```

| Field | Description |
|-------|-------------|
| `id` | Unique identifier for the video |
| `status` | `error` |
| `message` | Why the video failed to process |
| `title`, `description`, `createdAt` | As above |

## How Does Delivery and Retry Work?

- Method: `POST` with a JSON body.
- Synthesia treats any non-error status (1xx, 2xx or 3xx) **within six seconds** as success.
- On failure, Synthesia retries **twice over a ten-minute window**.
- Acknowledge quickly and do slow work (downloading the video, calling other APIs) in the background.
- A retry can deliver the same event again, so make handlers idempotent (for example, keyed on `type` + `data.id`).

## Full Event Reference

See [Synthesia's webhook events documentation](https://developers.synthesia.io/docs/webhook-events) and the [webhooks overview](https://developers.synthesia.io/docs/webhooks).
