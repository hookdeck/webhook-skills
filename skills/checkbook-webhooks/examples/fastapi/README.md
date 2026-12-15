# Checkbook Webhooks - FastAPI Example

Minimal example of receiving Checkbook webhooks with `signature` header signature verification.

## Prerequisites

- Python 3.10+
- A Checkbook account (sandbox or live) and its webhook key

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

3. Add your Checkbook webhook key (Developer settings page of the dashboard) to `.env` as `CHECKBOOK_WEBHOOK_KEY`

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000, with the webhook endpoint at `POST /webhooks/checkbook`.

## Test

```bash
pytest test_webhook.py -v
```

The tests sign each request the way Checkbook does (hex HMAC-SHA256 of the raw body followed by the nonce), check Checkbook's published example, and cover bad, missing and malformed signatures.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 8000 checkbook --path /webhooks/checkbook
```

Then set the tunnel URL as the webhook URL in the Developer settings of your Checkbook dashboard (see `references/setup.md`).

## How it works

- A dependency reads `await request.body()` (the exact bytes) and checks the signature before anything else
- The `signature` header is parsed as `nonce=<nonce>,signature=<hex>` (optional whitespace after the comma) and checked first (401 on failure)
- The body is parsed only after the check; Checkbook names the object in `type` (`CHECK`, `INVOICE`, `ACCOUNT`, `PREFUND_ACCOUNT`, `CHECKBOOK`, `USER`)
