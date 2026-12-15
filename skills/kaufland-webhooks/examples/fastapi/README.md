# Kaufland Webhooks - FastAPI Example

Minimal example of receiving Kaufland webhooks with `Shop-Signature` verification and the subscription challenge verification.

## Prerequisites

- Python 3.10+
- A Kaufland Marketplace seller account with Seller API keys (client key and secret key)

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

3. Set `KAUFLAND_SECRET_KEY` in `.env` to your Seller API secret key, and `KAUFLAND_CALLBACK_URL` to the `callback_url` exactly as registered in the subscription. Kaufland signs that URL, so take it from configuration: a URL rebuilt from `Host` or `X-Forwarded-*` headers changes behind proxies and tunnels and won't match. Behind Hookdeck, set it to the Hookdeck source URL, because that is the URL Kaufland signed

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000, with the webhook endpoint at `POST /webhooks/kaufland`.

## Test

```bash
pytest test_webhook.py -v
```

The tests include Kaufland's published signing example (`da0b65f5...2e2a`), sign notifications the way Kaufland does, answer the `mode=subscribe` challenge, and cover wrong keys, tampered bodies, other URLs, missing and malformed headers, invalid JSON and missing configuration.

To receive real webhooks locally, start a tunnel:

```bash
npx hookdeck-cli listen 8000 kaufland --path /webhooks/kaufland
```

Set `KAUFLAND_CALLBACK_URL` to the tunnel URL printed by the CLI (exactly as shown, no query parameters added), restart the server, then subscribe with `POST https://sellerapi.kaufland.com/v2/subscriptions?storefront=de` using that URL as `callback_url` (see `references/setup.md`). Hookdeck answers the `mode=subscribe` challenge when Kaufland calls a Hookdeck source; the handler here answers it too when Kaufland calls your server directly.

## How it works

- A dependency reads `await request.body()` (the exact bytes) before anything is parsed
- `GET /webhooks/kaufland?mode=subscribe&challenge=...` echoes the challenge as `text/plain`
- A `POST` is checked first: `Shop-Signature` must be the hex HMAC-SHA256 of `POST\n<KAUFLAND_CALLBACK_URL>\n<raw body>\n<Shop-Timestamp>` (401 on failure)
- The body is parsed only after verification; events are routed on `event_name`, and `id_message` is the idempotency key
- Most notifications only point to a `resource`: fetch it from the Seller API in a background job
