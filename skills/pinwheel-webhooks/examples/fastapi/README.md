# Pinwheel Webhooks - FastAPI Example

Minimal example of receiving Pinwheel webhooks with `x-pinwheel-signature` verification.

## Prerequisites

- Python 3.9+
- A Pinwheel API key and secret (sandbox is fine)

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

3. Add your Pinwheel API secret to `.env` as `PINWHEEL_WEBHOOK_SECRET`. Pinwheel signs webhooks with it; there is no separate webhook secret.

## Run

```bash
uvicorn main:app --port 8000
```

Server runs on http://localhost:8000 and receives `POST /webhooks/pinwheel`.

## Test

```bash
pytest test_webhook.py
```

The tests generate real signatures (`"v2=" + hex(HMAC-SHA256(apiSecret, "v2:" + timestamp + ":" + rawBody))`).

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 pinwheel --path /webhooks/pinwheel
```

Register the printed Hookdeck URL as the webhook `url` with `POST /v1/webhooks` (see the skill's `references/setup.md`).

## Notes

- The handler reads the exact bytes with `await request.body()`, verifies, then parses JSON.
- Old timestamps are accepted by default. Set `PINWHEEL_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (`x-timestamp` is Unix seconds).
- Deduplicate on `event_id`: Pinwheel delivers at least once.
