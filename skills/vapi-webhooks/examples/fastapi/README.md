# Vapi Webhooks - FastAPI Example

Receiving Vapi **Server URL** webhooks in FastAPI, verifying the HMAC
signature, and returning the JSON body Vapi requires for its five request/response
message types.

> **Verification.** Vapi signs requests only when the server URL has an HMAC
> credential. With Vapi's defaults, `x-signature` is a hex HMAC of
> `{x-timestamp}.{raw body}` keyed with the credential's secret, and the handler
> recomputes it over the raw body and compares in constant time. Set
> `VAPI_HMAC_ALGORITHM`, `VAPI_PAYLOAD_FORMAT` or `VAPI_SIGNATURE_ENCODING` if you
> changed them on the credential. Bearer Token and OAuth credentials are covered in
> the skill's `references/verification.md`.

## Prerequisites

- Python 3.9+
- A Vapi account with a server URL that has an HMAC credential attached, and
  that credential's secret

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

3. Add the credential's secret to `.env` as `VAPI_WEBHOOK_SECRET`.

## Run

```bash
uvicorn main:app --reload --port 8000
```

## Test

```bash
pytest
```

### Receive webhooks locally

```bash
npx hookdeck-cli listen 8000 vapi --path /webhooks/vapi
```

## Endpoint

- `POST /webhooks/vapi` - Verifies `x-signature`, dispatches on
  `message.type`, and returns the required JSON body for the request/response
  types.
