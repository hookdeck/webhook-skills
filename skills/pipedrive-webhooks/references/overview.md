# Pipedrive Webhooks Overview

## What Are Pipedrive Webhooks?

Pipedrive webhooks push real-time notifications to your endpoint whenever an
object in a Pipedrive account changes — a deal is created, a person is updated,
an activity is deleted, and so on. Instead of polling the Pipedrive API, you
register a `subscription_url` and Pipedrive `POST`s a JSON payload to it on each
matching change.

This skill targets **Webhooks v2**, the default version since March 17, 2025.

## How Are They Secured?

Pipedrive webhooks are **not signed**. There is no HMAC, no signature header, and
they are **not** Standard Webhooks compliant. Authentication is **HTTP Basic
Auth** only:

- When you create the webhook you optionally set `http_auth_user` and
  `http_auth_password`.
- Pipedrive then sends `Authorization: Basic <base64(user:password)>` on every
  delivery.
- Your endpoint verifies those credentials. Serve it over **HTTPS**: Pipedrive
  strongly recommends it and doesn't support self-signed certificates.

See [verification.md](verification.md) for implementation details.

## Event Format: `action.entity`

A v2 event type is composed of an **action** and an **entity**, joined by a dot,
e.g. `create.deal`, `change.person`, `delete.activity`.

The payload does **not** include the combined string — build it yourself from the
`meta` block: `` `${meta.action}.${meta.entity}` ``.

### Actions

| Action | Meaning |
|--------|---------|
| `create` | Object created |
| `change` | Object updated |
| `delete` | Object deleted |
| `*` | Wildcard — subscribe to all actions |

### Entities (event objects)

`activity`, `board`, `deal`, `deal_field`, `deal_installment`, `deal_product`,
`lead`, `lead_field`, `note`, `organization`, `organization_field`, `person`,
`person_field`, `phase`, `pipeline`, `product`, `product_field`, `project`,
`project_field`, `stage`, `task` and `user`. Any object pairs with any action.
Use `*` to subscribe to all entities.

> `lead`, `deal_installment`, `deal_product`, `board`, `phase`, `project` and
> `task` are v2-only. The `*_field` objects (field definitions, not values) were
> added on 2026-05-21.

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `create.deal` | A deal is created | Sync new deals to your data warehouse, notify sales |
| `change.deal` | A deal is updated | React to stage/value/owner changes, update forecasts |
| `delete.deal` | A deal is deleted | Remove records, audit trails |
| `change.person` | A contact is updated | Keep contact records in sync |
| `create.activity` | An activity is created | Trigger reminders, calendar sync |

## Event Payload Structure

Pipedrive's documented v2 format for a `create`, with its placeholders. The docs
print `data` as "the object data as of this update"; it is left empty here:

```json
{
  "meta": {
    "action": "create",
    "entity": "deal",
    "company_id": "xxxxx",
    "correlation_id": "xxxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
    "entity_id": "xxx",
    "id": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
    "is_bulk_edit": false,
    "timestamp": "2023-01-01T00:00:00.000Z",
    "type": "general",
    "user_id": "xxxxx",
    "version": "2.0",
    "webhook_id": "xxx",
    "webhook_owner_id": "xxxxxx",
    "change_source": "app",
    "attempt": 1,
    "host": "company.pipedrive.com"
  },
  "data": {},
  "previous": null
}
```

- **`meta`** — metadata about the event: `action`, `entity`, `entity_id`,
  `id` (the event), `company_id`, `user_id`, `correlation_id` (for Pipedrive's
  troubleshooting; one operation can share it across events), `version`,
  `webhook_id`, `timestamp`, `attempt`, and `merged_to_id` / `merged_from_id`
  on merges.
- **`data`** — the current state of the object. `null` on `delete`.
- **`previous`** — on `change`, only the fields that changed (with their old
  values); on `delete`, the last known state; `null` on `create`.

## Delivery, Retries, and Bans

- **Success** = any `2XX` response within **10 seconds**. Return `200` promptly
  (do heavy work async).
- **Retries** — on failure, Pipedrive retries after **3s, 30s, and 150s** (up to
  **4 attempts** total). Handle deliveries **idempotently** using `meta.id`, the
  event's ID. Don't use `meta.correlation_id`: Pipedrive's own examples show one
  operation (creating a project board and its phase) sharing it across events.
- **Bans** — repeated first-attempt failures increment a ban counter; at **10
  bans** the webhook is suspended for **30 minutes**, and events during the ban
  are lost.
- **Auto-delete** — if there are **no successful deliveries for 3 consecutive
  days**, Pipedrive deletes the webhook.

## Full Event Reference

For the complete guide, see [Pipedrive's Webhooks v2 documentation](https://pipedrive.readme.io/docs/guide-for-webhooks-v2)
and the [Webhooks API reference](https://developers.pipedrive.com/docs/api/v1/Webhooks).
