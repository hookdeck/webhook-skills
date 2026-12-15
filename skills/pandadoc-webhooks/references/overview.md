# PandaDoc Webhooks Overview

## What Are PandaDoc Webhooks?

[PandaDoc](https://www.pandadoc.com) builds, sends and e-signs documents. A **webhook subscription** (created in the Developer Dashboard or with the API) makes PandaDoc `POST` JSON to your HTTPS URL when documents, recipients, templates, quotes or content library items change. Each request carries a `signature` query parameter: the hex HMAC-SHA256 of the body, keyed with the subscription's shared key.

Subscriptions are per workspace (up to 300 per workspace). Choose the events (`triggers`) and the optional extra data (`payload`: `metadata`, `fields`, `tokens`, `products`, `pricing`) per subscription.

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `document_state_changed` | The document status changes (`document.draft`, `document.sent`, `document.viewed`, `document.completed`, `document.paid`, ...) | Update the deal / CRM stage |
| `recipient_completed` | A recipient completed their actions (not full completion); `data` adds `action_by` and `action_date` | Notify the next signer, track progress |
| `document_completed_pdf_ready` | The completed document's PDF is in the e-vault and downloadable | Download and archive the signed PDF |
| `document_updated` | The document was modified and returned to `document.draft` | Re-sync document data |
| `document_deleted` | The document was deleted | Remove local references |
| `document_creation_failed` | Asynchronous creation via the API failed before `document.draft` | Alert and retry creation |
| `recipient_viewed` | A recipient opened the document (every view); `data` adds `action_by` and `action_date` | Engagement tracking |

All 14 documented events: `document_state_changed`, `document_completed_pdf_ready`, `document_updated`, `recipient_completed`, `recipient_viewed`, `document_deleted`, `document_creation_failed`, `document_section_added`, `quote_updated`, `template_created`, `template_updated`, `template_deleted`, `content_library_item_created`, `content_library_item_creation_failed`. The API reference also documents `recipient_qes_verified` (a recipient's identity verified for a Qualified Electronic Signature).

## Event Payload Structure

Every body is a **JSON array** (it can hold several events):

```json
[
  {
    "event": "document_state_changed",
    "data": {
      "id": "eHCjisfzWydzJnbqnBbvAj",
      "name": "My document for webhooks testing",
      "status": "document.completed",
      "date_created": "2024-03-18T15:55:03.090372Z",
      "date_modified": "2024-03-18T16:26:46.286951Z",
      "created_by": { "id": "uHfzrB4Goai39ZkxDRLpMo", "email": "test@pandadoc.com" },
      "recipients": [
        { "id": "8KAZvGRL3W4u44a4fyDoeH", "email": "john.doe@example.com", "recipient_type": "signer", "has_completed": true }
      ],
      "grand_total": { "amount": "130.00", "currency": "USD" },
      "template": { "id": "A9VkDBdjqn3HvRx7zyME3n", "name": "My template for webhooks testing" },
      "metadata": {}
    }
  }
]
```

Most document events carry data like the Document Details endpoint. `document_creation_failed` carries `data.id` and `data.error` (`type`, `detail`).

## Request Headers

| Header | Value |
|--------|-------|
| `Content-Type` | `application/json` |
| `User-Agent` | `PandaDoc Webhooks` |
| `X-PandaDoc-Webhook-Event-Id` | UUID for this delivery: identical on a manual resend, different for each event type produced by one change. Dedupe on it |

## Delivery and Retries

- **No automatic retries.** Each delivery is one `POST`; failures are recorded in the Webhooks History tab, where you can resend them manually
- Connection timeout 5 seconds, read timeout **20 seconds**
- Any status **below 400** counts as success (200 recommended)
- A **410 Gone** response deactivates the subscription immediately; a subscription with only failed deliveries for **7 days** is soft-deactivated
- PandaDoc sends from fixed IPs: US `52.12.31.116`, `52.37.240.175`, `35.167.41.246`; EU `3.76.175.239`, `18.192.96.161`, `18.158.79.41`

## Full Event Reference

See PandaDoc's [Webhooks reference](https://developers.pandadoc.com/reference/webhooks-overview).
