# Setting Up Personio Webhooks

## Prerequisites

- A Personio API client whose token has the `personio:webhooks:write` scope (Webhooks API, base URL `https://api.personio.de`)
- A public HTTPS endpoint (for local development, a Hookdeck URL; see below)

## Where Do I Get the Signing Secret?

Paste the signing secret's value from the response that created it (POST /v2/webhooks/{id}/signing-secret); Personio returns it only once. During a rotation Personio signs with both secrets, so either one verifies.

Store it as `PERSONIO_WEBHOOK_SECRET`. Notes:

- The response looks like `{ "active_secret": { "id": "…", "value": "…", "created_at": "…" }, "retiring_secret": { "id": "…", "expires_at": "…" } }`. Copy `active_secret.value`.
- With no request body, Personio generates the secret (64 lowercase hex characters). With `{ "value": "…" }` you supply your own: 32–64 characters matching `^[0-9a-zA-Z+/=_-]+$`.
- There is no endpoint to read a secret back. `GET /v2/webhooks/{id}` shows only the secret IDs (`signing.active_secret.id`), not the values. If you lose the value, rotate.
- The creation response of `POST /v2/webhooks` can also carry `signing.active_secret.value` once; if it does, that value is the active secret.
- The value is the HMAC key verbatim: do not hex- or base64-decode it.

## How Do I Register My Endpoint?

Create the webhook with the API:

```bash
curl -X POST https://api.personio.de/v2/webhooks \
  -H "Authorization: Bearer $PERSONIO_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://your-app.example.com/webhooks/personio",
    "description": "My integration",
    "status": "ENABLED",
    "auth_type": "NONE",
    "enabled_events": ["person.created", "person.updated", "employment.created", "employment.updated"]
  }'
```

Then create (or rotate) the signing secret and save `active_secret.value`:

```bash
curl -X POST https://api.personio.de/v2/webhooks/$WEBHOOK_ID/signing-secret \
  -H "Authorization: Bearer $PERSONIO_ACCESS_TOKEN"
```

- `auth_type` controls an extra header Personio sends: `TOKEN` (the default, sends your `token` verbatim in `Authorization`), `CUSTOM` (up to 3 `custom_headers`) or `NONE`. Signature verification works with any of them; the examples rely on the signature only.
- Change the URL or events later with `PATCH /v2/webhooks/{id}`.

## How Do I Rotate the Secret?

Call `POST /v2/webhooks/{id}/signing-secret` again. The new secret becomes active and the old one moves to a 7-day retiring window, during which Personio sends two comma-separated signatures in `X-Personio-Webhook-Signature`. Deploy the new value to `PERSONIO_WEBHOOK_SECRET`; requests keep verifying throughout because the new secret's entry matches.

## How Do I Test?

- `POST /v2/webhooks/{id}/ping` sends a `ping` event to the webhook.
- `POST /v2/webhooks/{id}/test-event` sends an enabled event type with a custom payload.
- `GET /v2/webhooks/{id}/activity` and `GET /v2/webhooks/{id}/events` show deliveries; `POST /v2/webhooks/{id}/redelivery` redelivers events.

### Receive webhooks locally

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 personio --path /webhooks/personio

# FastAPI
npx hookdeck-cli listen 8000 personio --path /webhooks/personio
```

No account required. Use the printed Hookdeck URL as the webhook `url`, then send a ping.

## Using Hookdeck in Front of Your Endpoint

In Hookdeck, choose the **Personio** source type and paste the same signing secret. Hookdeck retries and replays resend the original `X-Personio-Webhook-Timestamp`, which is why the examples do not reject old timestamps unless you set `PERSONIO_WEBHOOK_TOLERANCE_SECONDS`.
