# Setting Up DocuSeal Webhooks

## Prerequisites

- A DocuSeal account (docuseal.com cloud, EU cloud, or a self-hosted instance)
- A publicly reachable endpoint (use `npx hookdeck-cli listen 3000 docuseal --path /webhooks/docuseal` for local development)

## Register Your Endpoint

1. Log in to DocuSeal
2. Click your user initials in the top right corner and select **Console**
3. Select **Webhooks** in the left menu. If you already have webhooks, click **New Webhook**
4. Enter the URL that should receive events, e.g. `https://example.com/webhooks/docuseal`
5. Below the field, select the event types you want (e.g. `form.completed`, `submission.completed`)
6. Click **Save**

DocuSeal's cloud only sends to HTTPS URLs. For local development it allows `localhost`, `127.0.0.1`, `0.0.0.0`, `host.docker.internal` and the Docker for Mac/Windows hosts, and the webhook page shows a tunnel command you can run; a Hookdeck CLI tunnel URL works as well.

## Get Your Signing Secret (HMAC)

1. Open the webhook's page and click **Security** in the top right corner
2. Open the **HMAC** tab
3. Click the masked input to reveal the full `whsec_...` value and copy it
4. Store the **whole** value, prefix included, as `DOCUSEAL_WEBHOOK_SECRET`

## Optional: Custom Secret Header

On the same **Security** dialog, the **Secret** tab lets you enter a header key and value. DocuSeal then adds that header to every notification, so you can check it as a shared secret. Don't name it `X-Docuseal-Signature`: in DocuSeal's open-source sender, a custom header with that name takes the place of the HMAC signature.

## Test Your Endpoint

DocuSeal has a test mode (see "Use Test Mode" in its docs). Send a document for signing to yourself, open it (`form.viewed`), sign it (`form.completed`) and watch for `submission.completed`. The webhook page lists recent deliveries and lets you resend them.
