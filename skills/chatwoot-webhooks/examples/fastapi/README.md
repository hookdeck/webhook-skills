# Chatwoot Webhooks - FastAPI Example

Minimal example of receiving Chatwoot webhooks with `X-Chatwoot-Signature` verification.

## Prerequisites

- Python 3.9+
- A Chatwoot account (cloud or self-hosted, on a version that signs webhooks) with a webhook configured under **Settings → Integrations → Webhooks**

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

3. Add the webhook secret shown on the webhook's edit form in Chatwoot to `.env` as `CHATWOOT_WEBHOOK_SECRET`.

## Run

```bash
uvicorn main:app --port 8000
```

Server runs on http://localhost:8000 and receives `POST /webhooks/chatwoot`.

## Test

```bash
pytest test_webhook.py
```

The tests generate real signatures (`sha256=` + hex `HMAC-SHA256(secret, "<timestamp>.<rawBody>")`) and include a fixed known-answer vector.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 chatwoot --path /webhooks/chatwoot
```

Use the printed Hookdeck URL as the webhook URL in Chatwoot (**Settings → Integrations → Webhooks → Add new webhook**).

## Notes

- The handler reads the exact bytes with `await request.body()`, verifies, then parses JSON.
- Old timestamps are accepted by default. Set `CHATWOOT_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (the timestamp is Unix seconds).
- `X-Chatwoot-Delivery`, when present, is a unique delivery ID you can use to deduplicate.
