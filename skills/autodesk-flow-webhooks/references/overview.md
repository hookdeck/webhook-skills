# Autodesk Flow Production Tracking Webhooks Overview

## What Are Flow Production Tracking Webhooks?

Flow Production Tracking (formerly ShotGrid, before that Shotgun) is Autodesk's production-management platform for VFX, animation and games. Its webhooks POST a JSON delivery to your URL whenever a subscribed event is written to the site's event log: an entity is created, updated, retired or revived, or a custom event such as a login happens.

This is not Autodesk Platform Services (Forge) webhooks, Flow Capture, Flow Studio or Autodesk Construction Cloud. The wire format still uses the old names (`Shotgun_` event types, `X-SG-*` headers, `*.shotgunstudio.com` sites). That is current; the rename was branding only.

Canonical docs: [Webhooks guide](https://help.autodesk.com/view/SGDEV/ENU/?guid=SGD_we_webook_guides_html). That viewer URL is a JavaScript app, so it can't be read as text; the same page is served as static HTML at [help.autodesk.com/cloudhelp/ENU/SGD-Webhooks/files/SGD_we_webook_guides_html.html](https://help.autodesk.com/cloudhelp/ENU/SGD-Webhooks/files/SGD_we_webook_guides_html.html), and [Webhooks Batch Deliveries](https://help.autodesk.com/cloudhelp/ENU/SGD-Webhooks/files/SGD_we_webook_batch_deliveries_html.html) alongside it. Prefer those: the old `developers.shotgridsoftware.com` mirror is a pre-2023 snapshot that is missing the egress IPs and the Test Connection payload, and it carries a notice that it will be discontinued.

## What Events Can I Subscribe To?

Autodesk: "ShotGrid supports Webhooks for two broad event groups: 1. Entity type lifecycle events ... 2. Custom events".

### Entity lifecycle events (a pattern)

`Shotgun_<EntityType>_<New|Change|Retirement|Revival>`. This four-suffix form comes from Autodesk's [shotgunEvents wiki](https://github.com/shotgunsoftware/shotgunEvents/wiki/Technical_Overview#event-types); the webhooks guide itself only names the Created/Updated/Deleted/Revived lifecycle and shows `Shotgun_Shot_Change` / `Shotgun_Asset_Change` in its example payloads. The entity half covers every entity type available through the API on **your** site, including custom entities (`CustomEntity01`...) and custom non-project entities, so there is no fixed list. Get the full set for a site from its schema via the REST or Python API, and match on the suffix in code.

| Event | Triggered when | Common use |
|-------|----------------|-----------|
| `Shotgun_Shot_New` | A Shot is created | Create matching records in your pipeline |
| `Shotgun_Shot_Change` | A field on a Shot changes | Sync status, cut info, descriptions |
| `Shotgun_Asset_New` / `Shotgun_Asset_Change` | An Asset is created / changed | Asset-management sync |
| `Shotgun_Task_Change` | A field on a Task changes (status, assignee...) | Notify artists, update schedules |
| `Shotgun_Version_New` | A Version (a review submission) is created | Kick off transcodes, review notifications |
| `Shotgun_Note_New` | A Note is created | Forward feedback to chat |
| `Shotgun_Playlist_Retirement` | A Playlist is deleted (moved to trash) | Clean up mirrored data |
| `Shotgun_Playlist_Revival` | A Playlist is restored from trash | Restore mirrored data |

`_Change` fires for updates **after** creation only. Autodesk: "A Webhook delivery will not occur when subscribed to a field update for the initial creation operation of that entity". A create doesn't also produce per-field `_Change` deliveries.

Webhooks are not available for API Users, Event Log Entries, or Connection entities (internal relationship entities, usually with `Connection` in the name).

### Custom events (the complete published list)

These 40 names are the full "Custom events available for Webhook subscriptions" list, with the inconsistent prefixes kept as Autodesk publishes them. "CRS" is the Client Review Site; "PAT" is a personal access token.

```
ClientUser_FailedLogin
ClientUser_Login
ClientUser_Logout
CRS_HumanUser_Thumbnail_Access_By_Client
CRS_PlaylistShare_Create
CRS_PlaylistShare_Revoke
CRS_Preferences_Change
CRS_Version_Media_Download
CRS_Version_Thumbnail_Access_By_Client
SG_RV_Session_Validate_Success
ShotGrid_Invitation
ShotGrid_PAT_Added
ShotGrid_PAT_Exchanged
ShotGrid_PAT_Removed
Shotgun_ActionMenuItem_Triggered
Shotgun_CutSupportDataMigration_data_migration
Shotgun_CutSupportDataMigration_disable_cutversionconnection
Shotgun_CutSupportDataMigration_schema_cleanup
Shotgun_DisplayColumn_Delete
Shotgun_ImportApp_Complete
Shotgun_ImportApp_Failed
Shotgun_ImportApp_Start
Shotgun_NotesApp_Summary_Email
Shotgun_Nsx_Support_Ticket
Shotgun_PageSetting_Change
Shotgun_PermissionRuleSet_ChangeRule
Shotgun_PermissionRuleSet_DeleteRule
Shotgun_PermissionRuleSet_NewRule
Shotgun_Preferences_Change
Shotgun_ProjectConfiguration_Update
Shotgun_Reading_Change
Shotgun_Review_Tools_Version_View
Shotgun_User_FailedLogin
Shotgun_User_Login
Shotgun_User_Logout
Shotgun_User_PasswordChange
Shotgun_ValidationRule_Create
Shotgun_Webhook_Created
Shotgun_Webhook_Deleted
Shotgun_Webhook_Updated
```

- Check this list **before** the lifecycle pattern. `Shotgun_PageSetting_Change`, `Shotgun_Preferences_Change` and `Shotgun_Reading_Change` also match `Shotgun_<X>_Change`.
- `Shotgun_Webhook_Created/Updated/Deleted` can feed a loop if your handler edits webhooks.
- Some other event-log types (`Shotgun_Attachment_View`, `Shotgun_Big_Query`, `Toolkit_*`) exist in the event log but are not listed as webhook-subscribable.

### `Test_Connection` (not subscribable, but you will receive it)

The webhook's **Test Connection** button sends a synthetic delivery that is in neither group above. It is the first thing most people trigger, so handle it before you route anything else:

```json
{
  "data": {
    "deliveries": [
      {
        "id": "947.476.0",
        "event_log_entry_id": 335223354,
        "event_type": "Test_Connection",
        "operation": "test_connection",
        "user": { "type": "HumanUser", "id": 88 },
        "entity": { "type": null, "id": 0 },
        "project": { "type": "Project", "id": 0 },
        "meta": {
          "type": "test_connection",
          "entity_type": "null",
          "entity_id": "null",
          "hook_id": "085512eb-0c62-4e98-bd36-386bb6579e2d"
        },
        "created_at": "2024-03-11 16:22:46.098513",
        "attribute_name": null,
        "session_uuid": null,
        "delivery_id": "6d0a3bcd-22d9-4321-940f-43bb92fdf6cf"
      }
    ]
  },
  "timestamp": "2024-03-11T16:22:46Z"
}
```

It is still signed, so verify it like any other delivery. Then stop: Autodesk's advice is "handle such test events gracefully (return status 200) and skip any processing on your end." Two shapes to watch: `entity.type` is `null` and `entity.id` is `0` (no real record), and `meta.entity_type` / `meta.entity_id` are the **string** `"null"`, not JSON null. The documented sample arrives batched (`data.deliveries`) because that webhook had batching on; it follows the webhook's own setting like everything else, so normalise rather than special-casing the shape.

## What Does the Payload Look Like?

### Default (one delivery per request)

```json
{
  "data": {
    "id": "11777.3065.0",
    "meta": {
      "type": "attribute_change",
      "entity_id": 1246,
      "new_value": "*Add fog and mist with depth",
      "old_value": "*Add fog and mist.",
      "entity_type": "Shot",
      "attribute_name": "description",
      "field_data_type": "text"
    },
    "user": { "id": 88, "type": "HumanUser" },
    "entity": { "id": 1246, "type": "Shot" },
    "project": { "id": 122, "type": "Project" },
    "operation": "update",
    "created_at": "2022-02-01 20:53:08.523887",
    "event_type": "Shotgun_Shot_Change",
    "delivery_id": "3a5de4ee-8f05-4eac-b537-611e845352fc",
    "session_uuid": "dd6a1d6a-83a0-11ec-8826-0242ac110006",
    "attribute_name": "description",
    "event_log_entry_id": 545175
  },
  "timestamp": "2022-02-01T20:53:09Z"
}
```

### Batched ("Deliver in Batched Format")

Up to 50 pending deliveries per request. "When batching is enabled, a `deliveries` key is always present, even if there is only 1 event in the batch." Each element has the same fields as the default `data`, though the docs' batched examples leave out `delivery_id`.

```json
{
  "timestamp": "2021-02-22T18:04:40.140Z",
  "data": {
    "deliveries": [
      { "id": "170.141.0", "event_log_entry_id": 480850, "event_type": "Shotgun_Asset_Change", "...": "..." },
      { "id": "170.141.1", "...": "..." }
    ]
  }
}
```

Normalise with `body.data.deliveries ?? [body.data]` (check `Array.isArray`). Don't use the `x-sg-event-batch-*` headers to decide, because they appear on non-batched deliveries too. (The docs' batched sample has a trailing comma; that is a documentation typo.)

