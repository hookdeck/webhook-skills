# Setting Up WebinarJam Webhooks

## Prerequisites

- A WebinarJam or EverWebinar account
- A public HTTPS endpoint for your receiver (use the Hookdeck CLI locally)

## Connect the Custom Webhook

1. Click **Profile** (top right) > **Integrations** > **Autoresponder**.
2. Select **Custom Webhook**.
3. Enter the **Base webhook URL**, for example `https://example.com/webhooks/webinarjam`.
4. Choose the **Authentication type** (only needed if your endpoint expects it):
   - **Bearer token**: "The token will be sent as an authorization header with each request."
   - **Custom header**: enter the header name and value you want sent.

With the Bearer token option, WebinarJam sends the token in the `Authorization` header but doesn't print the exact value, so log one request and store exactly what arrives. With Custom header, you choose both the name and the value.

Generate a long random string for the token or value and store the **exact, whole value** as
`WEBINARJAM_WEBHOOK_SECRET` (for example `Bearer 3f9a...`), with the header name in
`WEBINARJAM_WEBHOOK_HEADER` (default `Authorization`). The handler compares the whole value, so
a `Bearer ` prefix typed in WebinarJam must also be in the environment variable.

## Create Automation Rules

1. Edit your webinar and open the **Integrations** tab.
2. Select **Custom Webhook** and choose a **trigger condition** (registered, attended live,
   missed live and so on).
3. Enter the webhook URL: a path appended to the base URL, or a full URL to a different endpoint.
4. Give each rule its own URL, such as `https://example.com/webhooks/webinarjam?trigger=registered`,
   so the handler can tell rules apart. The `trigger` values are your own choice.

Resetting the Custom Webhook integration deletes its automation rules, so note them before you
reset it.

## Local Testing

```bash
npx hookdeck-cli listen 3000 webinarjam --path /webhooks/webinarjam
```

Use the printed URL as the base webhook URL. For FastAPI, use port `8000`.

## Sending a Manual Test

```bash
curl -X POST "http://localhost:3000/webhooks/webinarjam?trigger=registered" \
  -H "Content-Type: application/json" \
  -H "Authorization: $WEBINARJAM_WEBHOOK_SECRET" \
  -d '{"test":true}'
```
