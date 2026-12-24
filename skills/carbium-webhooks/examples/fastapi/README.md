# Carbium Webhooks - FastAPI Example

Minimal example of receiving Carbium webhooks with signature verification.

`verify_webhook` from Carbium's package [`carbium`](https://pypi.org/project/carbium/) checks the signature. The body is read
with `await request.body()`, so the exact bytes are checked.

## Prerequisites

- Python 3.11+
- A Carbium webhook (Dev, Business or Pro plan) and its signing secret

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

3. Add the signing secret to `.env` as `CARBIUM_WEBHOOK_SECRET`, `whsec_` prefix included. Carbium shows it
   once, when the webhook is created or its secret is rotated.

The timestamp check is off by default, because Hookdeck retries and replays keep the original
timestamp. To turn it on for direct delivery, set `CARBIUM_WEBHOOK_TOLERANCE_SECONDS` (Carbium advises `300`).

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000

## Test

```bash
pytest test_webhook.py
```

To send a real signed delivery, use the test button of the webhook on the Carbium dashboard, or call
`POST https://carbium.sh/v1/webhooks/{id}/test`.

## Endpoints

- `POST /webhooks/carbium` - Receives and verifies Carbium webhooks
- `GET /health` - Health check


## Local Testing with Hookdeck

```bash
npx hookdeck-cli listen 8000 carbium --path /webhooks/carbium
```

Use the printed HTTPS URL as the webhook's `url`, then send a test delivery.
