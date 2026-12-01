# Walmart Webhooks - FastAPI Example

Minimal example of receiving Walmart Marketplace notifications with FastAPI, checking the BASIC_AUTH credential Walmart sends.

## Prerequisites

- Python 3.10+
- A Walmart Marketplace subscription whose `authDetails` uses `BASIC_AUTH` with a username and password you chose

## Setup

1. Install dependencies:
   ```bash
   pip install -r requirements.txt
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Set `WALMART_WEBHOOK_USERNAME` and `WALMART_WEBHOOK_PASSWORD` to the values in the subscription's `authDetails`. If you set an `authHeaderName` other than `Authorization`, set `WALMART_AUTH_HEADER` too.

## Run

```bash
uvicorn main:app --reload --port 3000
```

## Test

```bash
pytest
```

### Receive real notifications locally

```bash
npx hookdeck-cli listen 3000 walmart --path /webhooks/walmart
```

Use the Hookdeck URL as the `eventUrl` in Walmart's Test notification API (`POST /v3/webhooks/test`) or in a subscription.

## How verification works

Walmart doesn't sign notifications. Each subscription can carry optional `authDetails`, and Walmart sends the credential in the header named by `authHeaderName`. With `BASIC_AUTH` that's the Base64 of `userName:password`; Walmart's supplier docs show it with a `Basic ` prefix and the Marketplace reference without, so the handler accepts both and compares in constant time. It fails closed with a 500 when the credentials aren't set, then routes on `source.eventType`.

## Endpoint

- `POST /webhooks/walmart` - Receives Walmart notifications
