# Setting Up camelAI Webhooks

This describes camelRun **v2**, the current scheme. For migrating an existing v1 handler, see [verification.md](verification.md#camelrun-v1-legacy).

## Prerequisites

- A camelAI account with access to camelRun
- A tenant API key (`cr_live_...`) — every `/v2/webhooks` management call needs one
- A public HTTPS URL for your endpoint (use the Hookdeck CLI for local development)

## How Do I Register an Endpoint?

Endpoint management lives at `https://run.camelai.com/v2/webhooks`, authenticated with `Authorization: Bearer <tenant API key>`.

```bash
curl -s -X POST "https://run.camelai.com/v2/webhooks" \
  -H "Authorization: Bearer $CAMELRUN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://app.example.com/webhooks/camelrun",
    "events": ["run.completed", "run.failed", "run.input_required"]
  }'
```

Omit `events`, or pass `["*"]`, to subscribe to every event type. Useful starting points are `run.completed`, `run.failed` and `run.input_required`.

With the TypeScript SDK:

```ts
const hook = await client.webhooks.create({
  url: "https://app.example.com/webhooks/camelrun",
  events: ["run.completed", "run.failed", "run.input_required", "usage.recorded"],
  secret: process.env.CAMELRUN_WEBHOOK_SECRET, // optional: generated if omitted
});

const allHooks = await client.webhooks.list();
await client.webhooks.delete(hook.id);
```

Over REST, `GET /v2/webhooks` lists endpoints and `DELETE /v2/webhooks/{webhookId}` removes one.

## How Do I Get the Signing Secret?

You choose it. Pass `secret` when creating the endpoint and that value becomes the signing key; omit it and camelRun generates one for you.

Store it in `CAMEL_AI_WEBHOOK_SECRET`. It is used **verbatim** as the HMAC key — unlike camelRun v1 there is no `whsec_` prefix to strip and nothing to base64-decode. camelAI's own docs name the variable `CAMELRUN_WEBHOOK_SECRET`.

Supplying your own secret is worth doing: it means you can provision the endpoint and your handler's configuration from the same source, and you are never holding a value you have to read back out of an API response.

> camelAI's current docs don't describe a secret-rotation endpoint, an endpoint limit, or an update (`PATCH`) operation. If you need to change a secret, the documented path is to delete the endpoint and create a replacement.

## Is There a Validation Handshake?

No challenge or validation request is documented, so the endpoint doesn't need a handshake. It only has to verify the `X-CamelRun-Signature` header and return a `2xx`.

## Local Development

```bash
npx hookdeck-cli listen 3000 camel-ai --path /webhooks/camel-ai
```

Use `8000` for FastAPI. Register the printed URL as the endpoint `url`.

## Testing

Start a new agent run once the endpoint exists and watch for `run.completed`. Check the delivery in Hookdeck's request view, and compare the headers and body against [verification.md](verification.md) if a signature fails.

Because `t` is part of the signed string, a Hookdeck **replay** resends the original timestamp — so a replay used as a test will fail a strict 5-minute freshness window even though its signature is valid. Widen or drop the window while testing through Hookdeck.
