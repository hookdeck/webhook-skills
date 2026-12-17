# Ampost Webhooks Overview

## What Are Ampost Webhooks?

Ampost (ampost.io) is an API and MCP server for scheduling and publishing posts to many social networks. Instead of polling, you register up to 10 webhooks, each with its own https URL, event list and signing secret. Ampost POSTs a signed JSON event to each webhook that subscribes to it.

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `post.published` | Every account of a post published | Mark the post live in your app |
| `post.partial` | Some accounts published and some failed | Show which accounts need a retry |
| `post.failed` | Every account of a post failed | Alert the user, offer a retry |
| `post.platform.published` | One account's post went live | Store `platformPost.publishedUrl` |
| `post.platform.failed` | One account's post failed | Read `platformPost.error.code` and `retryable` |
| `account.needs_reconnect` | Access was revoked, expired, or expires within 7 days and can't be renewed | Ask the user to reconnect |
| `account.disconnected` | An account was disconnected (by you, by deleting its set, or by the platform) | Stop scheduling to it |
| `webhook.test` | Only from `POST /api/webhooks/endpoints/{id}/test` | Check the URL and signature handling |

The other subscribable events are `post.scheduled`, `post.unscheduled`, `post.discarded`, `post.platform.deleted`, `post.platform.edited`, `post.approval_requested`, `post.approved`, `post.rejected`, `account.connected` and `analytics.synced`. That's 17 subscribable events, plus `webhook.test`, which every webhook can receive.

## Event Payload Structure

Every event has the same envelope:

```json
{
  "id": "4a9e2c7b-3d1f-4b8a-9c6e-1f5d3b7a9e28",
  "type": "account.disconnected",
  "createdAt": "2026-10-06T12:20:00.000Z",
  "data": { "account": { "id": "c41d8e2f-…", "platform": "instagram", "username": "ampost.io", "status": "revoked" } }
}
```

- `data.post` has the shape `posts_get` returns, `data.platformPost` one entry of its `platformPosts`, and `data.account` the shape of `accounts_get`.
- A post's `metadata` (your own JSON object, up to 4096 bytes, set with `posts_create`) is in every post event, so you can match events to your records.
- `platformPost.error` is an object such as `{ "code": "RATE_LIMITED", "message": "…", "retryable": true }`.

## Delivery and Retries

- Answer with any `2xx` within 10 seconds. Another status, a redirect, a timeout or a network error fails the attempt.
- Retries come after 1 min, 5 min, 30 min, 2 h, 6 h, 12 h and 24 h (8 attempts in all). Each attempt is signed again with a new `Ampost-Timestamp`.
- `Ampost-Event-Id` (the body's `id`) stays the same on retries and redeliveries, so deduplicate on it.
- Events can arrive out of order: use `createdAt` and the resource's own fields.
- After 5 deliveries in a row fail all their retries, Ampost turns the webhook off (`enabled: false`, `disabledReason: "failing"`). Turn it back on with `PATCH /api/webhooks/endpoints/{id}` and `{"enabled": true}`; missed events are not sent, so redeliver the ones you need.
- The delivery log (`GET /api/webhooks/endpoints/{id}/deliveries`) keeps each delivery's status, attempts and last response for 30 days.

## Full Event Reference

For the complete list of events and payloads, see [Ampost's webhook documentation](https://ampost.io/docs/webhooks).
