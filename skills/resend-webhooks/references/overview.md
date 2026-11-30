# Resend Webhooks Overview

## What Are Resend Webhooks?

Resend uses webhooks to notify your application when email events occur. Instead of polling the API for delivery status, Resend sends HTTP POST requests to your configured endpoint URL whenever something happens—like an email being delivered, bounced, or opened.

Resend uses [Svix](https://www.svix.com/) as its webhook delivery infrastructure, which means webhook signatures use the Svix format (svix-id, svix-timestamp, svix-signature headers).

## Webhook Types

Resend's [event types](https://resend.com/docs/webhooks/event-types) cover outbound email, inbound email, and changes to domains, contacts, suppressions, topics and inboxes (`domain.*`, `contact.*`, `suppression.*`, `topic.*`, `inbox.*`). The email events are the ones most integrations start with:

### Outbound Email Events

Track the lifecycle of emails you send through Resend:

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `email.sent` | The API request succeeded; Resend will attempt delivery | Update send status, start delivery tracking |
| `email.delivered` | Email delivered to recipient's mail server | Confirm delivery, update records |
| `email.delivery_delayed` | Delivery is temporarily delayed | Monitor delivery health |
| `email.bounced` | Recipient's mail server permanently rejected the email | Remove invalid addresses, notify sender |
| `email.complained` | Recipient marked as spam | Unsubscribe user, prevent future sends |
| `email.opened` | Recipient opened the email | Track engagement metrics |
| `email.clicked` | Recipient clicked a link | Track engagement, attribution |
| `email.failed` | Email failed to send because of an error | Alert on quota, domain or API key problems |
| `email.suppressed` | Resend suppressed the email | Find addresses Resend won't send to |
| `email.scheduled` | Email is scheduled to be sent | Track scheduled sends |

### Inbound Email Events

Receive and process emails sent to your domain:

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `email.received` | Email arrives at your receiving domain | Support tickets, email parsing, forwarding |

**Important:** The `email.received` webhook contains metadata only (sender, recipient, subject, attachment info). To get the email body and attachment content, you must call the Resend API separately.

## Event Payload Structure

All Resend webhook events share a common structure: `type`, `created_at` and `data`. This is Resend's example `email.delivered` body:

```json
{
  "type": "email.delivered",
  "created_at": "2026-02-22T23:41:12.126Z",
  "data": {
    "broadcast_id": "8b146471-e88e-4322-86af-016cd36fd216",
    "created_at": "2026-02-22T23:41:11.894Z",
    "email_id": "56761188-7520-42d8-8898-ff6fc54ce618",
    "message_id": "<111-222-333@email.example.com>",
    "from": "Acme <onboarding@resend.dev>",
    "to": ["delivered@resend.dev"],
    "subject": "Sending this example",
    "template_id": "43f68331-0622-4e15-8202-246a0388854b",
    "tags": {
      "category": "confirm_email"
    }
  }
}
```

### Inbound Email Payload (`email.received`)

Resend's example `email.received` body:

```json
{
  "type": "email.received",
  "created_at": "2026-02-22T23:41:12.126Z",
  "data": {
    "email_id": "56761188-7520-42d8-8898-ff6fc54ce618",
    "created_at": "2026-02-22T23:41:11.894Z",
    "from": "onboarding@resend.dev",
    "to": ["delivered@resend.dev"],
    "bcc": [],
    "cc": [],
    "received_for": ["forwarded@example.com"],
    "message_id": "<111-222-333@email.example.com>",
    "subject": "Sending this example",
    "attachments": [
      {
        "id": "2a0c9ce0-3112-4728-976e-47ddcd16a318",
        "filename": "avatar.png",
        "content_type": "image/png",
        "content_disposition": "inline",
        "content_id": "img001"
      }
    ]
  }
}
```

**Note:** The `email.received` payload does not include the email body or attachment content. Use the Receiving API to fetch these:

```javascript
// Get email body
const { data: email } = await resend.emails.receiving.get(event.data.email_id);
console.log(email.html);  // HTML body
console.log(email.text);  // Plain text body

// Get attachments
const { data: attachments } = await resend.emails.receiving.attachments.list({
  emailId: event.data.email_id
});
```

## Key Fields

- `type` - The event type (e.g., `email.delivered`)
- `created_at` - When the webhook event was created (ISO 8601); use it to order events
- `data.email_id` - The email's ID, shared by every event for that email (use it for API calls, not deduplication)
- `data.from` - Sender email address
- `data.to` - Recipient email address(es)

## Delivery Guarantees

- Webhooks are delivered at least once, so you may receive duplicates. Deduplicate on the `svix-id` header, which retries keep.
- Delivery order isn't guaranteed; an `email.opened` can arrive before `email.delivered`.
- If your endpoint doesn't return a 200, Resend retries: immediately, then after 5 seconds, 5 minutes, 30 minutes, 2 hours, 5 hours, 10 hours and 10 hours.
- A webhook that keeps failing is disabled and your team is emailed. Re-enable it on the Webhooks page, then replay events from the dashboard or the Replay Event API.

## Full Documentation

For the complete event reference, see [Resend's webhook documentation](https://resend.com/docs/webhooks).
