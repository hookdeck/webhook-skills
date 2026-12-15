# Chatwork Webhooks - FastAPI Example

Minimal example of receiving Chatwork webhooks with `X-ChatWorkWebhookSignature` verification.

## Prerequisites

- Python 3.9+
- A Chatwork account with a webhook (see the skill's `references/setup.md`)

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

3. Set `CHATWORK_WEBHOOK_SECRET` in `.env`. Paste the webhook token from the webhook's edit page in Chatwork, exactly as shown. Chatwork signs with the token's base64-decoded bytes.

## Run

```bash
uvicorn main:app --port 8000
```

Server runs on http://localhost:8000 and receives `POST /webhooks/chatwork`.

## Test

```bash
pytest test_webhook.py
```

The tests generate real signatures and include a fixed known-answer vector (token, body, signature) that all three examples share.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 chatwork --path /webhooks/chatwork
```

Set the printed `https://` Hookdeck URL as the Webhook URL in Chatwork, then post a message in the watched room (room event) or get mentioned (account event).

## Notes

- Chatwork signs `base64(HMAC-SHA256(base64_decode(token), rawBody))`. The example decodes the token for you; keying with the token string never matches.
- The handler reads the exact bytes with `await request.body()`, verifies, then parses JSON.
- The signature is read from `X-ChatWorkWebhookSignature`, falling back to the `chatwork_webhook_signature` query parameter only when the header is absent.
- Missing, malformed or wrong signature: `401`. Token not configured: `500`. A verified request, including unknown event types: a small `200` within 10 seconds. Chatwork never retries, and too many failures make it disable the webhook.
