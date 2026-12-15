# Trengo Webhooks Overview

## What Are Trengo Webhooks?

[Trengo](https://trengo.com) is an omnichannel customer-service inbox (email, WhatsApp, chat, voice, social). Webhooks let Trengo notify your application when something happens, such as a new message or a voice call, instead of polling the REST API. Each webhook is configured with **one type** and **one URL**.

## Request Format

```http
POST /webhooks/trengo?type=INBOUND HTTP/1.1
Content-Type: application/x-www-form-urlencoded
Trengo-Signature: 1569508124;1298b36aefaeb7e0e93073744b954266515b69304b3dfe044cbf7203525061f4

message_id=901&ticket_id=4521&contact_id=77&message=Hi&contact_name=Jane+Doe&channel_id=12
```

- Bodies are **form-encoded** (Trengo's sample parses them with `express.urlencoded`). Nested data uses bracketed field names, e.g. `referral[source_type]` and `referral[ctwa_clid]`
- Most payloads **don't include the webhook type**. Only `WHATSAPP_MESSAGE_DELIVERY_FAILED` and `WHATSAPP_MESSAGE_READ` list a `type` field. To know what you received, give each webhook its own URL (the `?type=` above is a label you add, not something Trengo sends)
- `?type=` and other query parameters are not covered by the signature

## Webhook Types

| Type | Triggered when |
|------|----------------|
| `INBOUND` | An inbound message is received |
| `OUTBOUND` | An outbound message is sent |
| `NOTE` | An internal message is created |
| `TICKET_LABEL_ADDED` | A label is added to a ticket |
| `TICKET_LABEL_DELETED` | A label is removed from a ticket |
| `TICKET_CREATED` | A ticket is created |
| `TICKET_ASSIGNED` | A ticket is assigned to an agent |
| `TICKET_CLOSED` | A ticket is closed |
| `TICKET_MERGED` | A ticket is merged into another one |
| `TICKET_REOPENED` | A ticket is reopened |
| `TICKET_MARKED_AS_SPAM` | A ticket is marked as spam |
| `TICKET_UNMARKED_AS_SPAM` | A ticket is unmarked as spam |
| `VOICE_CALL_STARTED` | A voice call has started |
| `VOICE_CALL_ENDED` | A voice call has ended |
| `VOICE_CALL_RECORDED` | A voice call has been recorded |
| `VOICE_CALL_MISSED` | A voice call is missed |
| `VOICE_CALL_ROUTE_NUMBER` | An IVR action is sent |
| `WHATSAPP_MESSAGE_DELIVERY_FAILED` | A WhatsApp message failed to deliver |
| `WHATSAPP_MESSAGE_READ` | A WhatsApp message is read |
| `FIRST_HUMAN_REPLY_TIME_CALCULATED` | First human reply time is calculated |
| `CONTACT_CREATED` | A contact is created |
| `CONTACT_UPDATED` | A contact is updated |
| `CONTACT_DELETED` | A contact is deleted |

## Payload Fields

| Type | Fields |
|------|--------|
| `INBOUND` | `message_id`, `ticket_id`, `contact_id`, `message`, `contact_name`, `contact_email`, `contact_identifier` (phone), `channel_id`, `parent_message_id`, `parent_ticket_id` (WhatsApp replies/reactions), `referral[...]` (click-to-WhatsApp ads, TikTok referrals) |
| `OUTBOUND` | `message_id`, `ticket_id`, `message`, `user_id`, `user_name`, `user_email`, `contact_id`, `contact_name`, `contact_email`, `contact_identifier`, `channel_id` |
| `NOTE` | `message_id`, `ticket_id`, `message`, `user_id`, `user_name`, `user_email` |
| `TICKET_LABEL_ADDED` / `_DELETED` | `ticket_id`, `label_id`, `label_name` |
| `TICKET_CREATED`, `TICKET_CLOSED`, `TICKET_MARKED_AS_SPAM`, `TICKET_UNMARKED_AS_SPAM` | `ticket_id` |
| `TICKET_ASSIGNED` | `ticket_id`, `user_id`, `user_name`, `user_email`, `team_id`, `team_name`, `assigned_to` (`TEAM` or `USER`) |
| `TICKET_MERGED` | `ticket_id`, `merged_and_deleted_ticket_id` |
| `TICKET_REOPENED` | `ticket_id`, `status` (`OPEN` or `ASSIGNED`) |
| `VOICE_CALL_STARTED` / `_ENDED` / `_RECORDED` | `channel_id`, `ticket_id`, `contact_id`, `direction` (`INBOUND`/`OUTBOUND`), `from`, `to`, `user_id`, `user_name`, `user_email`, plus `duration` (ended, recorded) and `recording_url` (recorded) |
| `VOICE_CALL_MISSED` | `channel_id`, `ticket_id`, `contact_id`, `from`, `to`, `duration`, `recording_url`, `failure_reason` (`NO_BALANCE`, `OUTSIDE_BUSINESS_HOURS`, `FULL_QUEUE`, `QUEUE_TIME_EXCEEDED`, `NO_AGENTS_AVAILABLE`) |
| `VOICE_CALL_ROUTE_NUMBER` | `channel_id`, `ticket_id`, `contact_id`, `ivr_menu_route_number_id`, `ivr_menu_id`, `action`, `trigger`, `team_id`, `target_ivr_menu_id`, `phone_number` |
| `WHATSAPP_MESSAGE_DELIVERY_FAILED` | `type`, `message_id`, `ticket_id`, `is_first_message`, `channel_id`, `contact_id`, `contact_phone`, `whatsapp_message_id`, `errors` (`code`, `title`) |
| `WHATSAPP_MESSAGE_READ` | `type`, `message_id`, `ticket_id`, `is_first_message`, `channel_id`, `contact_id`, `contact_phone`, `whatsapp_message_id`, `read_at` |
| `FIRST_HUMAN_REPLY_TIME_CALCULATED` | `ticket_id`, `first_human_response_time_with_business_hours`, `first_human_response_time_without_business_hours` (seconds) |
| `CONTACT_CREATED` / `_UPDATED` | `contact_id`, `name`, `email`, `phone` |
| `CONTACT_DELETED` | `contact_id` |

Form values arrive as strings (`ticket_id=4521`), so convert IDs yourself.

## Delivery and Retries

Trengo's developer docs don't describe retries, timeouts or delivery IDs. Respond 2xx quickly, process asynchronously, and make handlers idempotent (e.g. key on `message_id` for message webhooks).

## Full Event Reference

- [Configuring webhooks](https://developers.trengo.com/docs/configuration) (types and triggers)
- [Event payload](https://developers.trengo.com/docs/payload) (fields per type)
