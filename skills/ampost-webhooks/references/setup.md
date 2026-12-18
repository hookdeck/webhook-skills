# Setting Up Ampost Webhooks

## Prerequisites

- An Ampost account and an API key with the `webhooks:write` scope that is not restricted to some platform sets (webhooks see every platform set)
- Your application's public https webhook endpoint URL (use the Hookdeck CLI for local development)

## Create a Webhook and Get Its Secret

Create the webhook in the dashboard at `https://ampost.io/app/settings/webhooks`, or with the API:

```bash
curl -X POST https://api.ampost.io/api/webhooks/endpoints \
  -H "Authorization: Bearer $AMPOST_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://your-host/webhooks/ampost", "events": ["post.published", "post.partial", "post.failed", "account.needs_reconnect"]}'
```

The response is the only one with the full `secret` (`whsec_…`). Later responses show only `secretPreview`. To get a new secret, send `PATCH /api/webhooks/endpoints/{id}` with `{"rotateSecret": true}`. The old secret stops working at once, so update your receiver straight after.

> Paste the whole signing secret, including the whsec_ prefix. Ampost uses it as a plain HMAC key. Ampost shows the full secret only when you create the webhook or rotate its secret.

Store it unchanged in `AMPOST_WEBHOOK_SECRET`. Do not strip the `whsec_` prefix and do not base64-decode it.

## Notes

- Private, loopback, internal and Ampost's own hosts are rejected as webhook URLs.
- Revoking the API key or app that created the webhook (or last changed its URL or rotated its secret) turns the webhook off with `disabledReason: "key_revoked"`. Only the dashboard can turn it back on.
- Hookdeck source type: `AMPOST` ("Ampost"). It verifies the same signature, so paste the same whole secret there.

## Local Development

```bash
npx hookdeck-cli listen 3000 ampost --path /webhooks/ampost
```

## Testing

`POST /api/webhooks/endpoints/{id}/test` sends a signed `webhook.test` event once (also when the webhook is off) and returns your URL's response. `POST /api/webhooks/endpoints/{id}/deliveries/{deliveryId}/redeliver` resends a past event with the same id and body. Hookdeck replay also resends a delivery while debugging.
