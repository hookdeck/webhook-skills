# Mixmax Webhooks - FastAPI Example

Minimal example of receiving Mixmax webhooks with `X-Mixmax-Signature` verification.

## Prerequisites

- Python 3.9+
- A Mixmax webhook with a signing secret (`whsec_...`): a rule's **Post to webhook** action, or the call recording webhook under **Admin center > API keys**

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

3. Add the signing secret to `.env` as `MIXMAX_WEBHOOK_SECRET`. Paste the signing secret (it starts with whsec_) that Mixmax showed when you saved the webhook. Webhook actions saved before Mixmax began signing have no secret until you rotate one; leave verification off for those. This example rejects unsigned deliveries, so rotate the action's secret first (`PATCH /v1/rules/{id}/actions/{actionId}` with `{"rotateSigningSecret": true}`).

## Run

```bash
uvicorn main:app --port 8000
```

Server runs on http://localhost:8000 and receives `POST /webhooks/mixmax`.

## Test

```bash
pytest test_webhook.py
```

The tests include Mixmax's published test vector and generate real signatures (`"v1," + base64(HMAC-SHA256(base64decode(secret without whsec_), "id.timestamp.rawBody"))`).

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 mixmax --path /webhooks/mixmax
```

Use the printed Hookdeck URL as the webhook URL in Mixmax, then trigger the rule (or click **Send test event** for the call recording webhook).

## Notes

- The handler reads the exact bytes with `await request.body()`, verifies, then parses JSON.
- Old timestamps are accepted by default. Set `MIXMAX_WEBHOOK_TOLERANCE_SECONDS` (for example `300`, Mixmax's recommended 5 minutes) to opt in to a window; the timestamp is Unix seconds.
