# Setting Up Finix Webhooks

## Prerequisites

- A Finix account (sandbox or live) and API credentials
- A public **HTTPS** endpoint: Finix rejects `http://` URLs with a 422. Use `npx hookdeck-cli listen 3000 finix --path /webhooks/finix` for local development

## Create a Webhook

### Dashboard

Go to **Developer > Webhooks** and click **Create Webhook**. Set the URL, the authentication type (Basic, Bearer or none) and the events (all, or specific ones).

### API

```bash
curl "https://finix.sandbox-payments-api.com/webhooks" \
  -u USERNAME:PASSWORD \
  -H 'Accept: application/hal+json' \
  -H 'Content-Type: application/json' \
  -H 'Finix-Version: 2022-02-01' \
  -X POST \
  -d '{
    "url": "https://example.com/webhooks/finix",
    "authentication": { "type": "BEARER", "bearer": { "token": "a-token-you-choose" } },
    "enabled_events": [
      { "entity": "transfer", "types": ["created", "updated"] },
      { "entity": "dispute", "types": ["created", "updated"] }
    ]
  }'
```

`-u` holds your Finix API credentials. Without `enabled_events`, the webhook gets Finix's default set (transfers, merchants, settlements, dispute updates...). Update a webhook (URL, events, `enabled: false`) with `PUT /webhooks/{webhook_id}`.

**Validation request:** when you create a webhook through the API, Finix sends an **empty test event** to the URL and only enables the webhook if it answers with a 2xx; otherwise the create call fails ("Unable to call the configured URL with an empty payload"). The examples answer an empty, unsigned request with 200 and do nothing else.

## Get Your Signing Key

The create response includes `secret_signing_key`:

```json
{ "id": "WHid2GDsvQaHhnLQa1HCjNiR", "url": "https://example.com/webhooks/finix", "secret_signing_key": "1a2b3c4d...", "previous_secret_expires_at": null, ... }
```

Store it as `FINIX_WEBHOOK_SECRET` and use it as UTF-8 text (it looks like hex, but don't hex-decode it). When the key is rotated, `previous_secret_expires_at` says when the old key stops being used.

## Choose an Authentication Type

| `authentication.type` | Every event carries |
|-----------------------|---------------------|
| `NONE` (default) | No `Authorization` header (use only in sandbox) |
| `BASIC` | `Authorization: Basic base64(username:password)` with the `authentication.basic` values |
| `BEARER` | `Authorization: Bearer <token>` with the `authentication.bearer.token` value |

These are credentials **you choose** for your receiver, not your Finix API key. Finix recommends authenticated webhooks in production, combined with verifying `Finix-Signature`.

## Which Events Do You Receive?

Webhooks created with `ROLE_PLATFORM` credentials receive events for every onboarded Application; `ROLE_PARTNER` credentials receive only the Application they belong to. Narrow it further with `enabled_events`.

## Test Your Endpoint

Use the sandbox (`finix.sandbox-payments-api.com`): create a transfer and watch for `transfer` `created`. The Dashboard's **Webhook Logs** list deliveries from the last 30 days.
