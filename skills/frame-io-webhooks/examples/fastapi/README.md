# Frame.io Webhooks - FastAPI Example

Minimal example of receiving Frame.io (V4) webhooks with `X-Frameio-Signature` verification.

## Prerequisites

- Python 3.9+
- A Frame.io webhook and the signing secret returned when you created it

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

3. Add the signing secret to `.env` as `FRAME_IO_WEBHOOK_SECRET`. Frame.io shows it only once, in the response that creates the webhook.

## Run

```bash
uvicorn main:app --port 8000
```

Server runs on http://localhost:8000 and receives `POST /webhooks/frame-io`.

## Test

```bash
pytest test_webhook.py
```

The tests generate real signatures (`"v0=" + hex(HMAC-SHA256(secret, "v0:" + timestamp + ":" + rawBody))`) and check the published test vector from Frame.io's docs.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 frame-io --path /webhooks/frame-io
```

Use the printed Hookdeck URL as the webhook `url` when you create the webhook in Frame.io.

## Notes

- The handler reads the exact bytes with `await request.body()`, verifies, then parses JSON.
- Old timestamps are accepted by default. Set `FRAME_IO_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (the timestamp is Unix seconds).
