# Patreon Webhooks Overview

## What Are Patreon Webhooks?

Patreon webhooks send real-time updates about a creator's campaign: memberships created, updated or deleted, pledges changing, and posts published, updated or deleted. You register a webhook for a campaign with a URI and a list of **triggers**. When one fires, Patreon sends an HTTP `POST` with a JSON body and these headers:

| Header | Value |
|--------|-------|
| `X-Patreon-Event` | The trigger, e.g. `members:pledge:create` |
| `X-Patreon-Signature` | Hex HMAC-MD5 of the raw body, keyed with the webhook's secret |

The event name is **only** in the `X-Patreon-Event` header. The body says which resource changed (`data.type` is `member` or `post`), not which trigger fired.

## Common Event Types (Triggers v2)

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `members:create` | A new member is created. Only if there was no prior payment between patron and creator; can repeat if a patron deletes and renews | Create a local member record |
| `members:update` | Membership information changes, including payment charging events | Sync `patron_status`, `last_charge_status`, entitled amount |
| `members:delete` | A membership is deleted. Only if no payment ever happened; otherwise a cancelled pledge shows up as a `members:update` | Remove the local record |
| `members:pledge:create` | A new pledge is created for a member. Not for free memberships or redeemed gifts | Grant paid-tier access, send a welcome |
| `members:pledge:update` | A member upgrades or downgrades their pledge | Change tier entitlements |
| `members:pledge:delete` | A member deletes their pledge. Not for cancelled free or gifted memberships | Schedule access removal |
| `posts:publish` | A post is published on the campaign | Notify a Discord, mirror content |
| `posts:update` | A post is updated | Refresh mirrored content |
| `posts:delete` | A post is deleted | Remove mirrored content |

The examples handle `members:pledge:create`, `members:pledge:update`, `members:pledge:delete`, `members:update` and `posts:publish`, and log anything else.

### Deprecated v1 triggers

`pledges:create`, `pledges:update` and `pledges:delete` (v1, `pledge` resource) are deprecated and stop firing with the Public API v1 retirement (October 7, 2026, or January 20, 2027 for creators granted an extension). Use the v2 `members:*` triggers. The payloads also changed shape, so renaming the trigger is not enough.

## Event Payload Structure

Bodies follow [JSON:API](https://jsonapi.org/): a primary `data` resource plus related resources in `included` (campaign, user, tiers). Example `members:*` payload from Patreon's docs:

```json
{
  "data": {
    "attributes": {
      "currently_entitled_amount_cents": null,
      "full_name": "Platform",
      "is_follower": true,
      "last_charge_date": null,
      "last_charge_status": null,
      "lifetime_support_cents": 0,
      "note": "",
      "patron_status": null,
      "pledge_relationship_start": null
    },
    "id": "d485d5ac-6c82-42c6-9c08-c50cf01b73d7",
    "relationships": {
      "address": { "data": null },
      "campaign": { "data": { "id": "123456", "type": "campaign" } },
      "currently_entitled_tiers": { "data": [] },
      "user": { "data": { "id": "987654321", "type": "user" } }
    },
    "type": "member"
  },
  "included": []
}
```

Useful member attributes: `patron_status` (`active_patron`, `declined_patron`, `former_patron`, or `null`), `currently_entitled_amount_cents`, `last_charge_status`, `last_charge_date`, `next_charge_date`, `is_free_trial`, `is_gifted`, `email` (needs `campaigns.members[email]`). Name and image fields can be `null` when a member hides their identity.

`posts:*` payloads have `data.type` `post`, with attributes like `title`, `url`, `published_at`, `is_public` and `is_paid`.

### Payloads depend on the webhook's scopes

The payload only contains what the webhook's scopes allow. Webhooks created by the creator on patreon.com, or by the campaign's own API client, get all scopes. Webhooks created by a third-party client get the scopes of the latest token the creator granted that client, so a webhook without `campaigns.members` gets no member data and one without `campaigns.members[email]` gets no email.

## Delivery and Retries

- Failed deliveries are stored and retried roughly 30 seconds after the first failure, then 5 minutes, 15 minutes, 1 hour, 3 hours, 1 day and 1 week later. After that a manual retry is needed.
- Patreon says the next successful call delivers the events that accumulated, so expect bursts of older events after an outage. Make handlers idempotent.
- Repeated failures pause the webhook (`paused: true`, `num_consecutive_times_failed > 0`). `PATCH /api/oauth2/v2/webhooks/{id}` with `paused: false`, or the portal's webhooks page, sends the queued events.

## Full Event Reference

See [Patreon's webhook documentation](https://docs.patreon.com/#webhooks) and [Triggers v2](https://docs.patreon.com/#triggers-v2).
