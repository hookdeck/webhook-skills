# Setting Up Finch Webhooks

## Prerequisites

- A Finch application on a plan that includes webhooks (Starter, Pro or Premier; not the legacy Free or Build plans)
- Access to the [Finch Developer Dashboard](https://dashboard.tryfinch.com/)
- A public HTTPS endpoint on your **backend** that accepts `POST` (keep the endpoint and secret server-side, like your Finch access token)

## How Do I Register a Finch Webhook Endpoint?

1. Sign in to the Finch Developer Dashboard and open your application (Sandbox or production environment).
2. Open the **Webhooks** tab and create a webhook with your HTTPS endpoint URL (for example `https://your-app.example.com/webhooks/finch`, or the Hookdeck URL below).
3. Save it. The dashboard lists the event types available for your endpoint.

If the Webhooks tab is missing, you need an Editor or Admin role in the dashboard; if you have one and still don't see it, Finch asks you to email developers@tryfinch.com with your `client_id`.

## Where Do I Get the Finch Webhook Secret?

After you register the webhook, Finch displays a **webhook secret**. It is displayed **only once**: copy it immediately and store it as `FINCH_WEBHOOK_SECRET`.

The secret is base64. Your code base64-decodes it to get the HMAC key (the examples also strip an optional `whsec_` prefix). If you lose it, register the webhook again to get a new secret.

## Using Hookdeck

Create a Hookdeck source of type **Finch** and register its URL in the Finch Developer Dashboard. Hookdeck's setup note for this source:

> Paste the webhook secret the Finch Developer Dashboard showed when you registered the webhook (it is shown only once). While a secret rotation is in progress, Hookdeck accepts any matching v1 signature Finch sends.

Hookdeck retries and replays resend Finch's original `Finch-Timestamp`, so keep the timestamp tolerance off in your handler (the default in the examples), or set `FINCH_WEBHOOK_TOLERANCE_SECONDS` only if you accept that retried deliveries older than the window will be rejected.

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 finch --path /webhooks/finch

# FastAPI
npx hookdeck-cli listen 8000 finch --path /webhooks/finch
```

No account required. Register the printed Hookdeck URL as the webhook endpoint in the Finch Developer Dashboard.

## How Do I Send a Test Webhook?

From the Developer Dashboard, send a test request to your webhook. The test uses the same structure as data change webhooks with `event_type` set to `test`, and is signed like any other delivery.

## Sandbox vs Production

The [Finch Sandbox](https://developer.tryfinch.com/implementation-guide/Test/Finch-Sandbox) fires webhook events for sandbox connections the same way production does. Register the webhook under the Sandbox application's **Webhooks** tab; creating a sandbox connection (`POST /sandbox/connections`) or a sandbox job (`POST /sandbox/jobs` with `type: data_sync_all`) produces real events. Each webhook has its own secret, so keep one `FINCH_WEBHOOK_SECRET` per environment.
