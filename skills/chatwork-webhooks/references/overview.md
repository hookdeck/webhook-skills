# Chatwork Webhooks Overview

## What Are Chatwork Webhooks?

Chatwork webhooks push events from the rooms you belong to (group chats, direct chats and My Chat) to your server in real time, so you don't have to poll the Chatwork API. They are the usual way to build an interactive Chatwork bot. Chatwork sends an HTTPS `POST` with `Content-Type: application/json` and `User-Agent: ChatWork-Webhook/<version>` to the Webhook URL you configure.

- Up to **5 webhooks per account**.
- Each webhook is either a **room event** webhook (one room ID; message created and/or message updated) or an **account event** webhook (mentions to you).
- The Webhook URL must start with `https://`.

## Common Event Types

| `webhook_event_type` | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `message_created` | A message is posted in the watched room | Bots, logging, forwarding messages to other tools |
| `message_updated` | A message in the watched room is edited | Keep a stored copy in sync |
| `mention_to_me` | Someone mentions your account (`[To:your_account_id]`) | Bots that answer when addressed |

Those are the only event types Chatwork documents. Respond `200` to anything else too.

## Event Payload Structure

Every request has the same envelope:

| Field | Type | Description |
|-------|------|-------------|
| `webhook_setting_id` | string | ID of the webhook setting that produced this event |
| `webhook_event_type` | string | `message_created`, `message_updated` or `mention_to_me` |
| `webhook_event_time` | integer | When Chatwork's webhook system recorded the event (Unix seconds) |
| `webhook_event` | object | The event object for that type |

`mention_to_me` example (from Chatwork's docs):

```json
{
  "webhook_setting_id": "12345",
  "webhook_event_type": "mention_to_me",
  "webhook_event_time": 1498028130,
  "webhook_event": {
    "from_account_id": 123456,
    "to_account_id": 1484814,
    "room_id": 567890123,
    "message_id": "789012345",
    "body": "[To:1484814]おかずはなんですか？",
    "send_time": 1498028125,
    "update_time": 0
  }
}
```

`message_created` and `message_updated` share one event object:

```json
{
  "message_id": "789012345",
  "room_id": 567890123,
  "account_id": 1484814,
  "body": "お客様とのランチミーティング用のお弁当、発注完了しました。",
  "send_time": 1498028120,
  "update_time": 0
}
```

- `message_id` is a **string**; `room_id` and the account IDs are integers.
- `update_time` is `0` until the message is edited.
- `message_created` uses `account_id` (the sender); `mention_to_me` uses `from_account_id` and `to_account_id`.
- `body` is Chatwork message notation (for example `[To:1484814]`, `[rp aid=... to=...]`), not plain text.

## Delivery Behavior

- Chatwork **never retries** a failed delivery.
- Respond `200` within **10 seconds** (Chatwork says this value may change). Queue slow work.
- The response body may be at most **2,048 bytes**; a longer body counts as an error.
- **Failure limit:** if the error rate rises, Chatwork switches the webhook to disabled. Re-enable it on the webhook's edit page.
- There is no event ID header. To deduplicate, use `webhook_setting_id` + `webhook_event_type` + `message_id` + `update_time`.
- If your bot posts in a watched room, its own messages arrive as `message_created` too. Skip events whose `account_id` is the bot's account to avoid reply loops.

## Full Event Reference

See [Chatwork's webhook documentation](https://developer.chatwork.com/docs/webhook) (Japanese).
