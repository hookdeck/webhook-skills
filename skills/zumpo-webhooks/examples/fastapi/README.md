# Zumpo Webhooks - FastAPI Example

Minimal example of receiving Zumpo webhooks (the native `zumpo` payload format) with signature verification in FastAPI. Verification is a FastAPI dependency built on `construct_webhook_event` from the official [`zumpo`](https://pypi.org/project/zumpo/) Python SDK, which checks `x-zumpo-signature` (lowercase hex HMAC-SHA256 of `{x-zumpo-timestamp}.{raw body}`), enforces a five-minute window in both directions, and only then parses the JSON.

## Prerequisites

- Python 3.9+
- A Zumpo endpoint created with `POST /v1/webhooks` (or in the panel) and the `whsec_...` signing secret from the create response. The API returns it only once; afterwards a team owner or admin signed in to the panel can re-read it with `GET /v1/webhooks/{webhookId}/credentials`.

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

3. Set `ZUMPO_WEBHOOK_SECRET` in `.env` to the full secret, **including** the `whsec_` prefix

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000

## Test

Run the automated tests (they sign requests with the native algorithm independently of the SDK):

```bash
pytest test_webhook.py -v
```

### Using Hookdeck CLI

```bash
# Forward webhooks to localhost
npx hookdeck-cli listen 8000 zumpo --path /webhooks/zumpo
```

Register the Hookdeck URL as the endpoint `url`. Zumpo immediately sends a signed `webhook.test` verification request. To see a specific event, call `POST /v1/webhooks/test` with `{"event": "post.published"}`: you get a sample with `test: true` and a real signature.

## Endpoint

- `POST /webhooks/zumpo` - Receives and verifies Zumpo webhook events (400 on any verification failure)
- `GET /health` - Health check

## Without the SDK

The check is short enough to write by hand. Key the HMAC with the secret string as issued (keep `whsec_`), and compare in constant time:

```python
import hashlib, hmac, re, time

def verify(raw_body: bytes, signature: str, timestamp: str, secret: str) -> bool:
    # [0-9], not \d: \d also matches non-ASCII digits
    if not re.fullmatch(r"[0-9a-f]{64}", signature or "") or not re.fullmatch(r"-?[0-9]+", timestamp or ""):
        return False
    ts = int(timestamp)
    if abs(int(time.time()) - ts) > 300:  # both directions
        return False
    expected = hmac.new(secret.encode("utf-8"), str(ts).encode("ascii") + b"." + raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)
```
