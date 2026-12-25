# Refgrow Webhooks - FastAPI Example

Minimal example of receiving Refgrow webhooks with signature verification.

## Prerequisites

- Python 3.10+
- A Refgrow account with a webhook and its signing secret

## Setup

1. Install dependencies:
   ```bash
   python3 -m venv venv && source venv/bin/activate && pip install -r requirements.txt
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Add your signing secret to `.env` (`REFGROW_WEBHOOK_SECRET`). Refgrow shows it in full once, when you create the webhook.

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000

The handler reads the raw body with `await request.body()` and verifies `X-Refgrow-Signature` (`sha256=` plus the hex HMAC-SHA256 of the raw body). Failures return 401.

## Test

```bash
pytest test_webhook.py -v
```

To receive real webhooks locally:

```bash
npx hookdeck-cli listen 8000 refgrow --path /webhooks/refgrow
```

Use the Hookdeck URL as the endpoint URL in Refgrow, then send a test event from the webhooks page.
