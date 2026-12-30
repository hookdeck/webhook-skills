# Zernio Webhooks - FastAPI Example

Minimal example of receiving Zernio webhooks with signature verification. It accepts v2 webhooks (`webhook-signature`, Standard Webhooks) and v1 webhooks (`X-Zernio-Signature`).

## Prerequisites

- Python 3.9+
- A Zernio account with a webhook and its signing secret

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

3. Set `ZERNIO_WEBHOOK_SECRET` in `.env` to the `secret` that `POST /v2/webhooks` returned

## Run

```bash
uvicorn main:app --port 8000
```

Server runs on http://localhost:8000

## Test

Run the automated tests:

```bash
pytest test_webhook.py -v
```

### Using Hookdeck CLI

```bash
# Forward webhooks to localhost
npx hookdeck-cli listen 8000 zernio --path /webhooks/zernio
```

Use the Hookdeck URL as the `url` of the webhook in Zernio, then call `POST /v2/webhooks/{webhookId}/tests` with the body `{}` to send a `webhook.test` event.

## Endpoint

- `POST /webhooks/zernio` - Receives and verifies Zernio webhook events
- `GET /health` - Health check
