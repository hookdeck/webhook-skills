# Trengo Webhooks - FastAPI Example

Minimal example of receiving Trengo webhooks with `Trengo-Signature` signature verification.

## Prerequisites

- Python 3.10+
- A Trengo account with access to Settings > Apps & Integrations > Webhooks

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

3. Add the signing secret of your Trengo webhook to `.env` as `TRENGO_SIGNING_SECRET`

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000, with the webhook endpoint at `POST /webhooks/trengo`.

## Test

```bash
pytest test_webhook.py -v
```

The tests sign each request the way Trengo does (hex HMAC-SHA256 of `<timestamp>.<raw body>`), send form-encoded and JSON bodies, and cover bad, missing and malformed signatures.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 8000 trengo --path /webhooks/trengo
```

Then create a webhook in Trengo (Settings > Apps & Integrations > Webhooks) for each type you need, with the tunnel URL plus `?type=<TYPE>`, e.g. `.../webhooks/trengo?type=INBOUND` (see `references/setup.md`).

## How it works

- A dependency reads `await request.body()` (the exact bytes) and checks the signature before anything else
- `Trengo-Signature` is parsed as `<timestamp>;<hex>` and checked first (401 on failure)
- Only then is the body parsed by content type: `application/x-www-form-urlencoded` (what Trengo sends) or JSON
- Trengo doesn't put the webhook type in most bodies, so the handler reads the body's `type` (WHATSAPP_* webhooks) or the `?type=` label you add to each webhook URL
