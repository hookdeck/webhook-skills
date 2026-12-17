# Ampost Webhooks - FastAPI Example

Minimal example of receiving Ampost webhooks with signature verification.

## Prerequisites

- Python 3.9+
- Ampost account with a webhook secret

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

3. Add your Ampost webhook secret to `.env`. Paste the whole secret, including the whsec_ prefix. Ampost uses it as a plain HMAC key. Ampost shows the full secret only when you create the webhook or rotate its secret.

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000

## Test

```bash
pytest test_webhook.py -v
```

### Using Hookdeck CLI

```bash
# Forward webhooks to localhost
npx hookdeck-cli listen 8000 ampost --path /webhooks/ampost
```

Then use the Hookdeck URL as your Ampost webhook URL.

## Endpoint

- `POST /webhooks/ampost` - Verifies `Ampost-Signature` (`sha256=<hex>` HMAC-SHA256 of `<Ampost-Timestamp>.<raw body>`) over `await request.body()` and dispatches on the body's `type`: `post.published`, `post.partial`, `post.failed`, `post.platform.published`, `post.platform.failed`, `account.needs_reconnect`, `account.disconnected` and `webhook.test` (others are logged). Invalid signatures get `401`.
- Optional `AMPOST_WEBHOOK_TOLERANCE_SECONDS` rejects old timestamps (off by default).
