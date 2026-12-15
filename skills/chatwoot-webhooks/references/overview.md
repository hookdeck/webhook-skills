# Chatwoot Webhooks Overview

## What Are Chatwoot Webhooks?

Chatwoot is an open-source customer support / omnichannel inbox. Account webhooks are HTTP callbacks set up per account under **Settings → Integrations → Webhooks**. Chatwoot sends a `POST` with a JSON body to each configured URL when a subscribed event happens (a message is created, a conversation changes status, and so on). An account can have several webhooks, each subscribed to its own set of events.

Every payload carries an `event` field naming the event; the rest of the body is the object the event is about (message, conversation, contact, ...). Dispatch on `event`.

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `message_created` | A message is created in a conversation | Mirror messages to another system, trigger bots or notifications |
| `message_updated` | A message is updated | Keep mirrored messages in sync |
| `conversation_created` | A new conversation is created | Create a ticket or CRM activity |
| `conversation_updated` | Any attribute of a conversation changes | Sync assignee, labels, custom attributes (`changed_attributes`) |
| `conversation_status_changed` | A conversation's status changes | React to `resolved`, `open`, `pending`, `snoozed` |
| `contact_created` | A contact is created | Sync contacts to a CRM |
| `contact_updated` | A contact is updated | Keep CRM contacts in sync |
| `webwidget_triggered` | A visitor opens the live-chat widget | Track widget engagement |
| `conversation_typing_on` | An agent starts typing (`is_private` for notes) | Live typing indicators in another UI |
| `conversation_typing_off` | An agent stops typing or leaves the conversation | Live typing indicators |

Chatwoot's webhook model also accepts `inbox_created`, `inbox_updated`, `article_created`, `article_updated` and `article_deleted` (Help Center articles). These are not described in the user guide yet; treat their payloads as subject to change.

The examples handle `message_created`, `conversation_created` and `conversation_status_changed`, and log everything else.

## Event Payload Structure

### `message_created` / `message_updated`

```json
{
  "event": "message_created",
  "id": 42,
  "content": "Hi",
  "created_at": "2020-03-03 13:05:57 UTC",
  "message_type": "incoming",
  "content_type": "text",
  "content_attributes": {},
  "private": false,
  "source_id": null,
  "sender": { "id": 1, "name": "contact-name", "type": "contact" },
  "conversation": { "id": 7, "display_id": 7, "status": "open" },
  "inbox": { "id": 1, "name": "Website" },
  "account": { "id": 1, "name": "Chatwoot" }
}
```

- `message_type`: `incoming` (from the contact), `outgoing` (from an agent), `activity` or `template`.
- `private: true` marks an internal note, not a message to the customer.

### `conversation_created` / `conversation_updated` / `conversation_status_changed`

```json
{
  "event": "conversation_status_changed",
  "id": 7,
  "inbox_id": 1,
  "status": "resolved",
  "channel": "Channel::WebWidget",
  "can_reply": true,
  "messages": [],
  "meta": { "sender": { "id": 1, "name": "contact-name" }, "assignee": { "id": 3, "name": "Agent" } },
  "account": { "id": 1, "name": "Chatwoot" },
  "changed_attributes": [{ "status": { "previous_value": "open", "current_value": "resolved" } }]
}
```

- `id` is the conversation number shown in the dashboard (the display ID).
- `changed_attributes` is sent with `conversation_updated` (and with `conversation_status_changed` on current versions).

## Delivery

- Method: `POST`, `Content-Type: application/json`.
- Signed with `X-Chatwoot-Signature` and `X-Chatwoot-Timestamp` when the webhook has a secret (see [verification.md](verification.md)).
- `X-Chatwoot-Delivery` carries a unique delivery ID when available. Use it as an idempotency key.
- Respond `2xx` quickly and process asynchronously. Chatwoot's request timeout defaults to 5 seconds, and failed account-webhook deliveries are logged rather than retried (per Chatwoot's source), so put a queue such as Hookdeck in front if you can't afford to miss events.

## Full Event Reference

See [Chatwoot's webhook documentation](https://www.chatwoot.com/hc/user-guide/articles/1677693021-how-to-use-webhooks).
