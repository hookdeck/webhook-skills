# Zocdoc Webhooks - FastAPI Example

Minimal example of receiving Zocdoc webhooks with `webhook-signature` verification.

## Prerequisites

- Python 3.9+
- A webhook shared key from the Zocdoc API team (base64). For your own sandbox key, generate one with `openssl rand -base64 32`

## Setup

1. Install dependencies:
   ```bash
   python3 -m venv venv && source venv/bin/activate
   pip install -r requirements.txt
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Set `ZOCDOC_WEBHOOK_SECRET` in `.env` to the base64 shared key the Zocdoc API team gave you, as-is. The code base64-decodes it to get the HMAC key. It must be canonical base64: the example sandbox key in Zocdoc's docs isn't, so generate your own with `openssl rand -base64 32` instead of copying it.

## Run

```bash
uvicorn main:app --port 8000
```

Server runs on http://localhost:8000 and receives `POST /webhooks/zocdoc`.

## Test

```bash
pytest test_webhook.py
```

The tests generate real signatures (`v1:` + base64(HMAC-SHA256(base64-decoded key, `timestamp.rawBody`))), including the `v1:...;v2:...` list form.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 zocdoc --path /webhooks/zocdoc
```

Use the printed Hookdeck URL as the `webhook_url` of Zocdoc's Sandbox mock-request endpoints (`POST /v1/webhook/mock-request` for an appointment sample, `POST /v1/webhook/insurance-ref-data/mock-request` for an insurance sample), with the same key as `webhook_key`. For production, send the URL to the Zocdoc API team.

## Notes

- The handler reads the exact bytes with `await request.body()`, verifies, then parses JSON.
- A missing or non-canonical `ZOCDOC_WEBHOOK_SECRET` returns `500`; a missing, malformed or mismatched signature or timestamp returns `401`.
- Old timestamps are accepted by default. Set `ZOCDOC_WEBHOOK_TOLERANCE_SECONDS` (Unix seconds; Zocdoc suggests 300) to opt in to a window.
