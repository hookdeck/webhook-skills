# Juro Webhooks - FastAPI Example

Minimal example of receiving Juro webhooks with `signature` header verification.

## Prerequisites

- Python 3.9+
- A Juro account with access to [Settings → Integrations → Webhooks](https://app.juro.com/settings/integrations/webhooks)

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

3. Set `JURO_WEBHOOK_SECRET` in `.env` to the secret key set on the webhook in Juro (Security → Secret key).

## Run

```bash
uvicorn main:app --port 8000
```

Server runs on http://localhost:8000 and receives `POST /webhooks/juro`.

## Test

```bash
pytest test_webhook.py
```

The tests generate real signatures (`"sha256 " + hex(HMAC-SHA256(secret, rawBody))`).

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 juro --path /webhooks/juro
```

Set the printed Hookdeck URL as the webhook URL in Juro, then create or sign a test contract.

## Notes

- The handler reads the exact bytes with `await request.body()`, verifies, then parses JSON.
- Missing, malformed or mismatched signatures get `401`. Juro signs no timestamp, so there is no replay window; keep handlers idempotent.
- Dispatch is on `payload["event"]["type"]`; `payload["contract"]` holds the contract.
