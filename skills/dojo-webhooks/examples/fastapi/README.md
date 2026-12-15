# Dojo Webhooks - FastAPI Example

Minimal example of receiving Dojo webhooks with `dojo-signature` verification.

## Prerequisites

- Python 3.10+
- A Dojo account with a webhook subscription and its secret value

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

3. Add the webhook secret's value to `.env` as `DOJO_WEBHOOK_SECRET`

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000, with the webhook endpoint at `POST /webhooks/dojo`.

## Test

```bash
pytest test_webhook.py -v
```

The tests include Dojo's published worked example (secret, body and `sha256=4B-49-...` signature) and cover wrong secrets, tampered bodies, and missing or malformed signatures.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 8000 dojo --path /webhooks/dojo
```

Then subscribe the tunnel URL to events in the Dojo Developer Portal or with `POST /webhooks` (see `references/setup.md`).

## How it works

- A dependency reads `await request.body()` (the exact bytes) and checks the signature (401 on failure)
- The body is parsed only after the check (400 if it isn't a JSON object)
- Events are dispatched on the body's `event` field; dedupe retries on `id`
