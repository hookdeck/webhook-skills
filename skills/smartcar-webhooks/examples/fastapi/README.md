# Smartcar Webhooks - FastAPI Example

Minimal example of receiving Smartcar webhooks in FastAPI, with `SC-Signature`
verification and VERIFY-challenge handling.

## Prerequisites

- Python 3.9+
- A Smartcar Dashboard account and an **Application Management Token** (AMT)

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

3. Add your Application Management Token to `.env` as
   `SMARTCAR_MANAGEMENT_TOKEN`.

## Run

```bash
uvicorn main:app --reload --port 8000
```

The webhook endpoint is served at http://localhost:8000/webhooks/smartcar

## Test

```bash
pytest test_webhook.py -v
```

## Receive real webhooks locally

Smartcar sends a `VERIFY` challenge when you save the webhook and waits for the
answer, so the URL you register has to return the hashed challenge itself.

- **Hookdeck:** create a source with the **Smartcar** source type in Hookdeck
  Event Gateway and enter your Application Management Token as its webhook
  signing secret. That source answers `VERIFY` for you. Register its URL in the
  Smartcar Dashboard, then forward its events to this server:

  ```bash
  hookdeck listen 8000 <your-smartcar-source-name> --path /webhooks/smartcar
  ```

- **Direct tunnel:** expose port 8000 with a tunnel that passes your server's
  response back (Smartcar's docs use ngrok), and this handler answers `VERIFY`.

## How it works

- `POST /webhooks/smartcar` — receives Smartcar webhook events
  - every request, `VERIFY` included → checks the `SC-Signature` header (hex
    HMAC-SHA256 of the raw body, keyed with the AMT) and returns `401` if it fails
  - `VERIFY` → responds `200` with `{"challenge": <hex HMAC of data.challenge>}`
  - `VEHICLE_STATE` / `VEHICLE_ERROR` → processes the event and returns `200`
- `GET /health` — health check

Verification uses the official [`smartcar`](https://pypi.org/project/smartcar/)
Python SDK (`verify_payload`, `hash_challenge`), hashing the **raw request body**
string.
