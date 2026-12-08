# Autodesk Flow Production Tracking Webhooks - FastAPI Example

Minimal example of receiving Autodesk Flow Production Tracking (formerly ShotGrid / Shotgun) webhooks with signature verification (`X-SG-SIGNATURE`: `sha1=` + hex HMAC-SHA1 of the raw body).

## Prerequisites

- Python 3.10+
- A Flow Production Tracking webhook with a **Secret Token** set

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

3. Set `AUTODESK_FLOW_WEBHOOK_SECRET` in `.env` to the webhook's Secret Token

Set a Secret Token on the webhook in Flow Production Tracking (formerly ShotGrid) and paste it here. Without one, deliveries are unsigned and fail verification.

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000 and receives webhooks at `POST /webhooks/autodesk-flow`.

The route reads the body with `await request.body()` so the signature is computed over the exact bytes received.

The handler accepts both payload shapes (default single delivery and "Deliver in Batched Format"), checks the custom-event list before the `Shotgun_<Entity>_<New|Change|Retirement|Revival>` pattern, and tolerates oversized payloads whose `old_value`/`new_value` were stripped. A missing or invalid signature, or an unset secret, returns `401`.

Flow requires a response within 6 seconds and throttles the whole site by total response time, so the route returns `200` and processes deliveries in a FastAPI `BackgroundTasks` task. Use a real queue for heavy work.

## Test

Run the automated tests (they generate real HMAC-SHA1 signatures):

```bash
pytest test_webhook.py
```

To receive real webhooks locally:

```bash
npx hookdeck-cli listen 8000 autodesk-flow --path /webhooks/autodesk-flow
```

Put the printed URL in the webhook's URL field in Flow Production Tracking, then trigger an event (for example, edit a Shot's description). There is no test-ping button.
