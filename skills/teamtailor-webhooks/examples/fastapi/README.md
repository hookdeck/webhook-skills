# Teamtailor Webhooks - FastAPI Example

Minimal example of receiving Teamtailor company webhooks with `TT-Signature` (v2) verification.

## Prerequisites

- Python 3.10+
- A Teamtailor company with the Webhooks feature and an Administrator account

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

3. Set `TEAMTAILOR_WEBHOOK_SECRET` in `.env` to the webhook's **signature key** (Teamtailor generates it when you add the webhook), and set the webhook's **signature version to v2**.

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000, with the webhook endpoint at `POST /webhooks/teamtailor`.

## Test

```bash
pytest
```

The tests sign each request the way Teamtailor's v2 scheme does (base64 of `t=<timestamp>,v2=<hex HMAC-SHA256 of "<timestamp>.<raw body>">`) and cover wrong keys, tampered bodies and timestamps, v1 signatures, and missing or malformed headers.

To receive real webhooks locally, start a tunnel (Teamtailor only delivers to HTTPS URLs; the tunnel URL is HTTPS):

```bash
npx hookdeck-cli listen 8000 teamtailor --path /webhooks/teamtailor
```

In Teamtailor go to **Settings > Integrations > Webhooks**, add a webhook with the tunnel URL and the events you want, then use its connection test or create a candidate.

## How it works

- `await request.body()` gives the exact request bytes
- The signature is checked first (401 on failure), then the body is parsed
- The event name is `payload.event_name` (`candidate.create`, `job_application.update`, ...)
