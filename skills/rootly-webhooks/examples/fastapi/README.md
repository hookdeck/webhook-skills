# Rootly Webhooks - FastAPI Example

Minimal example of receiving Rootly outgoing webhooks with `X-Rootly-Signature` verification.

## Prerequisites

- Python 3.9+
- A Rootly webhook endpoint (**Settings → Webhooks**) and its signing secret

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

3. Add the endpoint's signing secret to `.env` as `ROOTLY_WEBHOOK_SECRET`. Rootly shows it once, when you save the endpoint.

## Run

```bash
uvicorn main:app --port 8000
```

Server runs on http://localhost:8000 and receives `POST /webhooks/rootly`.

## Test

```bash
pytest test_webhook.py
```

The tests generate real signatures (`hex(HMAC-SHA256(secret, t + rawBody))`, no separator) and include a fixed vector computed with `openssl`.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 rootly --path /webhooks/rootly
```

Use the printed Hookdeck URL as the endpoint URL in Rootly, then create or update an incident to trigger a delivery.

## Notes

- The handler reads the exact bytes with `await request.body()`, verifies, then parses JSON.
- Missing, malformed or mismatched signatures get `401`.
- Old timestamps are accepted by default. Set `ROOTLY_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (the timestamp is Unix seconds).
- Deduplicate on `event.id`: Rootly retries failed deliveries with the same payload.
