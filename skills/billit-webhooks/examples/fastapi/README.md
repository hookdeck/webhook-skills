# Billit Webhooks - FastAPI Example

Minimal example of receiving Billit webhooks with `Billit-Signature` verification.

## Prerequisites

- Python 3.9+
- A Billit account (sandbox: https://my.sandbox.billit.be) and API access to create a webhook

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

3. Add the Secret to `.env` as `BILLIT_WEBHOOK_SECRET`. Paste the secret Billit returned when you created the webhook (`POST /v1/webhooks`).

## Run

```bash
uvicorn main:app --port 8000
```

Server runs on http://localhost:8000 and receives `POST /webhooks/billit`.

## Test

```bash
pytest test_webhook.py
```

The tests generate real signatures: header `t=<unix seconds>,s=<hex>` where `s = hex(HMAC-SHA256(secret, "<t>." + rawBody))`.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 billit --path /webhooks/billit
```

Billit only delivers to HTTPS URLs, so use the printed Hookdeck URL as `WebhookURL` when you create the webhook.

## Notes

- The handler reads the exact bytes with `await request.body()`, verifies, then parses JSON.
- Responds `401` when `Billit-Signature` is missing, malformed or does not match.
- Dispatches on `UpdatedEntityType` (`Order` / `Message`) and `WebhookUpdateTypeTC` (`I` / `U` / `D`), and logs anything else.
- Old timestamps are accepted by default. Set `BILLIT_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (the `t=` value is Unix seconds).
