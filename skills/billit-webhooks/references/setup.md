# Setting Up Billit Webhooks

## Prerequisites

- A Billit account: sandbox at https://my.sandbox.billit.be (API `https://api.sandbox.billit.be`) or production at https://my.billit.be (API `https://api.billit.be`)
- API access (OAuth 2.0 client credentials from Billit support, or your API key) and the `partyID` of the company
- A public **HTTPS** endpoint that accepts `POST` (Billit refuses non-SSL endpoints)

Webhooks are managed through the API, not the dashboard.

## How Do I Create a Billit Webhook?

Call `POST /v1/webhooks` with your usual authentication and the `partyID` header, once per entity type and update type you want:

```json
{
  "EntityType": "Message",
  "EntityUpdateType": "U",
  "WebhookURL": "https://your-app.example.com/webhooks/billit"
}
```

For e-invoice statuses Billit suggests four webhooks: `Order` `I`, `Order` `U`, `Message` `I`, `Message` `U`. Limits: Billit's pages give 20 active webhooks in one place and 4 per `partyID` in another; misused webhooks can be removed by Billit.

## Get Your Signing Secret

Paste the secret Billit returned when you created the webhook.

1. Read the `Secret` from the create response and store it as `BILLIT_WEBHOOK_SECRET` (and, if you use Hookdeck, paste it into the Billit source's secret field).
2. Keep it private. `GET /v1/webhooks` lists your webhooks but does **not** return the Secret, so you can't read it back later.
3. Each webhook has its own Secret. If you create several, verify each delivery with the Secret of the webhook that sent it (for example, one endpoint path per webhook).
4. To rotate, refresh the Secret through the API and update your environment.

Billit's e-invoice guide also says a confirmation is sent as a webhook when you create one, and that it contains the Secret. That delivery may arrive before you have stored the Secret, so expect it to fail verification once.

## Manage Webhooks

- `GET /v1/webhooks` (with `partyID`): list active webhooks
- `DELETE /v1/webhooks/{id}`: delete one
- Refresh the Secret through the API endpoint Billit provides

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 billit --path /webhooks/billit

# FastAPI
npx hookdeck-cli listen 8000 billit --path /webhooks/billit
```

Use the printed HTTPS Hookdeck URL as `WebhookURL` in `POST /v1/webhooks`.

## Sandbox vs Production

Create and test webhooks on the sandbox API first. Sandbox traffic reaches test networks only. Sending an invoice through Peppol on the sandbox produces the `Message` `I` / `U` sequence (`Sent`, then optionally `Accepted`, `Delivered` or `Refused`).
