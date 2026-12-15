# Finch Webhooks - FastAPI Example

Minimal example of receiving Finch webhooks with `Finch-Signature` verification.

## Prerequisites

- Python 3.9+
- A Finch application on a plan with webhooks, and a webhook registered in the [Finch Developer Dashboard](https://dashboard.tryfinch.com/)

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

3. Add the webhook secret the Finch Developer Dashboard showed when you registered the webhook to `.env` as `FINCH_WEBHOOK_SECRET`. It is shown only once.

## Run

```bash
python main.py
```

Server runs on http://localhost:8000 and receives `POST /webhooks/finch`.

## Test

```bash
pytest test_webhook.py -v
```

The tests generate real signatures (`base64(HMAC-SHA256(base64decode(secret), "eventId.timestamp.body"))`) and check Finch's published SDK test vector.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 finch --path /webhooks/finch
```

Register the printed Hookdeck URL as a webhook endpoint in the Finch Developer Dashboard, then use the dashboard's test button (it sends `event_type: "test"`).

## Notes

- The handler reads `await request.body()` so the exact bytes are verified, then parses JSON.
- Verification is manual because the `finch-api` SDK's `client.webhooks.unwrap()` always enforces a 5-minute timestamp window, which rejects Hookdeck retries and replays.
- Old timestamps are accepted by default. Set `FINCH_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (the timestamp is Unix seconds).
