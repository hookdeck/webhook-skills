# Paycor Webhooks - FastAPI Example

Minimal example of receiving Paycor webhooks with `paycor-signature` verification verification.

## Prerequisites

- Python 3.10+
- A Paycor AppCreator app with Event Subscriptions, its Event Notification URL and Event Secret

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

3. Set `PAYCOR_EVENT_SECRET` in `.env` to the Event Secret from AppCreator, and `PAYCOR_NOTIFICATION_URL` to the Event Notification URL exactly as entered in AppCreator. Paycor signs that URL, so take it from configuration: a URL rebuilt from `Host` or `X-Forwarded-*` headers changes behind proxies and tunnels and won't match. Behind Hookdeck, set it to the Hookdeck source URL, because that is the URL Paycor signed

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000, with the webhook endpoint at `POST /webhooks/paycor`.

## Test

```bash
pytest test_webhook.py -v
```

The tests sign each notification the way Paycor's C# Event Validation sample does (base64 HMAC-SHA256 of URL + body + `Date`) and cover wrong secrets, tampered bodies, other URLs and dates, missing and malformed headers, invalid JSON and missing configuration.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 8000 paycor --path /webhooks/paycor
```

Set `PAYCOR_NOTIFICATION_URL` to the tunnel URL printed by the CLI (exactly as shown, no query parameters added), restart the server, and enter the same URL as the Event Notification URL in AppCreator (or pass it as `NotificationURL` to Paycor's Mock Event Notification endpoint).

## How it works

- A dependency reads `await request.body()` (the exact bytes) before anything is parsed
- The handler checks `paycor-signature` against the base64 HMAC-SHA256 of `<PAYCOR_NOTIFICATION_URL><raw body><Date header>`, with no separators (401 on failure)
- The body is parsed only after verification; events are routed on `EventType`, and `EventId` is the idempotency key
- Notifications point to the changed item (`ItemId`, `Resource.Url`): fetch the data from the Paycor API in a background job
