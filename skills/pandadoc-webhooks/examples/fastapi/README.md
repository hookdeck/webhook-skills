# PandaDoc Webhooks - FastAPI Example

Minimal example of receiving PandaDoc webhooks with signature verification (the `?signature=` query parameter).

## Prerequisites

- Python 3.10+
- A PandaDoc webhook subscription and its shared key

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

3. Add the subscription's shared key to `.env` as `PANDADOC_WEBHOOK_KEY`

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000, with the webhook endpoint at `POST /webhooks/pandadoc`.

## Test

```bash
pytest test_webhook.py -v
```

The tests sign each body the way PandaDoc does (hex HMAC-SHA256 in `?signature=`), check a known answer, and cover wrong keys, tampered bodies, and missing, empty, repeated or malformed signature parameters.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 8000 pandadoc --path /webhooks/pandadoc
```

Then create a webhook subscription for the tunnel URL in the PandaDoc Developer Dashboard (see `references/setup.md`). PandaDoc appends `?signature=...` itself.

## How it works

- A dependency reads `await request.body()` (the exact bytes) and `request.query_params.getlist("signature")`
- The `signature` query parameter (exactly one) is checked first (401 on failure), then the body is parsed (400 if it isn't a JSON array)
- Each `{ event, data }` item in the array is dispatched on `event`; dedupe on the `X-PandaDoc-Webhook-Event-Id` header
