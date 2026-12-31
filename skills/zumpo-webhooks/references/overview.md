# Zumpo Webhooks Overview

## What Are Zumpo Webhooks?

Zumpo (zumpo.io; the vendor styles it lowercase, "zumpo") is a unified social API: connect social accounts, schedule and publish posts, read comments and DMs, run paid ads and creator campaigns, and send conversions. Webhooks push events from all of these to an HTTPS endpoint you register, so you don't have to poll.

Not to be confused with Zapier, Zumper (rentals) or Zumba. Zumpo is also distinct from **Zernio** (formerly Late), even though Zumpo can emit a Zernio-compatible wire format. That format is covered by the [zernio-webhooks](https://github.com/hookdeck/webhook-skills/tree/main/skills/zernio-webhooks) skill. This skill covers Zumpo's native `zumpo` format.

## Which Wire Format Is My Endpoint Using?

Every endpoint has a fixed `payloadFormat`:

| | `zumpo` (this skill) | `zernio` |
|---|---|---|
| Created with | `POST /v1/webhooks` (the only format there) | `POST /v1/webhooks/settings` (its default) |
| Envelope | `{id, type, createdAt, data}` | `{id, event, timestamp, profiles, ...}` |
| Signature | `x-zumpo-signature` = HMAC-SHA256(`timestamp.rawBody`), plus Standard Webhooks headers | `X-Zernio-Signature` = HMAC-SHA256(`rawBody`) |
| Replay protection | Yes (signed timestamp, five-minute window) | No |

Endpoints that existed before the option was added keep `zumpo`. Nothing switches on its own. `PUT /v1/webhooks/settings` with `payloadFormat` changes an endpoint's format and re-sends the verification request in the new format.

Every delivery, in either format, has `User-Agent: zumpo-webhooks/0`. Authenticate deliveries by their signature, never by the user agent.

## Common Event Types

Zumpo's OpenAPI spec lists **154** subscribable event types (`webhooks` section of [openapi.json](https://docs.zumpo.io/openapi.json), version 1.20261223.1 at the time of writing). Below is a selection. The names are the on-the-wire `type` values, copied verbatim.

**Handled in the examples:**

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `post.scheduled` | A post was scheduled (`data.postId`, `targetIds`, `scheduledFor`) | Show it on a content calendar |
| `post.published` | A post published (`data.postId`, `status`) | Mark live, notify the author |
| `post.partial` | Published on some targets, failed on others | Retry the failed targets |
| `post.failed` | The post failed | Alert the author |
| `post.platform.published` | One platform target published (`platform`, `platformPostId`) | Store the per-platform post id |
| `post.platform.failed` | One platform target failed (`platform`, `errorCode`) | Per-network error handling |
| `comment.received` | New comment on a connected account (`text`, `senderDisplayName`, `isOwnAccount`) | Moderation, auto-reply |
| `message.received` | New DM (`platform`, `text`, `conversation`) | Shared inbox, support routing |
| `account.connected` | A social account was connected | Onboarding |
| `account.disconnected` | An account stopped working or was removed (`disconnectionType`, `reason`, `errorCode`) | Prompt the user to reconnect |

**Also available (not exhaustive):**

| Family | Examples |
|--------|----------|
| Posts | `post.cancelled`, `post.approval_requested`, `post.approved`, `post.rejected`, `post.recycled`, `post.platform.deleted`, `post.platform.action_required`, `post.external.created`, `post.tracking_completed` |
| Accounts | `account.health_changed`, `account.restricted`, `account.recovered`, `account.rate_limited`, `account.ads.sync_failed` |
| Inbox | `comment.updated`, `comment.deleted`, `message.sent`, `message.delivered`, `message.read`, `message.failed`, `mention.received`, `conversation.started`, `lead.received` |
| Ads | `ad.status_changed`, `ad.review.rejected`, `ad.delivery_issue`, `campaign.budget.depleted`, `ad_change.confirmed`, `analytics.synced` |
| Email & contacts | `email.sent`, `email.bounced`, `email.opened`, `contact.updated`, `sequence.exited` |
| Commerce | `commerce.order.created`, `commerce.order.refunded` |
| Automation | `automation.run.completed`, `automation.run.failed`, `workflow.run.completed`, `workflow.run.failed` |
| WhatsApp | `whatsapp.template.status_updated`, `whatsapp.account.quality_updated` |
| Creator campaigns | `campaign_submission.received`, `campaign_payout.payable`, `creator_campaign.closed` |
| Billing | `balance.low`, `balance.empty`, `billing.publishing_blocked` |
| Other | `conversion.delivered`, `conversion.failed`, `job.succeeded`, `job.failed`, `review.new`, `blog.article.published`, `api.changelog.published` |

### `webhook.test`

`webhook.test` is a real delivery type, but it is **not** in the subscribable list. Zumpo sends it as the verification request when you create an endpoint or change its URL, secret, custom headers or format, and from `POST /v1/webhooks/test` when you pass no `event`. There is no challenge to echo: verify it like any delivery and return `2xx`. Handlers must tolerate it.

## Event Payload Structure

```json
{
  "id": "evt_01j8p6utf8000002",
  "type": "post.published",
  "createdAt": "2026-12-11T09:58:00.000Z",
  "data": {
    "postId": "post_123",
    "status": "published"
  }
}
```

| Field | Notes |
|-------|-------|
| `id` | Event id. Identical on every delivery attempt and redelivery; equals the `x-zumpo-event-id` header. Dedupe on it |
| `type` | The event name. Route on this (there is no event-type header in this format) |
| `createdAt` | ISO 8601 time the event was created |
| `data` | Event-specific object. Fields "can be null or absent when the platform did not report them", so treat every one as optional |
| `test` | Optional. Present and `true` only on sample events from `POST /v1/webhooks/test` |
| `truncated` | Optional. Present and `true` when long text was shortened to keep the body under the size limit. Re-read the resource from the API |

Example `data` shapes from the spec:

- `account.disconnected`: `accountId`, `profileId`, `platform`, `username`, `displayName`, `status`, `errorCode`, `disconnectionType`, `reason`
- `comment.received`: `accountId`, `profileId`, `platform`, `platformAccountId`, `providerEventId`, `platformCommentId`, `platformPostId`, `parentCommentId` (nullable), `senderPlatformId`, `senderDisplayName`, `isOwnAccount`, `text`, `occurredAt`, `post`

`isOwnAccount` on comment events says whether the connected account wrote the comment itself (your own replies are delivered too on Facebook and Instagram). Skip comments where it is `true` before replying automatically. It is left out when Zumpo cannot tell.

## Delivery Behavior

- **Acknowledge fast.** Return `2xx` as soon as the event is durably recorded and do slow work afterwards. Holding the connection open "is the usual cause of spurious retries".
- **A `2xx` HTML page is a failure.** A sign-in or maintenance page answered with 200 is retried, which catches misrouted endpoints.
- **Retried:** timeouts, connection errors, `408`, `429`, `5xx`. Seven attempts in all, after about 10 s, 100 s, 17 min, 2 h 46 min, 24 h and 24 h, each jittered. After a `429` the first waits are 15 s, 1 min, 5 min and 15 min.
- **Final:** any other `4xx` fails the delivery on the first attempt. Fix the endpoint, then redeliver.
- **`Retry-After`** on `429`/`503` (seconds or HTTP date) is honoured: never shorter than the normal step, never longer than 24 h.
- **Circuit breaker:** after five consecutive failures the endpoint circuit opens for 15 minutes; deliveries are deferred without using an attempt, then one probe goes through.
- **Auto-disable:** three days of continuous failure sets `isActive: false` and `autoDisabledAt`, and team owners are emailed. Re-enable with `PUT /v1/webhooks/settings` and `isActive: true`. Events produced while disabled are **not** queued.
- **Ordering** is not documented as guaranteed. Treat events as change notifications and re-read the resource when order matters.

## Full Event Reference

- Event names and `data` schemas: the `webhooks` section of [docs.zumpo.io/openapi.json](https://docs.zumpo.io/openapi.json). The [webhooks guide](https://docs.zumpo.io/webhooks) deliberately does not list them.
- The API returns the valid set too: subscribe to an invalid name and the `400` lists every valid one in `details.supportedEvents`.
