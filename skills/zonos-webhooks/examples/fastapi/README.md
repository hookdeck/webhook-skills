# Zonos Webhooks - FastAPI Example

Minimal example of receiving Zonos webhooks with `zonos-signature` verification.

## Prerequisites

- Python 3.10+
- A Zonos account with API access (to create webhooks through the GraphQL API)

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

3. Set `ZONOS_WEBHOOK_SECRET` in `.env` to the `secret` returned by the `webhookCreate` mutation. Zonos only returns it once.

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000, with the webhook endpoint at `POST /webhooks/zonos`.

## Name the webhook type

Each Zonos webhook has one `type`. Shipment, order modification and order return bodies carry it as `eventType`, but order bodies (`ORDER_CREATED`, `ORDER_STATUS_CHANGED`, `ORDER_CANCELED`) are the Order itself. Register each order webhook with a URL that names its type, e.g. `https://example.com/webhooks/zonos?type=ORDER_CREATED`. The handler prefers the signed `eventType` and falls back to the query parameter.

## Test

```bash
pytest
```

The tests sign each request the way Zonos does (`timestamp=<ms>,hmac=` plus the base64 HMAC-SHA256 of the raw body) and cover wrong secrets, tampered bodies, and missing or malformed headers.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 8000 zonos --path /webhooks/zonos
```

Then create a webhook whose `url` is the tunnel URL (see `references/setup.md`).

## How it works

- `await request.body()` gives the exact request bytes
- The signature is checked first (401 on failure), then the body is parsed
