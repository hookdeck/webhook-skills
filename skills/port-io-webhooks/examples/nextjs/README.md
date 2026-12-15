# Port (port.io) Webhooks - Next.js Example

Minimal example of receiving Port self-service action and automation webhooks with `x-port-signature` verification, using the App Router.

## Prerequisites

- Node.js 18+
- A Port organization, and its client secret from the Credentials modal in the Port app

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Add your Port organization's client secret to `.env.local` as `PORT_IO_WEBHOOK_SECRET`. Port signs webhook action and automation requests with it; there is no separate webhook secret.

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000 and receives `POST /webhooks/port-io`.

## Test

```bash
npm test
```

The tests generate real signatures (`v1,` + `base64(HMAC-SHA256(client_secret, timestamp + "." + rawBody))`) and cover a self-service action run body plus `ENTITY_CREATED`, `ENTITY_UPDATED`, `ENTITY_DELETED`, `RUN_CREATED` and `RUN_UPDATED` automation bodies.

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 port-io --path /webhooks/port-io
```

In Port, set the action's or automation's backend to **Webhook** (Invocation type: Trigger Webhook URL), paste the printed Hookdeck URL as the endpoint URL, and keep the method as `POST`.

## Notes

- The route reads the exact bytes with `await request.arrayBuffer()`, verifies with the helpers in `lib/port-io.ts`, then parses JSON.
- Port's request body is whatever the backend's payload mapping produces. The handler expects the mappings in the skill's `references/setup.md`: the default action body (inputs spread at the root plus `port_context.runId`), and for automations `"event": "{{ .event }}"`.
- Old timestamps are accepted by default. Set `PORT_IO_WEBHOOK_TOLERANCE_SECONDS` to opt in to a window (`x-port-timestamp` is Unix seconds).
