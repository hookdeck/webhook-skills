# Setting Up Samsara Webhooks

## Prerequisites

- A Samsara organization (customer account or a partner sandbox) with permission to manage webhooks
- An HTTPS endpoint (use the Hookdeck CLI locally)

## Add the Webhook

1. In the Samsara dashboard, open **Settings > Webhooks**.
2. Click **Add Webhook**, give it a name and enter your endpoint URL (for example `https://your-app.example.com/webhooks/samsara`).
3. Save. Samsara lists the webhook "along with a secret key".
4. Copy the **secret key** into `SAMSARA_WEBHOOK_SECRET`, exactly as shown. It's base64; your handler decodes it.

To get events:

- **Alerts:** on an alert's configuration page, choose this webhook and the payload version: 2.0 (Enriched) or 1.0 (Legacy).
- **Event Subscriptions:** subscribe the webhook to event types (Webhooks 2.0) in the dashboard or through the API.

## Test

Click **Test** on the webhook's configuration page. Samsara sends a signed `Ping`:

```json
{ "eventId": "8928d556-72f5-439c-a924-953022c44bfb", "eventMs": 1589474494538, "eventType": "Ping", "event": { "text": "Ping" } }
```

### Local testing with the Hookdeck CLI

```bash
npx hookdeck-cli listen 3000 samsara --path /webhooks/samsara
```

Use the printed URL as the webhook URL, click **Test**, and inspect the request and your handler's response in the CLI.

## Using Hookdeck

Create a source with the **Samsara** source type and paste the secret key exactly as Samsara shows it. Hookdeck verifies the signature on each delivery. Point the Samsara webhook at the source URL and add your handler as the destination.

## Rotating the Secret

Samsara documents no way to rotate a webhook's secret key. To change it, create a new webhook, deploy its key to `SAMSARA_WEBHOOK_SECRET` (and the Hookdeck source), then delete the old webhook. Samsara signs with one key per webhook, so requests fail verification until both sides match.
