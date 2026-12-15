# Setting Up Zocdoc Webhooks

## Prerequisites

- Zocdoc API access (Sandbox and/or production credentials)
- A public HTTPS endpoint that accepts `POST` (plain HTTP is allowed only for Sandbox testing)

## Get Your Shared Key

Paste the base64 shared key the Zocdoc API team gave you. It must be canonical base64. Zocdoc's docs show an example sandbox key that isn't, so if you make your own sandbox key, generate one with `openssl rand -base64 32` instead of copying the example.

1. Get the shared key from the Zocdoc API team (production), or generate a Sandbox key:
   ```bash
   openssl rand -base64 32
   ```
2. Store it as-is (still base64) in `ZOCDOC_WEBHOOK_SECRET`. The verification code base64-decodes it to get the HMAC key.
3. If you use Hookdeck, paste the same base64 key into the Zocdoc source's signing secret field.

Why "canonical": Zocdoc's docs say any valid base64 string works as a Sandbox key and show `g9Y9hjTUk9KKH7ffBRbtRmJYo2OISsdMK4flbfDa3zR=` as an example. Its last character carries non-zero padding bits, so strict decoders (Hookdeck, and the examples in this skill) reject it rather than silently dropping bits.

## Register Your Endpoint

There is no dashboard. Submit your webhook URL to the Zocdoc API team; Zocdoc posts both appointment and insurance reference-data notifications to it.

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 zocdoc --path /webhooks/zocdoc

# FastAPI
npx hookdeck-cli listen 8000 zocdoc --path /webhooks/zocdoc
```

Use the printed Hookdeck URL (public HTTPS) as your webhook URL.

## Testing in Sandbox

Zocdoc's Sandbox has two endpoints that send one signed sample webhook to any URL with any key, and return the body they sent:

| Endpoint | Sends | Notes |
|----------|-------|-------|
| `POST /v1/webhook/mock-request` | `appointment_updated` | Requires the `external.appointment.read` scope. `appointment_update_type`: `updated` (default), `cancelled`, `created` |
| `POST /v1/webhook/insurance-ref-data/mock-request` | `insurance_plans_updated` (default) or `insurance_carriers_updated` | `webhook_url` must be public `https` |

Pass `webhook_url` (your Hookdeck URL) and `webhook_key` (the same base64 key as `ZOCDOC_WEBHOOK_SECRET`). A non-base64 key gets a `400`. Both return `404` outside Sandbox.

A `200` from the mock endpoint means Zocdoc sent the request, not that your endpoint accepted it. Redirects are not followed. Verify against the raw bytes your endpoint received: the response body can differ from the signed body in key order and null fields.

See [Zocdoc's testing data guide](https://api-docs.zocdoc.com/guides/testing-data).
