# Setting Up Powens Webhooks

## Prerequisites

- A Powens domain and access to its administration console
- Your **configuration token** (from the console) to register auth providers through the API
- A publicly reachable endpoint (for local development: `npx hookdeck-cli listen 3000 powens --path /webhooks/powens`)

## Register Webhooks

In the administration console of your domain, register a webhook for each event you need (for example `CONNECTION_SYNCED` and `ACCOUNTS_FETCHED`) with the URL that should receive it. The console can also trigger test webhooks.

Because the body doesn't name the event, use a distinct URL (and route) per event when you need to tell same-shaped events apart. Don't add a query string to the URL: Powens signs the URL's path, and its docs don't say whether a query string is included.

## Create an HMAC Auth Provider

By default Powens authenticates webhooks with the user's token in the `Authorization` header. For a signature, create an auth provider of type `hmac_signature` with your configuration token:

```
POST /webhooks/auth          (on your domain's API base URL)
Authorization: Bearer <yourConfigurationToken>

{ "type": "hmac_signature", "name": "My HMAC provider" }
```

Response:

```json
{
  "id": 2356,
  "type": "hmac_signature",
  "name": "My HMAC provider",
  "config": { "secret_key": "<secret_key>" }
}
```

Store `config.secret_key` as `POWENS_WEBHOOK_SECRET` right away: **you can't retrieve it again**. It's used as-is (UTF-8 text).

## Associate the Provider With Your Webhooks

In the administration console, associate the auth provider with each webhook that should be signed. From then on, Powens adds `BI-Signature` and `BI-Signature-Date` to every delivery of those webhooks.

## Configure Your Endpoint

- `POWENS_WEBHOOK_SECRET`: the auth provider's `secret_key`
- `POWENS_WEBHOOK_URL`: the webhook URL exactly as registered. Only its **path** is signed, but read it from configuration rather than the incoming request: behind a reverse proxy, tunnel or Hookdeck, the path your server sees differs from the one Powens called. Behind Hookdeck, set it to the Hookdeck source URL, since that is the URL Powens signed

## Compression

`webhooks.compression.enabled` gzips the body and sets `Content-Encoding: gzip`. Powens' docs don't say whether the signature covers the compressed or the decompressed bytes. The examples verify the bytes exactly as received: Express uses `express.raw({ type: '*/*', inflate: false })`, so it refuses a gzipped request with 415 rather than inflating it (by default `express.raw()` would inflate it); Next.js (`request.arrayBuffer()`) and FastAPI (`request.body()`) hand you the compressed bytes, so verification or JSON parsing fails. Leave compression off with HMAC signatures, or test against a real delivery before relying on it.

Behind Hookdeck, keep compression off until you have tested it: which bytes Powens signs for a gzipped body isn't documented, so neither Hookdeck's source verification nor your endpoint's can be assumed to match.

## Other Auth Mechanisms

- **User-scoped token** (default): the user's token in `Authorization: Bearer ...`; compare it with your record for the user. Not available for webhooks that aren't tied to a user (e.g. payment events)
- **OAuth 2.0**: Powens gets an access token from your authorization server (`client_credentials` grant) and sends it in `Authorization`

This skill covers `hmac_signature`.