### Delivery fields

| Field | Notes |
|-------|-------|
| `id` | Dotted string such as `"11777.3065.0"`. Not a UUID or integer; keep it a string. |
| `event_log_entry_id` | Integer EventLogEntry ID. Use it to fetch the full event through the API. |
| `event_type` | See above. Route on this. |
| `operation` | `"update"` is the only value shown in the docs. Create/delete/revive deliveries carry their own values, which aren't spelled out, so route on the `event_type` suffix. |
| `user` | `{ "type": "HumanUser", "id": 88 }`. Other user entity types exist for API scripts and client users. |
| `entity` | `{ "type": "<EntityType>", "id": N }`, the affected record. |
| `project` | `{ "type": "Project", "id": N }`. May be absent or null for non-project entities and site-level events. |
| `meta` | Event detail. For attribute changes: `type` (`"attribute_change"`), `attribute_name`, `entity_type`, `entity_id`, `field_data_type`, `old_value`, `new_value`. `meta.type` varies by operation; `attribute_change` is the documented value, so read it defensively. |
| `meta.old_value` / `new_value` | Polymorphic: string, number, `null` or an object (attachment/URL fields carry an object with `url`, `display_name`, ...). May also be **absent**, see the size cap below. |
| `created_at` | `"2022-02-01 20:53:08.523887"`: space-separated, microseconds, **no timezone**. Not ISO 8601. |
| `attribute_name` | Repeated at delivery level for attribute changes; absent otherwise. |
| `session_uuid` | Browser session that made the change, or `null` for API changes. Can be passed to the Python API so open browser sessions show your updates. |
| `delivery_id` | UUID, same as the `x-sg-delivery-id` header. In the default example; not in the batched ones. |
| `warning` | Only on oversized payloads. |

