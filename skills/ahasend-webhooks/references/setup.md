# Setting Up AhaSend Webhooks

## Prerequisites

- An AhaSend account (signed webhooks are available on Free, Pro and Max)
- Your application's public webhook URL (HTTPS; HTTP is allowed for development)

## Register Your Endpoint

1. Log in to the [AhaSend Dashboard](https://dash.ahasend.com).
2. Open **Webhooks** from the main menu and click **Add Webhook**.
3. Enter your endpoint URL, for example `https://api.yourapp.com/webhooks/ahasend`.
4. Choose events: **Send all events to this endpoint URL**, or **I'll choose which events to send** and pick, for example, `message.delivered`, `message.bounced`, `message.failed`, `message.opened`, `message.clicked` and `suppression.created`.
5. Optionally set **Send changes made by** to filter contact and suppression events by origin.
6. Click **Create Webhook**.

You can also manage webhooks through the API ([Create Webhook](https://ahasend.com/docs/api-reference/webhooks/create-webhook)) or the AhaSend CLI.

## Get Your Webhook Secret

After creating the webhook, open its details page and copy the **Webhook Secret**. It starts with `aha-whsec-` (inbound route secrets start with `aha-rsec-`). Store it as `AHASEND_WEBHOOK_SECRET`.

Paste the webhook's secret exactly as AhaSend returned it, including the aha-whsec- prefix (aha-rsec- for an inbound route). AhaSend signs with the whole string as the key.

Do not strip the prefix and do not base64-decode it. This differs from most Standard Webhooks providers, whose `whsec_` secrets are base64 keys.

## Test Your Endpoint

1. Run your handler locally and expose it with the Hookdeck CLI (no account required):

   ```bash
   # Express or Next.js
   npx hookdeck-cli listen 3000 ahasend --path /webhooks/ahasend

   # FastAPI
   npx hookdeck-cli listen 8000 ahasend --path /webhooks/ahasend
   ```

2. Use the printed Hookdeck URL as the webhook URL in AhaSend.
3. On the webhook's details page, click **Send Test Event**, choose event types, and click **Send Test Events**. Test events arrive within seconds with realistic sample data.
4. Use [sandbox sends](https://ahasend.com/docs/send-api/sandbox) to exercise delivery outcomes without sending real mail.

## Using Hookdeck in Production

When AhaSend points at a Hookdeck source, Hookdeck can verify the signature for you (source type **AhaSend**; paste the same whole secret). If your handler also verifies, keep `AHASEND_WEBHOOK_TOLERANCE_SECONDS` unset or `0`: Hookdeck retries and replays resend the original `webhook-timestamp`, so a fixed window would reject them.
