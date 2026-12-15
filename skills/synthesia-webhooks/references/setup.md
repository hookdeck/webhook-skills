# Setting Up Synthesia Webhooks

## Prerequisites

- A Synthesia account with API access and an API key
- A public HTTPS endpoint that accepts `POST` (or a Hookdeck URL, see below)

Synthesia webhooks are managed through the API, not a dashboard form.

## How Do I Create a Synthesia Webhook?

Call the [Create a Webhook](https://developers.synthesia.io/docs/video-api-reference/webhooks/create-a-webhook) endpoint with your API key in the `Authorization` header. `events` accepts `video.completed` and `video.failed`.

```bash
curl -X POST https://api.synthesia.io/v2/webhooks \
  -H "Authorization: $SYNTHESIA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://your-app.example.com/webhooks/synthesia",
    "events": ["video.completed", "video.failed"]
  }'
```

The `201` response is the webhook object:

```json
{
  "id": "1234-...",
  "url": "https://your-app.example.com/webhooks/synthesia",
  "status": "active",
  "secret": "1234-...",
  "createdAt": 1623656907,
  "lastUpdatedAt": 1623656907
}
```

## Where Do I Get the Signing Secret?

Paste the secret Synthesia returned when you created the webhook.

- The `secret` field of the create response is the signing secret. Synthesia says it is **only available at the time of webhook creation**, so save it immediately.
- Store it as `SYNTHESIA_WEBHOOK_SECRET` in your app (and, if you use Hookdeck, paste it into the Synthesia source's secret field).
- Use the string exactly as returned (UTF-8). It has no prefix to strip and is not base64-decoded.
- If you lose the secret or it is compromised, create a new webhook subscription to get a new secret, then remove the old one with [Delete a webhook](https://developers.synthesia.io/docs/video-api-reference/webhooks/delete-a-webhook) (`DELETE /v2/webhooks/{webhook_id}`).

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 synthesia --path /webhooks/synthesia

# FastAPI
npx hookdeck-cli listen 8000 synthesia --path /webhooks/synthesia
```

No account required. Create the Synthesia webhook with the printed Hookdeck URL as its `url`, then create a video through the API to receive `video.completed` (or `video.failed`).

## How Do I Test Without Waiting for a Real Video?

Synthesia has no "send test event" button. To exercise your handler:

- Create a short test video through the API with your webhook subscribed.
- Or sign a sample payload yourself with your secret (the example tests do this) and `POST` it to your endpoint with `Synthesia-Timestamp` and `Synthesia-Signature` headers.
