# Patreon Webhooks - FastAPI Example

Minimal example of receiving Patreon webhooks with `X-Patreon-Signature` (HMAC-MD5) verification.

## Prerequisites

- Python 3.9+
- A Patreon creator account and a webhook created in the [Patreon Platform Portal](https://www.patreon.com/portal/registration/register-webhooks)

## Setup

1. Create a virtual environment and install dependencies:
   ```bash
   python3 -m venv venv && source venv/bin/activate
   pip install -r requirements.txt
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Paste the webhook's secret from the Patreon developer portal into `.env` as `PATREON_WEBHOOK_SECRET`.

## Run

```bash
uvicorn main:app --port 8000
```

Server runs on http://localhost:8000 and receives `POST /webhooks/patreon`.

## Test

```bash
pytest test_webhook.py
```

The tests generate real signatures (`hex(HMAC-MD5(secret, rawBody))`) and include a fixed known-answer vector.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 patreon --path /webhooks/patreon
```

Set the printed Hookdeck URL as the webhook URI in the Patreon Platform Portal, then send a test payload from the portal.

## Notes

- The handler reads the exact bytes with `await request.body()`, verifies, then parses JSON.
- The event name comes from the `X-Patreon-Event` header; the body is a JSON:API document (`data`, `included`).
- No timestamp is signed, so there's no replay window. Make your processing idempotent.
