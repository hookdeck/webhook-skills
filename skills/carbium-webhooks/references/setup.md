# Setting Up Carbium Webhooks

## Prerequisites

- A Carbium account on a paid plan: Dev, Business or Pro. The Free plan has no webhooks.
- A service key of that account. Deliveries are billed under it, 1 credit for each delivered event.
- A public HTTPS endpoint on port 443 (use the Hookdeck CLI locally).

## Create the Webhook

On the dashboard at [carbium.sh](https://carbium.sh), open the **Webhooks** tab. Or use the API with an
[account API key](https://carbium.sh/docs/account-api-keys) that may change webhooks. A service key is refused here.

```bash
curl -X POST https://carbium.sh/v1/webhooks \
  -H "Authorization: Bearer $CARBIUM_ACCOUNT_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "key_id": 1, "url": "https://yourapp.com/webhooks/carbium", "addresses": ["YOUR_SOLANA_ADDRESS"] }'
# { "webhook": { "webhook_id": 7, "status": "active", ... }, "secret": "whsec_..." }
```

- `key_id`: the id of the service key that pays, from the dashboard or `GET /v1/keys`.
- `url`: `https://` on port 443 with a public host name. An IP address, a user name or a password in it is refused.
- `addresses`: base58, from 1 up to your plan's limit. The System, Token, Token-2022, Associated Token,
  ComputeBudget and Vote programs are refused.
- `tx_status` (optional): `"all"` (default), `"success"` or `"failed"`.
- `auth_header` (optional): a value sent as `Authorization` with every delivery, on top of the signature.

## Get the Signing Secret

The answer above carries `secret`, and the dashboard shows it when you create the webhook. It is shown
**once**. Store the whole value, `whsec_` prefix included, as `CARBIUM_WEBHOOK_SECRET`.

Lost it, or it leaked? `POST /v1/webhooks/{id}/rotate` returns a new one. For one day every delivery carries
two signatures, one for each secret, so you can deploy the new secret without missing an event.

## Test the Webhook

Send a test from the webhook's **DELIVERIES** view on the dashboard, or:

```bash
curl -X POST https://carbium.sh/v1/webhooks/7/test -H "Authorization: Bearer $CARBIUM_ACCOUNT_KEY"
# { "event_id": "evt_test_...", "outcome": "delivered", "http_status": 200, ... }
```

It is signed like any delivery and tried once. Read `outcome` in the answer. `GET /v1/webhooks/{id}/deliveries`
lists every try with your endpoint's status.

## Hookdeck Setup: Timestamp Window

Carbium signs a timestamp into every delivery and advises refusing one more than 300 seconds off. When Hookdeck
sits in front of your handler, its retries and replays forward the original headers, so the timestamp can be older
than that. The examples skip the check unless `CARBIUM_WEBHOOK_TOLERANCE_SECONDS` is set. Leave it unset on a
handler behind Hookdeck, and dedupe on `webhook-id`.

## Local Development

```bash
npx hookdeck-cli listen 3000 carbium --path /webhooks/carbium
```

Use the printed HTTPS URL as the webhook's `url`, then send a test.
