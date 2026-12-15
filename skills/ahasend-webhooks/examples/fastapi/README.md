# AhaSend Webhooks - FastAPI Example

Minimal example of receiving AhaSend webhooks with Standard Webhooks signature verification (`webhook-id`, `webhook-timestamp`, `webhook-signature`).

## Prerequisites

- Python 3.9+
- An AhaSend account with a webhook and its `aha-whsec-` secret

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

3. Add your webhook secret to `.env` as `AHASEND_WEBHOOK_SECRET`. Paste it exactly as AhaSend returned it, including the `aha-whsec-` prefix (`aha-rsec-` for an inbound route). Do not strip the prefix or base64-decode it.

## Run

```bash
uvicorn main:app --port 8000
```

Server runs on http://localhost:8000 and receives `POST /webhooks/ahasend`.

## Test

```bash
pytest test_webhook.py
```

The tests generate real signatures (`base64(HMAC-SHA256(secret, "<id>.<timestamp>.<body>"))`, keyed with the whole secret string) and include a known-answer vector checked against AhaSend's official `@ahasend/sdk` verifier.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 ahasend --path /webhooks/ahasend
```

Set the printed Hookdeck URL as the webhook URL in the AhaSend dashboard, then use **Send Test Event** on the webhook's details page.

## Notes

- The handler reads the exact bytes with `await request.body()`, verifies, then parses JSON.
- Manual verification is used because the Python `standardwebhooks` library base64-decodes string secrets. If you use it instead, pass the secret as bytes (`Webhook(secret.encode("utf-8"))`), and note that it enforces its own five-minute timestamp window.
- Old timestamps are accepted by default. Set `AHASEND_WEBHOOK_TOLERANCE_SECONDS` to opt in to a replay window.
- Use the `webhook-id` header (not the payload's `webhook_id`) as the idempotency key.
