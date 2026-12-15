# Personio Webhooks - FastAPI Example

Minimal example of receiving Personio webhooks with `X-Personio-Webhook-Signature` verification.

## Prerequisites

- Python 3.9+
- A Personio API client with the `personio:webhooks:write` scope, and a webhook's signing secret

## Setup

1. Install dependencies:
   ```bash
   python -m venv venv && source venv/bin/activate && pip install -r requirements.txt
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Set `PERSONIO_WEBHOOK_SECRET` in `.env` to the signing secret's `value` from the response that created it (`POST /v2/webhooks/{id}/signing-secret`). Personio returns it only once. It is used verbatim as the HMAC key.

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000 and receives `POST /webhooks/personio`.

## Test

```bash
pytest test_webhook.py -v
```

The tests include Personio's published test vector and generate real signatures (`hex(HMAC-SHA256(secret, "{timestamp}.{rawBody}"))`).

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 personio --path /webhooks/personio
```

Set the printed Hookdeck URL as the webhook `url` (`POST /v2/webhooks` or `PATCH /v2/webhooks/{id}`), then call `POST /v2/webhooks/{id}/ping` to send a test event.

## Notes

- The handler reads the exact bytes with `await request.body()`, verifies, then parses JSON.
- `X-Personio-Webhook-Signature` can hold two comma-separated signatures during a secret rotation; the request is accepted if either matches.
- Old timestamps are accepted by default. Set `PERSONIO_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (Personio recommends 5 minutes, but Hookdeck retries resend the original timestamp).
- Respond within 3 seconds; Personio counts slower responses as failures and retries.
