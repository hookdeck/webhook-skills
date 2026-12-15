# AhaSend Webhooks Overview

## What Are AhaSend Webhooks?

[AhaSend](https://ahasend.com) is a European transactional email service (REST API, SMTP relay and Campaign Builder). Its webhooks send email delivery, engagement, suppression, contact and domain events to your application as HTTP `POST` requests with a JSON body. Every request carries [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks) security headers (`webhook-id`, `webhook-timestamp`, `webhook-signature`); see [verification.md](verification.md).

Inbound routing (parsed incoming email forwarded to your app) is a separate feature with its own `message.routing` event and `aha-rsec-` secret. It is signed the same way.

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `message.delivered` | The recipient's mail server accepts the message | Mark the message delivered in your app |
| `message.bounced` | The recipient server rejects the message, or a later bounce notice arrives | Flag the address, stop sending, alert the user |
| `message.failed` | Message delivery fails (for example after the retry window is exhausted) | Mark the send failed, retry by another channel |
| `message.opened` | The tracking image is requested (open tracking on) | Engagement analytics |
| `message.clicked` | A tracked link is requested (click tracking on) | Engagement analytics, attribution |
| `suppression.created` | A suppression is created or gets a new reason | Sync your own do-not-send list |

The examples in this skill handle the six events above and log everything else.

### All event types

| Event | Filter flag | Fires when |
|-------|-------------|------------|
| `message.reception` | `on_reception` | A message is accepted |
| `message.delivered` | `on_delivered` | The recipient server accepts the message |
| `message.transient_error` | `on_transient_error` | A delivery attempt has a temporary failure |
| `message.failed` | `on_failed` | Message delivery fails |
| `message.bounced` | `on_bounced` | The recipient server rejects the message |
| `message.suppressed` | `on_suppressed` | A suppression prevents sending |
| `message.opened` | `on_opened` | The tracking image is requested |
| `message.clicked` | `on_clicked` | A tracked link is requested |
| `message.unsubscribed` | `on_unsubscribed` | A recipient unsubscribes from a campaign email |
| `message.complained` | `on_complained` | A campaign email is reported as spam |
| `suppression.created` | `on_suppression_created` | A suppression is created or gets a new reason |
| `suppression.deleted` | `on_suppression_deleted` | A suppression is deleted |
| `domain.dns_error` | `on_dns_error` | A sending domain has a DNS error |
| `domain.sending_type_changed` | `on_sending_type_changed` | A domain's sending type changes between `transactional` and `marketing` |
| `contact.created` / `contact.updated` / `contact.deleted` | `on_contact_*` | A contact changes (marketing features) |
| `contact.added_to_list` / `contact.removed_from_list` | `on_contact_*` | A list membership changes |
| `contact.subscribed` / `contact.unsubscribed` / `contact.complained` | `on_contact_*` | A contact's subscription state changes |

## Event Payload Structure

```json
{
  "type": "message.bounced",
  "webhook_id": "abe11757-2886-4b55-96f1-0e0afc95795a",
  "timestamp": "2024-05-06T10:05:16.687031577Z",
  "data": {
    "account_id": "4cdd7bdd-294e-4762-892f-83d40abf5a87",
    "event": "on_bounced",
    "from": "sender@example.com",
    "recipient": "recipient@example.com",
    "subject": "Welcome to our service",
    "message_id_header": "<message-id-12345@localhost>",
    "id": "019a0c3e-7c3e-7b2a-9d4e-5f6a7b8c9d0e",
    "delivery_attempt": {
      "classification": "InvalidRecipient",
      "smtp_code": 550,
      "enhanced_status_code": "5.1.1",
      "response": "The email account that you tried to reach does not exist",
      "command": "RCPT TO"
    }
  }
}
```

- `type` is the event type: dispatch on it.
- `webhook_id` in the **payload** identifies the configured webhook (routes use `route_id`). The `webhook-id` **header** identifies the delivery across retries; deduplicate on the header.
- `timestamp` is when the event happened. Events can arrive out of order; order them by this field.
- For message events, `data.id` is the message ID (the `id` returned by the send API), the same for every event of one message. `message.clicked` adds `data.url`; opens and clicks carry `user_agent`, `ip` and `is_bot`.
- `delivery_attempt` (SMTP diagnostics) can appear on `message.delivered`, `message.transient_error` and direct SMTP `message.bounced` rejections. It is absent for out-of-band bounces and for `message.failed` after retry exhaustion, so treat it as optional.
- Campaign messages also carry `campaign_id`, `list_id` and `segment_id`. Contact and suppression events carry `origin` (`recipient`, `api`, `dashboard`, `system`; keep a fallback for new values).

## Delivery and Retries

- Each attempt times out after **5 seconds**. Only 2xx counts as success.
- Webhooks get **6 attempts** in all over about 16 minutes (delay before retry n is roughly n^4 seconds). Routes get 12 attempts over about 11 hours.
- After more than 100 consecutive failed attempts the webhook is disabled and account users are emailed.
- Redirects 301/302/303 turn the POST into a GET without a body: register the final URL.
- Return 2xx for verified event types you don't handle and for deliveries you already processed.

## Full Event Reference

For the complete list of events and payloads, see [AhaSend's webhook event reference](https://ahasend.com/docs/api-reference/webhooks) and the [retry policy](https://ahasend.com/docs/api-reference/webhooks/retry-policy).
