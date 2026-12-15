# Setting Up Printful Webhooks

## Prerequisites

- A Printful store and an API token with the `webhooks` scope: a store-level token, or an account-level token plus the store ID in the `X-PF-Store-ID` header
- A public **HTTPS** endpoint that accepts `POST`

## Get Your Signing Secret

Paste the secret_key from your Printful webhook configuration (API v2) exactly as returned: a hex string. v1 webhooks are not signed.

The `secret_key` is in the response to `POST /v2/webhooks` (below) and is shown **only once**, when the configuration is set up. Store it as `PRINTFUL_WEBHOOK_SECRET` (and, if you use Hookdeck, paste it into the Printful source's secret field). Your code must hex-decode it before using it as the HMAC key; Hookdeck does that for you.

## Register Your Endpoint

Webhook v2 configurations are managed through the API:

```bash
curl -X POST https://api.printful.com/v2/webhooks \
  -H "Authorization: Bearer $PRINTFUL_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "default_url": "https://your-app.example.com/webhooks/printful",
    "expires_at": null,
    "events": [
      { "type": "order_created" },
      { "type": "order_updated" },
      { "type": "order_failed" },
      { "type": "shipment_sent" },
      { "type": "catalog_stock_updated",
        "params": [{ "name": "products", "value": [{ "id": 71 }] }] }
    ]
  }'
```

The response's `result` contains `public_key` and `secret_key`:

```json
{
  "code": 200,
  "result": {
    "default_url": "https://your-app.example.com/webhooks/printful",
    "expires_at": null,
    "events": [ ... ],
    "public_key": "somePublicKey",
    "secret_key": "0123456789abcdef..."
  }
}
```

Notes:

- `default_url` must be HTTPS. Individual events can override it with their own `url`.
- `catalog_stock_updated` requires a `products` param and only reports on those products.
- Only one configuration can be active per private token or app. Calling `POST /v2/webhooks` again disables the previous configuration and issues a **new key pair**: update `PRINTFUL_WEBHOOK_SECRET` straight away.
- Add or replace a single event with `POST /v2/webhooks/{eventType}` (no new key).
- `expires_at` is optional. If the configuration expires you must set it up again, which generates new keys. Read an expired configuration with `GET /v2/webhooks?show_expired=true`.

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 printful --path /webhooks/printful

# FastAPI
npx hookdeck-cli listen 8000 printful --path /webhooks/printful
```

Use the printed Hookdeck URL as `default_url` in the configuration.

## Testing

Printful's Webhook Simulator does not support v2 webhooks. To test, create an order in the store (for example a draft order through the API) to receive `order_created`, or run the example test suites, which sign payloads with the same algorithm Printful uses.
