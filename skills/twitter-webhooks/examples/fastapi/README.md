# Twitter / X Webhooks - FastAPI Example

Minimal example of receiving X (Twitter) webhooks with CRC handling and
signature verification. It handles X Activity API events
(`data.event_type`) and Account Activity API payloads (keyed by activity).

## Prerequisites

- Python 3.10+
- An approved X developer account and an App in the X Developer Console
- Your app's **OAuth 2.0 Client Secret** (or, for an OAuth 1.0-only app, its
  consumer secret / API Secret Key)

## Setup

1. Install dependencies:
   ```bash
   pip install -r requirements.txt
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Set `TWITTER_CLIENT_SECRET` in `.env` (X Developer Console, your App,
   **Keys and tokens**). Set `TWITTER_CONSUMER_SECRET` only if your app still
   receives the legacy `X-Twitter-Webhooks-Signature` header.

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000

## Test

### Using Hookdeck CLI

Create an **X** source named `twitter` in your Hookdeck project with your app's
client secret, and register that source's URL with `POST /2/webhooks`. The
Hookdeck X source answers X's CRC itself. Then forward it to this server:

```bash
npx hookdeck-cli listen 8000 twitter --path /webhooks/twitter
```

### Run Unit Tests

```bash
pytest test_webhook.py -v
```

## Endpoints

- `GET /webhooks/twitter` - Answers the CRC `crc_token` challenge with a `response_token`.
- `POST /webhooks/twitter` - Verifies `X-Twitter-Webhooks-Signature-OAuth2` (client secret) or `X-Twitter-Webhooks-Signature` (consumer secret) against the raw body and routes the event.
