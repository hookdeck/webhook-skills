# Setting Up PandaDoc Webhooks

## Prerequisites

- A PandaDoc account with API access (API key or OAuth token)
- A public **HTTPS** endpoint (PandaDoc only supports `https://`). Use `npx hookdeck-cli listen 3000 pandadoc --path /webhooks/pandadoc` for local development

## Create a Subscription in the Developer Dashboard

1. Open the [Developer Dashboard](https://app.pandadoc.com/a/#/api-dashboard/configuration) → **Webhooks** → **Add Webhook**
2. Enter your HTTPS endpoint URL
3. Select the events to receive
4. Optionally add data to the payload (fields, tokens, products, pricing, metadata)
5. Save

## Create a Subscription with the API

```bash
curl -X POST "https://api.pandadoc.com/public/v1/webhook-subscriptions" \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "My Webhook",
    "url": "https://example.com/webhooks/pandadoc",
    "triggers": ["document_state_changed", "recipient_completed", "document_completed_pdf_ready"],
    "payload": ["metadata", "fields"],
    "active": true
  }'
```

The API also lists, updates and deletes subscriptions, and can regenerate a subscription's shared key ("Update Webhook Subscription Shared Key").

## Get the Shared Key

Each subscription has its own **shared key**. Copy it from the subscription in the Developer Dashboard and store it as `PANDADOC_WEBHOOK_KEY` (treat it like a password). After regenerating the key, update your endpoint, since every delivery is then signed with the new key.

No other configuration is needed: PandaDoc always appends `?signature=...` to your URL.

## Multiple Workspaces

Subscriptions are per workspace. PandaDoc suggests telling workspaces apart with your own query parameter, e.g. `https://example.com/webhooks/pandadoc?workspace_id=abc`; the signature parameter is added alongside it, so read `signature` by name rather than assuming it is the only parameter. Each subscription has its own shared key.

## Test Your Endpoint

Trigger a real change (create or send a test document), then check the **Webhooks History** tab in the Developer Dashboard for the response your endpoint returned. Resend a delivery from there to test deduplication: the resend has the same `X-PandaDoc-Webhook-Event-Id`.
