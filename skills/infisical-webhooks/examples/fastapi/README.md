# Infisical Webhooks - FastAPI Example

Minimal example of receiving Infisical webhooks with `x-infisical-signature` verification.

## Prerequisites

- Python 3.10+
- An Infisical project and permission to manage its webhooks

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

3. Set `INFISICAL_WEBHOOK_SECRET` in `.env` to the **secret key** you enter on the webhook in Infisical (Project Settings > Webhooks). Infisical only signs requests when the webhook has a secret key.

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000, with the webhook endpoint at `POST /webhooks/infisical`.

## Test

```bash
pytest
```

The tests sign each request the way Infisical does (`t=<ms>;` plus the hex HMAC-SHA256 of the raw body) and cover wrong secrets, tampered bodies, and missing or malformed headers.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 8000 infisical --path /webhooks/infisical
```

Create a webhook in Infisical with the tunnel URL and your secret key, then click **Test** on it to send a `test` event.

## How it works

- `await request.body()` gives the exact request bytes
- The signature is checked first (401 on failure), then the body is parsed
- The event name is in the body's `event` field (`secrets.modified`, `test`, ...)
