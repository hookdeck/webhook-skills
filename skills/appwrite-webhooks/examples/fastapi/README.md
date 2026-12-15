# Appwrite Webhooks - FastAPI Example

Minimal example of receiving Appwrite webhooks with `X-Appwrite-Webhook-Signature-256` verification.

## Prerequisites

- Python 3.10+
- An Appwrite project (Appwrite Cloud or self-hosted 2.8+) with a webhook and its signature key

## Setup

1. Create a virtual environment and install dependencies:
   ```bash
   python3 -m venv venv
   source venv/bin/activate
   pip install -r requirements.txt
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Set `APPWRITE_WEBHOOK_SECRET` in `.env` to the webhook's signature key (Console > your project > Settings > Webhooks > the webhook). Optionally set `APPWRITE_WEBHOOK_TOLERANCE_SECONDS` to enable a timestamp window (unset or `0` = off, the default; Appwrite recommends 300). Leave it off behind Hookdeck, whose retries and replays resend the original timestamp

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000, with the webhook endpoint at `POST /webhooks/appwrite`.

## Test

```bash
pytest test_webhook.py -v
```

The tests sign each request the way Appwrite does and cover wrong keys, tampered bodies, missing and malformed headers, the optional timestamp window (off by default), invalid JSON and an unconfigured secret.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 8000 appwrite --path /webhooks/appwrite
```

Then set the tunnel URL as the webhook's POST URL in the Appwrite Console and trigger an event (for example create a user for `users.*.create`).

## How it works

- A dependency reading `await request.body()` keeps the exact request bytes for any content type
- The handler checks `X-Appwrite-Webhook-Signature-256` (`sha256=` + hex HMAC-SHA256 of `<delivery id>.<timestamp>.<raw body>`), the header formats (digits-only timestamp) and, if `APPWRITE_WEBHOOK_TOLERANCE_SECONDS` is set, a timestamp window, and returns 401 on any failure
- The body is parsed only after verification; events are routed on the comma-separated `X-Appwrite-Webhook-Events` header (unsigned, so routing only)
- `X-Appwrite-Webhook-Delivery-Id` is signed and stable across retries: use it as the idempotency key
