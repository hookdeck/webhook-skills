# Setting Up Refgrow Webhooks

## Prerequisites

- A Refgrow account with a project
- A publicly reachable endpoint. Refgrow refuses private and local addresses, so use the Hookdeck CLI for local development

## Create the Webhook

1. In the Refgrow dashboard, open **Webhooks** for your project and add a webhook.
2. Enter your URL, for example `https://your-app.com/webhooks/refgrow`.
3. Choose the events. A typical integration starts with `conversion.created` and `payout.created` (listed as "Payout Completed").
4. Leave the signing secret blank to have one generated, or enter your own.

You can also create it with `POST /api/v1/outgoing-webhooks`. See the [API reference](https://refgrow.com/docs/api-reference).

## Save the Signing Secret

Refgrow shows the secret **in full once**, right after you create the webhook. Store the whole value, `whsec_` prefix included:

```bash
REFGROW_WEBHOOK_SECRET=whsec_xxxxxxxxxxxxxxxxxxxxxxxx
```

If you lose it, create a new webhook.

## Send a Test Event

Use the test button next to the webhook. The request has `"event": "test"` and is signed like any real delivery, so it exercises your verification.

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 refgrow --path /webhooks/refgrow

# FastAPI
npx hookdeck-cli listen 8000 refgrow --path /webhooks/refgrow
```

Use the Hookdeck URL as the endpoint URL in Refgrow. No account is required to start.

## Troubleshooting

- **No events arriving:** check that the webhook is active, subscribes to the event you expect, and look at its delivery log.
- **Verification failing:** see [verification.md](verification.md).
