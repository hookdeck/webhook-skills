# Salesforge Webhooks Overview

## What Are Salesforge Webhooks?

Salesforge (salesforge.ai) is an AI cold-outreach platform for email and LinkedIn sequences. A Salesforge webhook sends an HTTP `POST` to your URL when something happens in a sequence: an email is sent, a lead replies, an email bounces, a contact unsubscribes, and so on.

Things that shape how you build a receiver:

- **One event type per webhook.** Each webhook subscribes to exactly one `type`. To receive several events, register several webhooks (each gets its own signing secret). You can scope a webhook to specific `sequenceIds`, or leave it empty for every sequence in the workspace.
- **Only API-created webhooks are signed.** Webhooks created through the Salesforge API (`POST /workspaces/{workspaceID}/integrations/webhooks`) carry a signature. Webhooks created in the app UI, Zapier or Make are not signed yet.
- **No retries.** Salesforge's API reference says the endpoint "must be publicly reachable and answer 2xx: a failed delivery is not retried." Respond quickly and do heavy work asynchronously. Putting Hookdeck in front gives you queuing, retries and replay that Salesforge itself does not offer.
- **Deduplicate on the event ID.** The `X-SalesforgeAI-Webhook-Event-ID` header is both part of the signed content and the deduplication key.

## Common Event Types

The event name is in the body's `webhookInfo.type` field.

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `email_sent` | A sequence email is sent to a contact | Activity logging, CRM timeline sync |
| `email_replied` | A contact replies to an email (deprecated in favour of `lead_replied`, still delivered) | Route replies to sales reps, stop other outreach |
| `lead_replied` | A lead replies by email or LinkedIn on a multichannel sequence (supports a `labelIds` filter) | Reply routing, CRM updates |
| `email_bounced` | An email bounces | Mark the address invalid, clean lists |
| `contact_unsubscribed` | A contact unsubscribes | Suppress the contact in other systems |
| `email_opened` | A contact opens an email | Engagement scoring |
| `link_clicked` | A contact clicks a tracked link | Engagement scoring, intent signals |
| `label_changed` | A Primebox thread label changes (positive and negative included) | Lead qualification workflows |
| `meeting_booked` | A meeting is booked | Hand-off to sales, CRM opportunity creation |

The examples handle `email_sent`, `email_replied`, `lead_replied`, `email_bounced` and `contact_unsubscribed`, and log everything else.

Other types in the API enum: `linkedin_replied`, `positive_reply`, `negative_reply` (deprecated; use `lead_replied` with a label filter or `label_changed`), `dnc_added`, `meeting_completed`, `linkedin_message_sent`, `linkedin_inmail_sent`, `linkedin_connection_request_sent`, `linkedin_connection_request_accepted`, `linkedin_connection_request_withdrawn`, `linkedin_profile_viewed`, `linkedin_post_liked`, `linkedin_contact_followed`.

## Event Payload Structure

Salesforge documents one field of the delivery body, the event type:

```json
{
  "webhookInfo": {
    "type": "email_sent"
  }
}
```

The other fields depend on the event and are not documented in the developer docs, so log a real delivery (the Hookdeck CLI's web UI shows full bodies) before you rely on them. Treat the body as opaque bytes until the signature check passes.

Headers on every signed delivery:

| Header | Example | Use |
|--------|---------|-----|
| `X-SalesforgeAI-Webhook-Event-ID` | `wh_0123456789abcdef` | First field of the signed content; deduplication key |
| `X-SalesforgeAI-Webhook-Signature` | `t=1754563200,v1=d35d4326...` | `t` = signed Unix timestamp (seconds), `v1` = lowercase hex HMAC-SHA256 |
| `User-Agent` | `SalesforgeAI/salesforge-webhook-service-1.1` | Identifies the sender; never use it to authenticate |

## Full Event Reference

- [Verify webhook signatures](https://developer.salesforge.ai/products/salesforge/verify-webhook-signatures)
- [Create webhook (event type enum)](https://developer.salesforge.ai/api-reference/webhooks/create-webhook)