Envelope `timestamp` is ISO 8601 in UTC, with or without milliseconds (`2022-02-01T20:53:09Z`, `2021-02-22T18:04:40.140Z`).

### Parsing `created_at` safely

The docs don't give a timezone. In their example it lines up with the UTC envelope `timestamp` a second later, so UTC is a reasonable assumption, but it is an assumption.

```javascript
// "2022-02-01 20:53:08.523887" -> Date (assumes UTC; JS Dates hold milliseconds only)
const parseCreatedAt = (s) => new Date(s.replace(' ', 'T').slice(0, 23) + 'Z');
```

```python
from datetime import datetime, timezone

def parse_created_at(s: str) -> datetime:
    fmt = "%Y-%m-%d %H:%M:%S.%f" if "." in s else "%Y-%m-%d %H:%M:%S"
    return datetime.strptime(s, fmt).replace(tzinfo=timezone.utc)  # assumes UTC
```

## Gotchas Worth Knowing

- **1 MB cap.** "Any event triggered in ShotGrid that would result in a payload size larger than 1 megabyte will have its `new_value` and `old_value` keys removed, and a `warning` key added". Check for `warning`, never read `new_value` unconditionally, and re-fetch the EventLogEntry by `event_log_entry_id` if you need the values.
- **Thumbnails arrive twice.** A thumbnail upload produces two `Shotgun_<Entity>_Change` events on the `image` field: the first with `meta.is_transient: true` (URL not ready yet), then one with `is_transient: false`. Act on the second. (Source: Autodesk's shotgunEvents wiki, Technical Overview.)
- **Replay is manual, and only for failed deliveries.** Select them on the webhook's page and choose **Redeliver Selected**; the REST API can list and redeliver them too. There is no backfill of deliveries that were never attempted (e.g. events from before the webhook existed, or while it was disabled) — reconcile those from EventLogEntries through the REST or Python API.
- **No retry schedule is published.** Deliveries can repeat. Deduplicate on `delivery_id` / `x-sg-delivery-id`, or for batched elements on `id` / `event_log_entry_id`.

## Full Event Reference

See Autodesk's [Webhooks guide](https://help.autodesk.com/view/SGDEV/ENU/?guid=SGD_we_webook_guides_html) and the [shotgunEvents event types](https://github.com/shotgunsoftware/shotgunEvents/wiki/Technical_Overview#event-types).
