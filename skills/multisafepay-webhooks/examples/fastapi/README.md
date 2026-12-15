# MultiSafepay Webhooks - FastAPI Example

Minimal example of receiving MultiSafepay POST notifications with `Auth` header (HMAC-SHA512) verification, answered with `OK`.

## Prerequisites

- Python 3.10+
- A MultiSafepay account (test or live) and the website API key

## Setup

1. Create a virtual environment and install dependencies:
   ```bash
   python -m venv venv
   source venv/bin/activate
   pip install -r requirements.txt
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Set `MULTISAFEPAY_API_KEY` in `.env` to your **website API key**. Optionally set `MULTISAFEPAY_MAX_AGE_SECONDS` (e.g. `600`) to reject old notifications.

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000, with the webhook endpoint at `POST /webhooks/multisafepay`.

## Use POST notifications

Only POST notifications are signed. Set `payment_options.notification_method` to `POST` when you create orders (and the webhook URL on the website in your dashboard). GET notifications carry no body or signature and get a 401 here.

## Test

```bash
pytest
```

The tests sign each request the way MultiSafepay does (base64 of `<timestamp>:<hex HMAC-SHA512 of "<timestamp>:<raw body>">`), decode the Auth header example from MultiSafepay's docs, and cover wrong keys, tampered bodies and timestamps, and missing or malformed headers.

To receive real notifications locally, start a tunnel:

```bash
npx hookdeck-cli listen 8000 multisafepay --path /webhooks/multisafepay
```

Use the tunnel URL as the order's `notification_url` (with `notification_method: "POST"`) and pay a test order.

## How it works

- `await request.body()` gives the exact request bytes
- The signature is checked first (401 on failure), then the body (the transaction) is parsed
- A successful notification gets `200` with the plain-text body `OK`; anything else makes MultiSafepay resend it (3 times, 15 minutes apart)
