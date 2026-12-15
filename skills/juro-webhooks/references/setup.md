# Setting Up Juro Webhooks

## Prerequisites

- A Juro account whose subscription includes API & Webhooks, with access to Settings → Integrations
- A public HTTPS endpoint that accepts `POST` (or a Hookdeck URL during local development)

## Get Your Signing Secret

Paste the secret key set on the webhook in Juro.

The secret key is the value entered in the webhook's **Security** settings when Secret key is selected:

1. Generate a long random value, for example `openssl rand -hex 32`.
2. Enter it as the webhook's secret key in Juro (see below).
3. Store the same value as `JURO_WEBHOOK_SECRET` in your app. If you receive Juro webhooks through Hookdeck, paste it into the Juro source's secret field as well.

## Register Your Endpoint

1. Open the [Webhooks page](https://app.juro.com/settings/integrations/webhooks) (Settings → Integrations → Webhooks).
2. Enter the webhook's **name** and **URL** (for example `https://example.com/webhooks/juro`).
3. Under **Security**, choose **Secret key** and enter your secret. (The other option, Basic, sends an `Authorization: Basic` header instead of a signature; see [verification.md](verification.md).)
4. Select the **events** to receive, for example `contract.created`, `contract.signed`, `contract.approval_requested` and `contract.approval_process_finished`.
5. Save.

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 juro --path /webhooks/juro

# FastAPI
npx hookdeck-cli listen 8000 juro --path /webhooks/juro
```

Use the printed Hookdeck URL as the webhook URL in Juro. No account required.

## Testing

Create a contract from a template, request an approval, or sign a test contract in Juro to trigger `contract.created`, `contract.approval_requested` and `contract.signed`. Juro also offers a sandbox environment (`https://api-sandbox.juro.io`); contact Juro for access.
