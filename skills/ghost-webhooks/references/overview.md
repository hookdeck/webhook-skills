# Ghost Webhooks Overview

## What Are Ghost Webhooks?

[Ghost](https://ghost.org) is an open-source publishing and newsletter platform. Webhooks belong to a **custom integration** (Settings > Advanced > Integrations) and POST a JSON notification to your target URL when something happens on the site: a post is published, a member signs up, a tag changes. Typical uses are rebuilding a static front end, syncing members to a CRM, or posting new articles to Slack.

Each webhook has exactly **one event** and one target URL. Subscribe to several events by adding several webhooks, all of which can point at the same endpoint.

## Request Format

- Method: `POST`, `Content-Type: application/json`, plus a `Content-Version: v<ghost version>` header
- `X-Ghost-Signature: sha256=<hex>, t=<epoch ms>`, only when the webhook has a secret
- Body keyed by resource:

```json
{
  "event": "post.published",
  "post": {
    "current": { "id": "6761f0a2c1d4e5f6a7b8c9d0", "title": "Hello world", "status": "published", "url": "https://blog.example.com/hello-world/" },
    "previous": { "status": "draft" }
  }
}
```

- `current` is the resource as the Admin API serialises it (posts and pages include `html`, `plaintext`, `tags` and `authors`; members include `labels`, `tiers` and `newsletters`)
- `previous` holds only the fields that changed, with their old values. On `*.deleted` events `current` is empty and `previous` holds the deleted resource
- Member events include custom field values in `metafields` (in `current`, and in `previous.metafields` when an edit changes them or on `member.deleted`)
- `site.changed` has no resource: the body is `{}` (or `{"event": "site.changed"}` on Ghost 6.45+)

### The `event` field

Ghost **6.45.0 and later** add the webhook's event name as a top-level `event` field (it is part of the signed body). Ghost's webhook docs don't mention it yet; it's in Ghost's source and npm releases. Earlier versions send no event name, so the same `post` body shape can mean `post.added`, `post.edited`, `post.published` or `post.deleted`. To support every version, register each webhook with a URL that names its event (`?event=post.published`) or use one route per event.

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `post.published` | A post is published | Rebuild site, announce on social, notify subscribers elsewhere |
| `post.added` | A post is added | Editorial workflows |
| `post.deleted` | A post is deleted | Remove from search index or cache |
| `page.published` | A page is published | Rebuild site |
| `member.added` | A member signs up or is added | CRM sync, welcome flows |
| `member.edited` | A member changes (status, labels, tiers...) | CRM sync, paid-status changes |
| `member.deleted` | A member is deleted | GDPR clean-up in other systems |
| `site.changed` | Any content or settings change | Full static site rebuild |

## All Documented Events (29)

- **Site:** `site.changed`
- **Posts:** `post.added`, `post.deleted`, `post.edited`, `post.published`, `post.published.edited`, `post.unpublished`, `post.scheduled`, `post.unscheduled`, `post.rescheduled`
- **Pages:** `page.added`, `page.deleted`, `page.edited`, `page.published`, `page.published.edited`, `page.unpublished`, `page.scheduled`, `page.unscheduled`, `page.rescheduled`
- **Tags:** `tag.added`, `tag.edited`, `tag.deleted`, `post.tag.attached`, `post.tag.detached`, `page.tag.attached`, `page.tag.detached`
- **Members:** `member.added`, `member.edited`, `member.deleted`

`post.tag.attached` and the other tag attach/detach events send a `post` or `page` body (the resource before the first dot).

## Delivery and Retries

- Any 2xx is success; anything else is a failure, and the response body is discarded
- Ghost's source sends each delivery once with a 2-second request timeout and stores the last status and error on the webhook. Ghost's docs describe no retries, so treat delivery as best-effort
- A `410 Gone` response deletes the webhook
- Imports don't trigger webhooks

## Full Event Reference

See [Ghost's webhook documentation](https://docs.ghost.org/webhooks).
