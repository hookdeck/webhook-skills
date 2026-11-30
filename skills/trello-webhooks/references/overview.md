# Trello Webhooks Overview

## What Are Trello Webhooks?

Trello webhooks notify your application when something changes on a model you are
watching — a **board**, **card**, **list**, or **member**. When an action occurs on
that model (or any of its children — e.g. a card on a watched board), Trello sends an
HTTP `POST` with a JSON payload to your registered `callbackURL`.

Unlike many providers, Trello webhooks are created **only via the REST API** (there is
no dashboard toggle), and each webhook watches exactly **one model** identified by
`idModel`. To watch a whole board, register a webhook on the board's ID.

## Event Payload Structure

Every delivery contains three top-level objects:

```json
{
  "action": {
    "id": "51f9424bcd6e040f3c002412",
    "idMemberCreator": "4fc78a59a885233f4b349bd9",
    "data": {
      "board": {
        "name": "Trello Development",
        "id": "4d5ea62fd76aa1136000000c"
      },
      "card": {
        "idShort": 1458,
        "name": "Webhooks",
        "id": "51a79e72dbb7e23c7c003778"
      },
      "voted": true
    },
    "type": "voteOnCard",
    "date": "2013-07-31T16:58:51.949Z",
    "memberCreator": {
      "id": "4fc78a59a885233f4b349bd9",
      "avatarHash": "00000000000000000000000000000000",
      "fullName": "Example Member",
      "initials": "EM",
      "username": "examplemember"
    }
  },
  "model": {
    "id": "4d5ea62fd76aa1136000000c",
    "name": "Trello Development",
    "desc": "Trello board used by the Trello team to track work on Trello.  How meta!\n\nThe development of the Trello API is being tracked at https://trello.com/api\n\nThe development of Trello Mobile applications is being tracked at https://trello.com/mobile",
    "closed": false,
    "idOrganization": "4e1452614e4b8698470000e0",
    "pinned": true,
    "url": "https://trello.com/b/nC8QJJoZ/trello-development",
    "prefs": {
      "permissionLevel": "public",
      "voting": "public",
      "comments": "public",
      "invitations": "members",
      "selfJoin": false,
      "cardCovers": true,
      "canBePublic": false,
      "canBeOrg": false,
      "canBePrivate": false,
      "canInvite": true
    },
    "labelNames": {
      "yellow": "Infrastructure",
      "red": "Bug",
      "purple": "Repro'd",
      "orange": "Feature",
      "green": "Mobile",
      "blue": "Verified"
    }
  },
  "webhook": {
    "id": "5f5ea62fd76aa1136003300c",
    "description": "My Webhook",
    "idModel": "4d5ea62fd76aa1136000000c",
    "callbackURL": "https://mysite.com/callback",
    "active": true,
    "consecutiveFailures": 0,
    "firstConsecutiveFailDate": "null"
  }
}
```

This is the example from Trello's webhooks guide, a `voteOnCard` action on a board,
with the member's name, initials, username and avatar hash replaced by placeholders.

- **`action`** — what happened. `action.type` is the event name; `action.data`
  contains the affected board/list/card; `action.memberCreator` is who did it.
- **`model`** — the object being watched (the one whose `id` you passed as `idModel`).
- **`webhook`** — the webhook configuration, including failure tracking.

## Common Event Types

The event name lives at `action.type` in the payload — there is **no event header**.

| `action.type` | Triggered When | Common Use Cases |
|---------------|----------------|------------------|
| `createCard` | A card is created | Sync new work items, trigger automation |
| `updateCard` | A card is moved, renamed, given a due date, or archived | Track status changes, mirror to other tools |
| `deleteCard` | A card is deleted | Clean up linked records |
| `commentCard` | A comment is added | Notify stakeholders, log discussion |
| `addAttachmentToCard` | An attachment is added | Ingest files, scan links |
| `addMemberToCard` | A member is assigned to a card | Reassign, notify the assignee |
| `createList` | A list is created | Mirror board structure |
| `updateList` | A list is renamed, moved, or archived | Keep column mappings in sync |
| `addMemberToBoard` | A member joins the board | Provision access |
| `removeMemberFromBoard` | A member is removed | Deprovision access |
| `updateBoard` | The board is renamed or reconfigured | Update cached metadata |

> **Tip**: `updateCard` covers many distinct changes. Inspect `action.data.old` and
> `action.data.card` to see exactly what changed (e.g. `action.data.listAfter` /
> `action.data.listBefore` for a card moved between lists).

## Delivery, Retries, and Auto-Disable

- Trello retries a failed delivery **3 times** with backoff (**30s, 60s, 120s**), then
  stops.
- A webhook is **auto-disabled** only when it has failed for **30 days** *and* more than
  **1,000 times** in a row. A single successful response resets both counts.
- A **`410 Gone`** response deletes the webhook, and so does revoking or expiring the
  token it belongs to (for OAuth 2.0 webhooks, revoking the member's grant).
- Respond `200` quickly and do heavy work asynchronously.

## Full Event Reference

For the complete list of action types, see
[Trello action types](https://developer.atlassian.com/cloud/trello/guides/rest-api/action-types/)
and the [Trello webhooks guide](https://developer.atlassian.com/cloud/trello/guides/rest-api/webhooks/).
