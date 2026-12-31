# Setting Up Zumpo Webhooks

## Prerequisites

- A Zumpo account and an API key that can manage webhooks (see [Which API key can manage endpoints?](#which-api-key-can-manage-endpoints))
- A public HTTPS URL for your receiver. For local work, use the Hookdeck CLI below

## Create an Endpoint and Get the Signing Secret

Create the endpoint in the Zumpo panel or with the API:

```bash
curl -X POST https://api.zumpo.io/v1/webhooks \
  -H "Authorization: Bearer $ZUMPO_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://example.com/webhooks/zumpo",
    "events": ["post.published", "post.failed", "comment.received", "account.disconnected"]
  }'
```

The API key goes in a `Bearer` header (see the [API reference](https://docs.zumpo.io/api-reference)). Endpoints created with `POST /v1/webhooks` always use the native `zumpo` payload format (`x-zumpo-signature`, `{id, type, createdAt, data}`).

**The response contains the signing secret once.** Store it immediately as `ZUMPO_WEBHOOK_SECRET`. Afterwards Zumpo shows only a prefix, and `GET /v1/webhooks/{id}` does not return it. Keep the full value, including the `whsec_` prefix.

If you lose it, a team owner or admin signed in to the panel can read it again with `GET /v1/webhooks/{webhookId}/credentials`, which avoids a delete-and-recreate rotation. API keys and other members get `signingSecret: null`.

As soon as the endpoint exists, Zumpo sends a signed `webhook.test` verification request. Your receiver only needs to verify it and return `2xx`; there is nothing to echo back.

## Choosing Events

The valid names are the keys of the `webhooks` section of [openapi.json](https://docs.zumpo.io/openapi.json) (154 at the time of writing). The guide page deliberately does not list them. If you send an invalid name, the `400` names the offending value, says why, and returns the full valid set in `details.supportedEvents`. The three reasons:

| Reason | Meaning |
|--------|---------|
| `unknown_event` | No such event name |
| `system_reserved` | A real name, reserved for internal use |
| `not_emitted_yet` | A real name that nothing produces today. Refused rather than accepted silently |

`webhook.test` is never subscribable; it is always delivered as the verification probe.

## Changing an Endpoint Means Rotating Its Secret

`/v1/webhooks/{id}` supports only `GET` and `DELETE`. To change the URL or event list on this surface you **delete and recreate**, and the new endpoint gets a **new secret**. Plan for it:

1. Create the new endpoint and capture its secret.
2. Deploy the receiver with **both** secrets (see secret rotation in [verification.md](verification.md)). The Go and Rust SDKs accept several secrets (`ConstructWebhookEventAny`, `construct_webhook_event_with_secrets`). With the TS or Python SDK, try each candidate.
3. Delete the old endpoint. Once its retries drain, remove the old secret.

A recreate re-validates the event list from scratch, so a name that has since become reserved or stopped being emitted is rejected. Keep your intended event list in your own config; it is the only editable copy.

`PUT /v1/webhooks/settings` (the Zernio-compatible surface) **can** edit an endpoint in place, including one created with `POST /v1/webhooks`: `url`, `secret`, `events`, `isActive`, `payloadFormat`, `customHeaders`, `profileIds`, `accountIds`. Changing the URL, secret, custom headers or format re-sends the verification request.

## Which API Key Can Manage Endpoints?

The `/v1/webhooks` surface checks whether the key's profile list covers **every** profile in the team. A profile-scoped key that doesn't gets `403 scope_not_allowed`, even for endpoints it created. Adding a new profile to the team locks a scoped key out on its next call. Unrestricted keys and panel sessions are unaffected, so use an unrestricted key for automation that manages endpoints.

A key with `disabledResourceGroups` cannot subscribe to (or redeliver) an event in a disabled group: `403 insufficient_permissions` with `required_group`.

## Filtering by Profile or Account

`POST` and `PUT /v1/webhooks/settings` accept `profileIds` and `accountIds` allowlists. Prefer profiles, because an account id changes when the account is reconnected. Test deliveries ignore the filters.

## Local Development

```bash
npx hookdeck-cli listen 3000 zumpo --path /webhooks/zumpo
```

Use the printed Hookdeck URL as the endpoint `url`. No account is needed for the CLI.

## Testing

- **`POST /v1/webhooks/test` with `{"event": "post.published"}`** delivers a sample of that event with `test: true`, placeholder ids, and "the same headers and signature as a real delivery", so it exercises verification end to end. Without `event`, it sends `webhook.test`.
- **Delivery log:** `GET /v1/webhooks/logs` (filterable by `event`). Each row has the event name, the exact `requestPayload`, and `test: true` for test deliveries.
- **Redeliver:** `POST /v1/webhooks/logs/redeliver` with `{"webhookId", "eventId"}` returns `202` (queued, not delivered). The body is identical apart from a new signature timestamp, and the event id is unchanged, so your dedupe catches it. `422 webhook_event_not_replayable` means no delivery of that event to that endpoint was logged in the last 30 days.
- **Signature debugger:** [zumpo.io/tools/webhook-signature-debugger](https://zumpo.io/tools/webhook-signature-debugger)
- **Reference receivers:** [Zumpo/webhook-samples](https://github.com/Zumpo/webhook-samples)

## Re-enabling a Disabled Endpoint

After three days of continuous failures Zumpo sets `isActive: false` and records `autoDisabledAt`, and emails team owners. Fix the receiver, then:

```bash
curl -X PUT https://api.zumpo.io/v1/webhooks/settings \
  -H "Authorization: Bearer $ZUMPO_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"webhookId": "<id>", "isActive": true}'
```

Events produced while the endpoint was disabled are not queued for it. Redeliver the ones you need with `POST /v1/webhooks/logs/redeliver`.
