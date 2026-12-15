# Xobin Webhooks - FastAPI Example

Minimal example of receiving Xobin webhooks with `x-xobin-signature` verification.

## Prerequisites

- Python 3.9+
- A Xobin account with API access, and a webhook configured for track applicants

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

3. Set `XOBIN_WEBHOOK_SECRET` in `.env`: the custom secret from your Xobin webhook settings, or your company API key if you didn't set one.

## Run

```bash
uvicorn main:app --port 8000
```

Server runs on http://localhost:8000 and receives `POST /webhooks/xobin`.

## Test

```bash
pytest test_webhook.py
```

The tests generate real signatures (unpadded base64url HMAC-SHA256 of the raw body) and include a known-answer vector computed with the function from Xobin's docs.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 xobin --path /webhooks/xobin
```

Set the printed Hookdeck URL as the `url` of your track webhook (`POST /tracks/settings/webhooks` or `PUT /tracks/<track_id>/webhook`).

## Notes

- The handler reads the exact bytes with `await request.body()`, verifies, then parses JSON.
- The event name comes from the body's `event` field, falling back to the `x-xobin-event` header.
- Xobin signs no timestamp, so there is no replay window to check. Make handlers idempotent (use `event_id`).
