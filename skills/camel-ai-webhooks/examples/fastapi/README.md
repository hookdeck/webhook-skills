# camelAI Webhooks - FastAPI Example

Minimal example of receiving [camelAI](https://camelai.com) (camelRun v2) webhooks with signature verification in FastAPI. camelRun v2 signs deliveries with an `X-CamelRun-Signature` header in the form `t=<unixSeconds>,v1=<hmacSha256Hex>`, verified here with Python's standard-library `hmac` and `hashlib` — no dependency needed.

## Prerequisites

- Python 3.9+
- A camelAI account with a webhook endpoint (`POST https://run.camelai.com/v2/webhooks`)
- The endpoint's signing secret (used verbatim — no `whsec_` prefix, no base64)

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

3. Put the endpoint's signing secret in `CAMEL_AI_WEBHOOK_SECRET`.

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000. Webhook endpoint: `POST /webhooks/camel-ai`.

## Test

```bash
pytest test_webhook.py
```

The tests sign payloads the v2 way: `hex(HMAC-SHA256(secret, "{t}.{raw body}"))`. Alongside the status-code cases, a **known-answer test** pins that construction against a fixed vector (shared with the Express and Next.js examples, which is what confirms both languages build the same signed string), and three regression tests assert that the v1 constructions are *rejected* — a base64 digest, a base64-decoded key, and the three-part `{id}.{timestamp}.{body}` string. They also cover every documented event type, uppercase hex, tampered bodies, another endpoint's secret, a moved timestamp, stale timestamps, malformed headers, non-JSON bodies, retries and the fail-closed path.

## Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 camel-ai --path /webhooks/camel-ai
```

Register the printed URL with `POST /v2/webhooks`, listing the event types you want such as `run.completed` and `run.failed`.

## Notes

- Verification runs in a FastAPI dependency that reads `await request.body()`, the exact bytes camelRun sent whatever the `Content-Type`. The body is parsed only after the check.
- If `CAMEL_AI_WEBHOOK_SECRET` is unset the handler returns `500`. It never accepts unverified requests.
- `t` is part of the signed string, so it can't be refreshed: Hookdeck retries and replays resend the original timestamp, and the default 5-minute window rejects late ones. Pass `max_age_seconds=None` to drop the window and rely on event-id dedupe. See [verification.md](../../references/verification.md).
- Delivery is at least once and can reorder. Dedupe on the event `id` and order by `createdAt` — Unix **milliseconds** in v2.
- Return a `2xx` quickly and process heavy work asynchronously. A `5xx` or network failure is retried up to 3 times by default.
