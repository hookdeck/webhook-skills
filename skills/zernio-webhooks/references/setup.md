# Setting Up Zernio Webhooks

## Prerequisites

- A Zernio account and an API key of its owner or an admin, with access to all profiles
- A publicly reachable HTTPS endpoint (use the Hookdeck CLI for local development)

## Create a Webhook

Call `POST /v2/webhooks`. The `Idempotency-Key` header is required: a retry with the same key returns the first webhook instead of making a second one.

```bash
curl -X POST https://api.zernio.com/v2/webhooks \
  -H "Authorization: Bearer $ZERNIO_API_KEY" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Production",
    "url": "https://example.com/webhooks/zernio",
    "events": ["post.published", "post.failed", "message.received"]
  }'
```

The answer has the `id` of the webhook and its signing `secret` (`whsec_...`). Store the secret as `ZERNIO_WEBHOOK_SECRET` in your app. To read it again, call `GET /v2/webhooks/{webhookId}/credentials`.

You can send your own `secret` instead. If it is not `whsec_` + base64, Zernio signs with its text.

`message.*` and `comment.*` events need Inbox access on your Zernio plan. Subscribe each webhook only to the events it handles. A team can have up to 50. Optional scoping: `profileIds` or `accountIds` limit a webhook to specific profiles or accounts (useful for a staging endpoint).

See the [API reference](https://docs.zernio.com/v2/webhooks/create-webhook) for every field.

## Test Your Endpoint

```bash
curl -X POST https://api.zernio.com/v2/webhooks/$WEBHOOK_ID/tests \
  -H "Authorization: Bearer $ZERNIO_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{}'
```

This sends one `webhook.test` event, whatever the `events` list says, and never retries it. In the answer, `delivered` says if your endpoint accepted it. If it did not, `statusCode` and `errorMessage` say why.

To get a sample of a real event, marked `test: true`, name it: `{"event": "post.published"}`. Most `post.*` and all `message.*` events have one; the others send `webhook.test`.

Check past attempts with `GET /v2/webhooks/{webhookId}/deliveries` (the last 24 hours, unless you send `fromDate`). Add `?include=payload` to see the payload and the response of your endpoint.

## Local Development

```bash
npx hookdeck-cli listen 3000 zernio --path /webhooks/zernio
```

Use the Hookdeck connection URL as the `url` of the webhook in Zernio. Use port `8000` for the FastAPI example.

## v1 Webhooks

A webhook created in the Zernio dashboard or with `POST https://zernio.com/api/v1/webhooks/settings` sends v1 events. Zernio never makes a secret for it: choose a long random string (`openssl rand -hex 32`) and set it on the webhook. Without one, deliveries are **unsigned** and the examples answer `401`.

The v2 endpoints read, test, update and delete v1 webhooks too, but none can change the format.

## Move a v1 Webhook to v2

1. If the v1 webhook has no secret, set one with `PATCH /v2/webhooks/{webhookId}` and the body `{"secret": "..."}`. The examples refuse unsigned deliveries.
2. Read the v1 webhook with `GET /v2/webhooks/{webhookId}`, and its secret and custom headers with `GET /v2/webhooks/{webhookId}/credentials`.
3. Deploy a handler that accepts both formats, like the examples in this skill, with the secret of the v1 webhook as `ZERNIO_WEBHOOK_SECRET`.
4. Create a webhook with `POST /v2/webhooks` and the same `name`, `url`, `events`, `profileIds`, `accountIds`, `disabledResourceGroups`, `customHeaders` and `secret`. With the same secret, one environment variable verifies both.
5. Test it with `POST /v2/webhooks/{webhookId}/tests`.
6. Look at the deliveries of the v1 webhook and redeliver the failed ones you need. After you delete it, its pending retries stop.
7. Delete the v1 webhook with `DELETE /v2/webhooks/{webhookId}`.

Between steps 4 and 7 each event arrives twice, once per format. Its id is `3f0c1c2e-6c4a-4d3e-9b1f-2a7d8e9f0a1b` in v1 and `evt_3f0c1c2e6c4a4d3e9b1f2a7d8e9f0a1b` in v2. Remove `evt_` and the dashes before you deduplicate, as the examples do.

v2 shortens an event above 10,000 characters, much sooner than v1 (about 125 KB). If you read long text from events, fetch the resource when `dataTruncated` is `true`.

See [Zernio's migration guide](https://docs.zernio.com/resources/migrations/migrating-from-v1) for the rest of the API.

## Delivery and Disabling

- Return `2xx` within 5 seconds, then process in the background.
- Up to 7 attempts over about 51 hours. Timeouts, connection errors, `408`, `429` and `5xx` are retried; any other `4xx` is not.
- Failed events end up in a dead-letter queue. Send one again within 30 days with `POST /v2/webhooks/{webhookId}/deliveries/{deliveryId}/redeliveries` and an `Idempotency-Key` header.
- Zernio disables a webhook after 3 days with no successful delivery plus 20 consecutive terminal failures (or 3 days of continuous failing), and emails the owner. Turn it on again with `PATCH /v2/webhooks/{webhookId}` and `isActive: true`.
