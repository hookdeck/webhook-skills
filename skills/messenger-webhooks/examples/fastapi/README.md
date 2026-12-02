# Facebook Messenger Webhooks - FastAPI Example

Minimal example of receiving Facebook Messenger Platform webhooks with the GET
verification handshake and `X-Hub-Signature-256` signature verification over the
raw (escaped-unicode) body.

## Prerequisites

- Python 3.9+
- A published [Meta for Developers](https://developers.facebook.com/) app with Messenger, and a Facebook Page

## Setup

1. Install dependencies:
   ```bash
   python3 -m venv venv && source venv/bin/activate
   pip install -r requirements.txt
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Add `MESSENGER_APP_SECRET` (App settings > Basic > App Secret) and
   `MESSENGER_VERIFY_TOKEN` (any string; enter the same value in Messenger > Settings) to `.env`.

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000

## Test

### Using Hookdeck CLI

Create a Hookdeck source with the **Facebook Messenger** source type, which answers
Meta's `GET` verification request, then forward its events to localhost:

```bash
# "messenger" is the name of a source you created with the Facebook Messenger source type
npx hookdeck-cli listen 8000 messenger --path /webhooks/messenger
```

Use the source URL as the **Callback URL** in Messenger > Settings, subscribe the
fields you need, then subscribe your Page via `POST /<PAGE_ID>/subscribed_apps`.

Check the handshake locally:

```bash
curl "localhost:8000/webhooks/messenger?hub.verify_token=YOUR-VERIFY-TOKEN&hub.challenge=CHALLENGE_ACCEPTED&hub.mode=subscribe"
```

### Run the tests

```bash
pytest test_webhook.py -v
```

## Endpoints

- `GET /webhooks/messenger` - Verification handshake (echoes `hub.challenge`)
- `POST /webhooks/messenger` - Verifies the signature, then dispatches `entry[].messaging[]` and `standby[]` events: `messages`, `message_echoes`, `messaging_postbacks`, `message_reads`, `message_deliveries`, `message_reactions`, `messaging_optins`, `messaging_referrals`, `message_edits`, `messaging_account_linking`
