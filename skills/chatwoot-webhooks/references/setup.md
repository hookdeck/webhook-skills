# Setting Up Chatwoot Webhooks

## Prerequisites

- A Chatwoot account (Chatwoot Cloud, or self-hosted on a version that signs webhooks) with administrator access
- A public HTTPS endpoint that accepts `POST`

## Register Your Endpoint

1. In Chatwoot, go to **Settings → Integrations → Webhooks** and click **Configure**.
2. Click **Add new webhook**.
3. Enter the URL the `POST` requests should go to (for example `https://your-app.com/webhooks/chatwoot`, or a Hookdeck URL).
4. Select the events to subscribe to, for example `message_created`, `conversation_created` and `conversation_status_changed`.
5. Save the webhook.

## Get Your Signing Secret

Paste the webhook secret shown on the webhook's edit form in Chatwoot.

1. Chatwoot shows the secret once the webhook is created.
2. To see it again, open **Settings → Integrations → Webhooks** and edit the webhook.
3. Store it as `CHATWOOT_WEBHOOK_SECRET` (and, if you use Hookdeck, paste it into the Chatwoot source's webhook secret field).

The secret is used as-is (UTF-8). It is not base64 or hex encoded.

If no signature headers arrive, your Chatwoot version predates webhook signing or the webhook has no secret. Upgrade (self-hosted) or re-create the webhook so it gets one.

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 chatwoot --path /webhooks/chatwoot

# FastAPI
npx hookdeck-cli listen 8000 chatwoot --path /webhooks/chatwoot
```

Use the printed Hookdeck URL as the webhook URL in Chatwoot.

## Testing

Trigger real events to test:

- Send a message from the website live-chat widget (or any inbox) to get `conversation_created` and `message_created`.
- Resolve or reopen the conversation in the dashboard to get `conversation_status_changed`.
