# Synthesia Webhooks - FastAPI Example

Minimal example of receiving Synthesia webhooks with `Synthesia-Signature` verification.

## Prerequisites

- Python 3.9+
- A Synthesia API key, and a webhook created with `POST /v2/webhooks` (its `secret` is returned only at creation)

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

3. Paste the secret Synthesia returned when you created the webhook into `.env` as `SYNTHESIA_WEBHOOK_SECRET`.

## Run

```bash
uvicorn main:app --port 8000
```

Server runs on http://localhost:8000 and receives `POST /webhooks/synthesia`.

## Test

```bash
pytest test_webhook.py
```

The tests generate real signatures (`hex(HMAC-SHA256(secret, timestamp + "." + rawBody))`) and cover valid, tampered-body, wrong-secret, missing-header and tolerance cases.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 synthesia --path /webhooks/synthesia
```

Create the Synthesia webhook with the printed Hookdeck URL as its `url` and `events: ["video.completed", "video.failed"]`, then create a video through the API.

## Notes

- The handler reads the exact bytes with `await request.body()`, verifies, then parses JSON.
- Synthesia expects a response within six seconds and retries twice over ten minutes. Keep the handler fast and idempotent.
- Old timestamps are accepted by default. Set `SYNTHESIA_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (the timestamp is Unix seconds).
