# WebinarJam Webhooks - FastAPI Example

Minimal example of receiving WebinarJam / EverWebinar Custom Webhook deliveries and
authenticating them with the Bearer token or custom header you configured.

WebinarJam does not sign requests. The handler reads the header named in
`WEBINARJAM_WEBHOOK_HEADER` (default `Authorization`) and compares the **whole value**,
including any `Bearer ` prefix, with `WEBINARJAM_WEBHOOK_SECRET` in constant time. A static
credential authenticates the sender, not the body, and gives no replay protection: use HTTPS
and rotate it if it leaks.

With the Bearer token option, WebinarJam sends the token in the `Authorization` header but doesn't print the exact value, so log one request and store exactly what arrives. With Custom header, you choose both the name and the value.

## Prerequisites

- Python 3.9+
- A WebinarJam or EverWebinar account with the Custom Webhook integration
  (see [../../references/setup.md](../../references/setup.md))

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

3. Set `WEBINARJAM_WEBHOOK_SECRET` to the exact header value WebinarJam sends (for example
   `Bearer <token>`) and `WEBINARJAM_WEBHOOK_HEADER` to its name.

## Run

```bash
python main.py
```

Server runs on http://localhost:8000 and accepts webhooks at `POST /webhooks/webinarjam`.

## Test

```bash
pytest test_webhook.py -v
```

The tests send a placeholder body (WebinarJam publishes no example) with correct, wrong,
prefix-less and missing credentials. To try it by hand:

```bash
curl -X POST "http://localhost:8000/webhooks/webinarjam?trigger=registered" \
  -H "Content-Type: application/json" \
  -H "Authorization: $WEBINARJAM_WEBHOOK_SECRET" \
  -d '{"test":true}'
```

## Receive WebinarJam Webhooks Locally

```bash
npx hookdeck-cli listen 8000 webinarjam --path /webhooks/webinarjam
```

Use the printed URL as the base webhook URL on the Custom Webhook integration.

## How It Works

- `main.py`: `verify_webinarjam_request()`, the `require_webinarjam_auth` dependency and the `POST /webhooks/webinarjam` route

1. The `require_webinarjam_auth` dependency compares the configured header with `WEBINARJAM_WEBHOOK_SECRET` before the body is read. Missing or wrong returns `401`; an unset secret returns `500`.
2. The body is parsed as form fields or JSON, and kept as raw text if it's neither, because
WebinarJam documents neither the content type nor the field names.
3. WebinarJam documents no field naming the trigger, so the handler routes on a `trigger`
query parameter you put in each automation rule's URL, such as
`/webhooks/webinarjam?trigger=registered`. The values (`registered`, `attended-live`,
`attended-replay`, `purchased`, `missed`, `left-early`) are your own choice, not WebinarJam's.
4. It returns `200 {"received": true}`.
