# Port (port.io) Webhooks - FastAPI Example

Minimal example of receiving Port self-service action and automation webhooks with `x-port-signature` verification.

## Prerequisites

- Python 3.9+
- A Port organization, and its client secret from the Credentials modal in the Port app

## Setup

1. Create a virtual environment and install dependencies:
   ```bash
   python3 -m venv venv && source venv/bin/activate
   pip install -r requirements.txt
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Add your Port organization's client secret to `.env` as `PORT_IO_WEBHOOK_SECRET`. Port signs webhook action and automation requests with it; there is no separate webhook secret.

## Run

```bash
uvicorn main:app --port 8000
```

Server runs on http://localhost:8000 and receives `POST /webhooks/port-io`.

## Test

```bash
pytest test_webhook.py
```

The tests generate real signatures (`v1,` + `base64(HMAC-SHA256(client_secret, timestamp + "." + rawBody))`) and cover a self-service action run body plus `ENTITY_CREATED`, `ENTITY_UPDATED`, `ENTITY_DELETED`, `RUN_CREATED` and `RUN_UPDATED` automation bodies.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 8000 port-io --path /webhooks/port-io
```

In Port, set the action's or automation's backend to **Webhook** (Invocation type: Trigger Webhook URL), paste the printed Hookdeck URL as the endpoint URL, and keep the method as `POST`.

## Notes

- The handler reads the exact bytes with `await request.body()`, verifies, then parses JSON.
- Port's request body is whatever the backend's payload mapping produces. The handler expects the mappings in the skill's `references/setup.md`: the default action body (inputs spread at the root plus `port_context.runId`), and for automations `"event": "{{ .event }}"`.
- Old timestamps are accepted by default. Set `PORT_IO_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (`x-port-timestamp` is Unix seconds).
