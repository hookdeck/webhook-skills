# Ghost Webhooks - FastAPI Example

Minimal example of receiving Ghost webhooks with `X-Ghost-Signature` verification.

## Prerequisites

- Python 3.10+
- A Ghost site (Ghost(Pro) or self-hosted) and an Administrator account to create a custom integration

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

3. Set `GHOST_WEBHOOK_SECRET` in `.env` to the **secret** you enter on the webhook in Ghost Admin. Ghost only signs requests when the webhook has a secret.

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000, with the webhook endpoint at `POST /webhooks/ghost`.

## Name the event

Ghost 6.45 and later put the event name in the body's top-level `event` field. Older versions send only the resource (`{"post": {"current": ..., "previous": ...}}`), so give each webhook a target URL that names its event, e.g. `https://example.com/webhooks/ghost?event=post.published`. The handler prefers the signed body field and falls back to the query parameter.

## Test

```bash
pytest
```

The tests sign each request the way Ghost does (hex HMAC-SHA256 of the raw body with the millisecond timestamp appended) and cover wrong secrets, tampered bodies and timestamps, and missing or malformed headers.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 8000 ghost --path /webhooks/ghost
```

In Ghost Admin go to **Settings > Advanced > Integrations > Add custom integration**, add a webhook with the tunnel URL (plus `?event=post.published` for Ghost before 6.45), your secret and an event, then trigger it (publish a post, add a member).

## How it works

- `await request.body()` gives the exact request bytes
- The signature is checked first (401 on failure), then the body is parsed
