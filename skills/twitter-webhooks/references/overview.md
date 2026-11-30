# Twitter / X Webhooks Overview

## What X Webhooks Are

X delivers activity to an HTTPS URL you register with the
[V2 Webhooks API](https://docs.x.com/x-api/webhooks/introduction). Three
products can deliver to a webhook, and all of them use the same CRC and
signature headers:

| Product | What it sends | Status |
|---------|---------------|--------|
| [X Activity API (XAA)](https://docs.x.com/x-api/activity/introduction) | One event per subscribed event type and filter | Current |
| [Account Activity API (AAA)](https://docs.x.com/x-api/account-activity/introduction) | All activity for each subscribed user | End of life February 28, 2027 |
| [Filtered Stream Webhooks](https://docs.x.com/x-api/webhooks/stream/introduction) | Public Posts matching your rules | Enterprise |

## X Activity API Payloads

Every XAA event shares one envelope:

```json
{
  "data": {
    "event_uuid": "-8917909039855612786",
    "created_at": "2026-10-07T19:17:36.304Z",
    "filter": { "user_id": "1111111111111111111" },
    "event_type": "profile.update.bio",
    "tag": "profile-bio",
    "payload": {
      "before": "Building with the X API",
      "after": "Building with the X API @XDevelopers"
    }
  }
}
```

(X's `profile.update.bio` example from its
[event payloads](https://docs.x.com/x-api/activity/event-payloads) page.)

- `event_type` names the event; route on it.
- `filter` is the filter that matched (`user_id`, or `keyword` for `news.new`).
- `payload` is the event; Post events carry an X API v2 Post object, and
  `includes` can hold related users and Posts.
- `event_uuid` identifies the delivery. X's examples reuse a Post ID as the
  `event_uuid` of `post.create` and `post.mention.create`, so deduplicate on
  `event_uuid` together with `event_type` and `filter`.

### XAA event types

| Group | Event types |
|-------|-------------|
| Posts | `post.create`, `post.delete`, `post.mention.create`, `post.reply.create`, `post.quote.create`, `post.repost.create` |
| Likes | `like.create` |
| Follows | `follow.follow`, `follow.unfollow` |
| Paid subscriptions | `subscriptions.subscribe`, `subscriptions.unsubscribe` |
| Profile | `profile.update.bio`, `.profile_picture`, `.banner_picture`, `.screenname`, `.handle`, `.geo`, `.url`, `.verified_badge`, `.affiliate_badge` |
| Encrypted chat (XChat) | `chat.received`, `chat.sent`, `chat.conversation_join` |
| Legacy DMs | `dm.received`, `dm.sent`, `dm.read`, `dm.indicate_typing` |
| News | `news.new` (Enterprise and Partner) |
| Spaces | `spaces.start`, `spaces.end` |
| Mutes and blocks | `mute.mute`, `mute.unmute`, `block.block`, `block.unblock` |
| Broadcasts | `broadcast.start`, `broadcast.end`, `broadcast.chat`, `broadcast.chat.remove` |
| OAuth | `oauth.revoke` (delivered without a subscription) |

Likes, DMs, XChat, mentions, replies, quotes, reposts, mutes, blocks, paid
subscriptions and broadcast chat are private events: the user must authorize
your app with the matching scope. XAA doesn't deliver Posts from protected
accounts.

## Account Activity API Payloads

AAA sends v1.1 objects keyed by activity, with `for_user_id` naming the
subscribed user:

```json
{
  "for_user_id": "930524282358325248",
  "tweet_delete_events": [
    {
      "status": { "id": "1045405559317569537", "user_id": "930524282358325248" },
      "timestamp_ms": "1432228155593"
    }
  ]
}
```

| AAA key | XAA replacement |
|---------|-----------------|
| `tweet_create_events` | `post.create`, `post.mention.create`, `post.reply.create`, `post.quote.create`, `post.repost.create` |
| `tweet_delete_events` | `post.delete` |
| `favorite_events` | `like.create` |
| `follow_events` (`type`: `follow` / `unfollow`) | `follow.follow`, `follow.unfollow` |
| `block_events` | `block.block`, `block.unblock` |
| `mute_events` | `mute.mute`, `mute.unmute` |
| `direct_message_events` | `dm.sent`, `dm.received` |
| `direct_message_indicate_typing_events` | `dm.indicate_typing` |
| `direct_message_mark_read_events` | `dm.read` |
| `user_event` | `oauth.revoke` |

AAA's activities table also lists `unfollow_events`, `unblock_events` and
`unmute_events`, but X's examples carry those activities in `follow_events`,
`block_events` and `mute_events` with a `type` field. AAA has no per-event ID.

During migration both formats can arrive on the same webhook, and a user with
both subscriptions produces each activity twice.

## Delivery Behaviour

- Respond with `200` within **10 seconds**.
- X says duplicate events happen and to deduplicate by event ID. Users you
  subscribe to who interact, and apps sharing a URL, each get their own copy.
- X publishes no retry schedule or ordering guarantee. `POST /2/webhooks/replay`
  re-sends events delivered or attempted in the past 24 hours.

## Full Event Reference

- [XAA introduction](https://docs.x.com/x-api/activity/introduction)
- [XAA event payloads](https://docs.x.com/x-api/activity/event-payloads)
- [AAA to XAA migration](https://docs.x.com/x-api/account-activity/migrate/aaa-to-xaa-migration)
