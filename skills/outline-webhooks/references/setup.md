# Setting Up Outline Webhooks

## Prerequisites

- An Outline workspace (getoutline.com or self-hosted) and an **admin** account
- A public endpoint that accepts `POST` (HTTPS is required on cloud-hosted workspaces)

## Get Your Signing Secret

Paste the signing secret from the webhook's settings in Outline.

1. In Outline, open **Settings → Webhooks** and click **New webhook** (or open an existing webhook).
2. The **Signing secret** field is pre-filled with a generated value that starts with `ol_whs_`. Copy it, or replace it with your own value.
3. Store the whole value, `ol_whs_` prefix included, as `OUTLINE_WEBHOOK_SECRET`. If you use Hookdeck, paste it into the Outline source's signing secret field.

The secret is optional in Outline. If you clear the field, Outline sends deliveries **without** an `Outline-Signature` header and the examples reject them with `401`. Keep a secret set so deliveries can be verified.

## Register Your Endpoint

1. In **Settings → Webhooks → New webhook**, enter a descriptive **name** and the **URL** (for example `https://example.com/webhooks/outline`).
2. Keep (or set) the **Signing secret**.
3. Choose events: **All events**, whole groups (for example **All documents events**), or individual events such as `documents.publish` and `documents.update`. Subscribe only to what you need.
4. Save.

The same can be done with the API: `POST /api/webhookSubscriptions.create` with `name`, `url`, `events` and an optional `secret`.

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 outline --path /webhooks/outline

# FastAPI
npx hookdeck-cli listen 8000 outline --path /webhooks/outline
```

Use the printed Hookdeck URL (HTTPS) as the webhook URL in Outline.

## Testing

Outline has no "send test event" button. Trigger real events instead:

- Create and publish a document to get `documents.create` and `documents.publish`.
- Edit it to get `documents.update`.
- Add a comment to get `comments.create`; create a collection to get `collections.create`.

Events inside personal collections are not delivered, so test in a shared collection.

## Re-enabling a Disabled Webhook

Outline disables a webhook automatically after repeated delivery failures and emails its creator. Fix the endpoint, then edit and save the webhook in **Settings → Webhooks** to enable it again.
