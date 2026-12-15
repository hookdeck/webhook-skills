# Anchor Webhooks - FastAPI Example

Minimal example of receiving Anchor (getanchor.co) webhooks with `x-anchor-signature` verification.

## Prerequisites

- Python 3.10+
- An Anchor webhook and the token you set when creating it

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

3. Add the webhook's token to `.env` as `ANCHOR_WEBHOOK_SECRET`

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000, with the webhook endpoint at `POST /webhooks/anchor`.

## Test

```bash
pytest test_webhook.py -v
```

The tests include the known answer from Anchor's docs (token `1234`, body `{"hello": "world"}`) and cover wrong tokens, tampered bodies, and missing or malformed signatures (including base64 of the raw digest instead of the hex text).

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 8000 anchor --path /webhooks/anchor
```

Then create an Anchor webhook pointing at the tunnel URL (Dashboard → Settings → Developers → Webhooks, or `POST /api/v1/webhooks`; see `references/setup.md`).

## How it works

- A dependency reads `await request.body()` (the exact bytes) and checks the signature (401 on failure)
- The body is parsed only after the check (400 if it isn't a JSON object)
- Events are dispatched on `data.type` (JSON:API); dedupe retries on `data.id`
- Success is answered with exactly 200, which is what Anchor treats as delivered
