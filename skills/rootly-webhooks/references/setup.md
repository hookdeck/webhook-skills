# Setting Up Rootly Webhooks

## Prerequisites

- A Rootly account with access to **Settings → Webhooks**
- A publicly reachable HTTPS URL for your endpoint (use the Hookdeck CLI below for local development)

## Register Your Endpoint and Copy the Signing Secret

1. In Rootly, go to **Settings → Webhooks** and click **New Webhook**.
2. Enter a **Name** (unique within your team) and the **URL**, for example `https://example.com/webhooks/rootly`.
3. Select the **event types** to receive, for example `incident.created`, `incident.updated`, `incident.mitigated`, `incident.resolved` and `alert.created`. Leaving the list empty subscribes the endpoint to **all** events.
4. Click **Save**. Rootly generates a **signing secret** for the endpoint. Copy it now: it is only shown once.
5. Store it as `ROOTLY_WEBHOOK_SECRET` in your app's environment.

If you lose the secret, regenerate it from the endpoint's edit form. The old secret stops working immediately, so update your server first.

## Using Hookdeck

To route Rootly through Hookdeck, create a Hookdeck source with the **Rootly** source type and turn on its signature verification. Paste the signing secret from the webhook endpoint's settings in Rootly.

Hookdeck verifies `X-Rootly-Signature` before forwarding. Your handler can still verify it itself: Hookdeck forwards the original headers and body unchanged.

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 rootly --path /webhooks/rootly

# FastAPI
npx hookdeck-cli listen 8000 rootly --path /webhooks/rootly
```

No account required. Use the printed Hookdeck URL as the endpoint URL in Rootly.

## Testing

Rootly has no "send test event" button in its docs. Create or update an incident (or an alert) to trigger a delivery, then check the endpoint's **delivery history** in **Settings → Webhooks**: it shows the status code and response body for each attempt.

To call your local handler directly with a valid signature:

```bash
BODY='{"event":{"id":"evt_local_1","type":"incident.created","issued_at":"2026-01-01T00:00:00Z"},"data":{"id":"inc_1","title":"Test incident","status":"started"}}'
T=$(date +%s)
SIG=$(printf '%s%s' "$T" "$BODY" | openssl dgst -sha256 -hmac "$ROOTLY_WEBHOOK_SECRET" -hex | sed 's/^.* //')
curl -X POST http://localhost:3000/webhooks/rootly \
  -H "Content-Type: application/json" \
  -H "X-Rootly-Signature: t=$T,v1=$SIG" \
  -d "$BODY"
```

Note `printf '%s%s'`: the timestamp and body are concatenated with **no separator**.

## Managing Endpoints

From **Settings → Webhooks** you can enable or disable an endpoint, edit its name, URL or subscriptions, view delivery history, and delete it. Rootly disables an endpoint automatically after 100+ consecutive failures over 10+ minutes; re-enable it there once it responds successfully.
