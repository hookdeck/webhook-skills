# Zernio Webhooks Overview

## What Are Zernio Webhooks?

Zernio (formerly Late, getlate.dev) is a social media management API for scheduling, publishing, inbox and analytics across many platforms. Zernio POSTs an event to your webhook endpoint when something happens: a post publishes, a DM arrives, an account disconnects. A team can have up to 50 webhooks, and each one subscribes to the events it handles.

There are two formats. A webhook created with `POST /v2/webhooks` sends **v2** events. A webhook created with `POST /v1/webhooks/settings` or in the Zernio dashboard sends **v1** events, and keeps them: `payloadVersion` cannot change. Use v2 for new webhooks. See [setup.md](setup.md) to move a v1 webhook to v2.

Every delivery is a JSON `POST`. The headers of a v2 delivery:

```
Content-Type: application/json
User-Agent: Zernio-Webhooks/1.0
webhook-id: evt_3f0c1c2e6c4a4d3e9b1f2a7d8e9f0a1b
webhook-timestamp: 1798822800
webhook-signature: v1,<base64 HMAC-SHA256>
```

The headers of a v1 delivery:

```
Content-Type: application/json
User-Agent: Zernio-Webhooks/1.0
X-Zernio-Event: post.published
X-Zernio-Event-Id: 3f0c1c2e-6c4a-4d3e-9b1f-2a7d8e9f0a1b
X-Zernio-Signature: <lowercase hex HMAC-SHA256, only when the webhook has a secret>
```

`X-Late-Signature` and `X-Late-Event-Id` are legacy aliases with the same values.

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `post.scheduled` | A post enters the scheduled state (can fire more than once per post) | Confirm a post was accepted or queued |
| `post.published` | The post published on every target platform | Mark a post as live, store the URL of each platform |
| `post.partial` | Published on some platforms, failed on others | Retry failed targets |
| `post.failed` | The post failed on every target platform | Alert the author, read the error category |
| `post.platform.published` | One platform target finished publishing | Incremental UI updates |
| `post.platform.failed` | One platform target failed permanently | Per-platform error handling |
| `message.received` | A new inbox message arrived | Route DMs to support or automation |
| `comment.received` | A new comment arrived on a tracked post | Moderation, comment-to-DM flows |
| `account.connected` | An account was connected to a profile (can repeat on reconnect) | Upsert the account by its id |
| `account.disconnected` | A connected account stopped working or was removed | Prompt the user to reconnect |
| `webhook.test` | You send a test | Verify the endpoint (sent regardless of subscriptions, never retried) |

Other families documented by Zernio: more `post.*` (`post.cancelled`, `post.recycled`, `post.tiktok.url_resolved`, `post.platform.deleted`, `post.external.created`, `post.external.updated`, `post.external.deleted`), inbox (`conversation.started`, `message.sent`, `message.edited`, `message.deleted`, `message.delivered`, `message.read`, `message.failed`, `reaction.received`, `review.new`), automations (`contact.tag_added`, `sequence.enrolled`, `workflow.run.completed`), analytics (`analytics.synced`), ads (`lead.received`, `ad.status_changed`), calls (`call.received`, `call.ended`), WhatsApp (`whatsapp.template.status_updated`, `whatsapp.number.activated`), SMS registration, branded calling, `verification.approved`, `verification.failed` and `api.changelog.published`.

## v2 Payload

