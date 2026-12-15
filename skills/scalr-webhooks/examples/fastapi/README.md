# Scalr Webhooks - FastAPI Example

Minimal example of receiving Scalr webhooks with `X-Signature` verification.

## Prerequisites

- Python 3.9+
- A Scalr account with permission to manage webhooks at the account scope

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

3. Add the secret key you set on the webhook in Scalr to `.env` as `SCALR_WEBHOOK_SECRET`.

## Run

```bash
uvicorn main:app --port 8000
```

Server runs on http://localhost:8000 and receives `POST /webhooks/scalr`.

## Test

```bash
pytest test_webhook.py
```

The tests generate real signatures (`hex(HMAC-SHA256(secret, rawBody + Date))`).

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 scalr --path /webhooks/scalr
```

Set the printed Hookdeck URL as the webhook URL in Scalr, then trigger a run in a workspace of an environment the webhook is assigned to.

## Notes

- The handler reads the exact bytes with `await request.body()`, verifies, then parses JSON.
- The signed message is the raw body **followed by** the `Date` header value, with no separator.
- Old `Date` headers are accepted by default. Set `SCALR_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window.
