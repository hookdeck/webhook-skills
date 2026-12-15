# Setting Up Salesforge Webhooks

## Prerequisites

- A Salesforge workspace and its `WORKSPACE_ID`
- A Salesforge API key (`SALESFORGE_API_KEY`, sent raw in the `Authorization` header)
- A publicly reachable HTTPS URL that answers `2xx` (use the Hookdeck CLI below for local development)

## Get Your Signing Secret

Paste the signingSecret returned when the webhook was created through the Salesforge API, including the whsec_ prefix. Webhooks created in the app, Zapier or Make are not signed; leave verification off for those.

The secret is generated per webhook and returned **exactly once**, in the create response. It is never included in later responses, and there is no rotation or retrieval endpoint. If you lose it (or it leaks), delete the webhook and create a new one.

## Register Your Endpoint

Create the webhook through the API. Each webhook subscribes to exactly one event `type`, so create one per event you want:

```bash
curl -X POST "https://api.salesforge.ai/public/v2/workspaces/$WORKSPACE_ID/integrations/webhooks" \
  -H "Authorization: $SALESFORGE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Reply notifications",
    "type": "email_replied",
    "url": "https://example.com/webhooks/salesforge"
  }'
```

Send the raw API key in `Authorization` (no `Bearer ` prefix). See the [Create webhook API reference](https://developer.salesforge.ai/api-reference/webhooks/create-webhook).

Request fields:

- `name` (required): a label for the webhook in the workspace
- `type` (required): the event, for example `email_sent`, `email_replied`, `lead_replied`, `email_bounced`, `contact_unsubscribed`
- `url` (required): your endpoint
- `sequenceIds` (optional): limit to these sequences; omit for every sequence
- `labelIds` (optional): Primebox label filter, valid only for `lead_replied` and `label_changed`

The response contains the secret:

```json
{
  "id": "wh_config_9f8e7d6c5b4a",
  "name": "Reply notifications",
  "url": "https://example.com/webhooks/salesforge",
  "type": "email_replied",
  "sequenceIds": [],
  "sentCount": 0,
  "signingSecret": "whsec_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
}
```

Store `signingSecret` immediately as `SALESFORGE_WEBHOOK_SECRET`, whole, with the `whsec_` prefix. If you use Hookdeck, paste the same value into the Salesforge source's signing secret.

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 salesforge --path /webhooks/salesforge

# FastAPI
npx hookdeck-cli listen 8000 salesforge --path /webhooks/salesforge
```

No account required. Use the printed Hookdeck URL as the webhook `url`.

## Testing

- Before going live, run Salesforge's published test vector through your verifier (the examples' tests do this; see [verification.md](verification.md)).
- For a live delivery, create an `email_sent` webhook scoped to a test sequence and send a step to a mailbox you control.
- Salesforge does not retry failed deliveries, so check the Hookdeck CLI's web UI (or your logs) for each test.