| Field | Description |
|-------|-------------|
| `id` | Event id, `evt_` and 32 hex characters. The dedupe key; identical on every retry and redelivery |
| `type` | Event name, for example `post.published` |
| `apiVersion` | Always `2` |
| `createdAt` | UTC time of the event (unchanged on retries) |
| `data.object` | The resource, as the v2 API returns it |
| `data.*` | What only the event knows, such as `legId`, `reason`, `account` or `profile` |
| `dataTruncated` | `true` when the event was over 10,000 characters and `data.object` was reduced to its ids. [How to fetch each resource](https://docs.zernio.com/resources/migrations/migrating-from-v1#refetch-truncated-events) |
| `test` | `true` on sample events you send yourself |

```json
{
  "id": "evt_3f0c1c2e6c4a4d3e9b1f2a7d8e9f0a1b",
  "type": "post.published",
  "apiVersion": 2,
  "createdAt": "2027-01-01T17:00:01.000Z",
  "data": {
    "object": {
      "id": "665f1b...",
      "content": "Hello world",
      "status": "published",
      "scheduledFor": "2027-01-01T17:00:00.000Z",
      "platforms": [
        {
          "id": "665f1c...",
          "platform": "twitter",
          "accountId": "665e...",
          "status": "published",
          "platformPostId": "123",
          "platformPostUrl": "https://x.com/...",
          "error": null
        }
      ]
    }
  }
}
```

## v1 Payload

| Field | Description |
|-------|-------------|
| `id` | Event UUID. The dedupe key; identical on every retry and redelivery |
| `event` | Event name, for example `post.published` |
| `timestamp` | UTC time of the event (unchanged on retries) |
| `profiles` | Array of `{ id, externalId }` for events that belong to a profile |
| `truncated` | `true` when the event was over about 125 KB and long text fields were cut |
| `test` | `true` on sample events you send yourself |

Event data sits in top-level objects: `post` (with `platforms[]`) for post events, `message` or `comment` plus `account` for inbox events, and `account` for account events. On a few other events `message` or `platform` is a string, so check the type before you read into it.

```json
{
  "id": "3f0c1c2e-6c4a-4d3e-9b1f-2a7d8e9f0a1b",
  "event": "post.published",
  "profiles": [{ "id": "66a1f0c2a4b9d3e8f1a2b3c4", "externalId": "cus_8f3a2" }],
  "post": {
    "id": "665f1b...",
    "content": "Hello world",
    "status": "published",
    "scheduledFor": "2027-01-01T17:00:00Z",
    "platforms": [
      { "platform": "twitter", "status": "published", "accountId": "665e...", "platformPostId": "123", "publishedUrl": "https://x.com/..." }
    ]
  },
  "timestamp": "2027-01-01T17:00:01Z"
}
```

## Field Mapping, v1 to v2

| Event | v1 | v2 |
|-------|----|----|
| All | `event`, `timestamp`, `truncated` | `type`, `createdAt`, `dataTruncated` |
| `message.*`, `comment.*`, `mention.received`, `lead.received`, `ad.status_changed` | `profiles[].externalId` | `data.profile.externalId`, when `data.profile` is there |
| `post.*` | `post` | `data.object` |
| `post.*` | `platforms[].publishedUrl` | `platforms[].platformPostUrl` |
| `post.*` | `platforms[].error` (text), `platforms[].errorCategory` | `platforms[].error.message`, `platforms[].error.category` |
| `post.platform.*`, `post.tiktok.url_resolved` | `platform` and `account.accountId` | The entry of `data.object.platforms` whose `id` is `data.legId` |
| `message.received` | `message.text` | `data.object.message` |
| `message.received` | `message.id` | `data.zernioMessageId` |
| `message.received` | `message.platformMessageId` | `data.object.id` |
| `message.received` | `account.accountId` | `data.object.accountId` |
| `comment.received` | `comment.text` | `data.object.message` |
| `comment.received` | `comment.id` | `data.object.platformCommentId` |
| `comment.received` | `account.accountId` | The first part of `data.object.id`, which is `{accountId}:{platformPostId}:{platformCommentId}` |
| `account.*` | `account.accountId`, `account.platform`, `account.username` | `data.object.id`, `data.object.platform`, `data.object.username` |
| `account.disconnected` | `account.disconnectionType`, `account.reason` | `data.reason.type`, `data.reason.message` |
| `webhook.test` | `message` (text) | `data.object` is the webhook |

To route an event to your own customer, use the account id, or set your customer id as the `externalId` of the Zernio profile. v2 events outside that row of the table, such as `post.*`, carry no `data.profile`: route them by account id. Zernio's docs list [where each event names its account](https://docs.zernio.com/webhooks#finding-the-account-an-event-is-about).

## Full Event Reference

For the complete list and every payload, see [Zernio's webhook documentation](https://docs.zernio.com/webhooks).
