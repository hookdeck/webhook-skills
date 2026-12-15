# Greenhouse Webhooks - FastAPI Example

Minimal example of receiving Greenhouse Recruiting web hooks with `Signature` header verification.

## Prerequisites

- Python 3.10+
- A Greenhouse Recruiting user with access to **Configure > Dev Center > Web Hooks**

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

3. Set `GREENHOUSE_WEBHOOK_SECRET` in `.env` to the Secret key you set on the web hook in Greenhouse.

## Run

```bash
uvicorn main:app --port 8000
```

Server runs on http://localhost:8000 and receives `POST /webhooks/greenhouse`.

## Test

```bash
pytest test_webhook.py
```

The tests generate real signatures (`Signature: sha256 <hex(HMAC-SHA256(secret, rawBody))>`).

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 greenhouse --path /webhooks/greenhouse
```

Use the printed HTTPS URL as the web hook's Endpoint URL in Greenhouse. Saving the web hook sends a ping, which should get `200`.

## Notes

- The handler reads the exact bytes with `await request.body()`, verifies, then parses JSON.
- Missing, malformed or mismatched signatures get `401`. Every verified request gets `200`, including actions the example doesn't handle.
- Deduplicate on the `Greenhouse-Event-ID` header: Greenhouse retries any non-200 response.
