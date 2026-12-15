# DocuSeal Webhooks - FastAPI Example

Minimal example of receiving DocuSeal webhooks with `X-Docuseal-Signature` signature verification.

## Prerequisites

- Python 3.10+
- A DocuSeal account (cloud or self-hosted) with a webhook and its HMAC signing secret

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

3. Add the whole `whsec_...` signing secret (webhook page > Security > HMAC tab) to `.env` as `DOCUSEAL_WEBHOOK_SECRET`

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000, with the webhook endpoint at `POST /webhooks/docuseal`.

## Test

```bash
pytest test_webhook.py -v
```

The tests sign each request the way DocuSeal does (hex HMAC-SHA256 of `<timestamp>.<raw body>`, keyed with the whole `whsec_` secret) and cover bad, missing, malformed and stale signatures.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 8000 docuseal --path /webhooks/docuseal
```

Then set the tunnel URL as the webhook URL in DocuSeal (Console > Webhooks) and pick the events to receive (see `references/setup.md`).

## How it works

- A dependency reads `await request.body()` (the exact bytes) and checks the signature before anything else
- `X-Docuseal-Signature` is parsed as `<timestamp>.<hex>` and checked first; a mismatch or a timestamp more than 5 minutes away is rejected with 401
- The body is parsed only after the check and dispatched on `event_type` (`form.*`, `submission.*`, `template.*`)
