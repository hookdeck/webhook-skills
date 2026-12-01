# Vapi Webhook Verification

## Authentication Is Opt-In

A Vapi server URL has **no authentication** until you attach a credential. You
create credentials in the Dashboard under **Integrations** > **Server
Configuration** (**Add Custom Credential**) and reference one with
`server.credentialId` on the assistant, phone number, tool or org whose server URL
receives the messages. Three types exist:

1. **HMAC**: Vapi signs each request with the credential's secret.
2. **Bearer Token**: a literal token in `Authorization: Bearer <token>`, or in
   `X-Vapi-Secret` with the prefix off (the legacy inline `server.secret`).
3. **OAuth 2.0** (client credentials): Vapi presents a token it fetched from your
   token endpoint.

Vapi's end-of-call report docs describe HMAC as the way to verify requests, with
Bearer Token or OAuth as the fallback "if you can't verify signatures". There's
no official SDK helper for any of them.

> Vapi attaches your org's credential only to server URLs from your org
> configuration (a saved assistant, phone number, tool or the org's Server
> Configuration). A server URL supplied in the API request itself (a transient
> `assistant` on `POST /call`, `/chat` or `/session`, or `assistantOverrides`)
> gets no credential and arrives unsigned. This applies to organizations created on
> or after 2026-09-23; older ones are being moved over in phases.

## HMAC Credentials

### Settings and defaults

| Setting (`HMACAuthenticationPlan` field) | Options | Default |
|------------------------------------------|---------|---------|
| Algorithm (`algorithm`) | `sha256`, `sha512`, `sha1` | none, required |
| Signature encoding (`signatureEncoding`) | `hex`, `base64` | `hex` |
| Signature header (`signatureHeader`) | any header name | `x-signature` |
| Timestamp header (`timestampHeader`) | any header name | `x-timestamp` |
| Signature prefix (`signaturePrefix`) | text before the signature, such as `sha256=` | none |
| Payload format (`payloadFormat`) | a template using `{timestamp}`, `{body}`, `{method}`, `{url}` | `{timestamp}.{body}` |
| Base64 secret (`secretIsBase64`) | decode the secret from base64 before signing | off |

With the defaults, each request carries:

- **`x-timestamp`**: Unix time in milliseconds when the request was signed.
- **`x-signature`**: a hex-encoded HMAC of `{x-timestamp}.{raw request body}`.

### What your endpoint should check

1. Compute the signature from the **raw** request body before you parse it.
2. Compare it to the signature header with a constant-time comparison.
3. Reject timestamps outside a short window to stop replays. Vapi gives no number,
   and retries reuse the original timestamp, so make the window longer than your
   total retry delay.

### Node.js

```javascript
const crypto = require('crypto');

// Defaults match a Vapi HMAC credential with only the algorithm chosen.
function verifyVapiSignature(rawBody, headers, secret, options = {}) {
  const algorithm = options.algorithm || 'sha256';
  const payloadFormat = options.payloadFormat || '{timestamp}.{body}';
  const encoding = options.encoding || 'hex';
  const signature = headers['x-signature'];
  const timestamp = headers['x-timestamp'];
  if (!secret || !signature) return false;
  if (payloadFormat.includes('{timestamp}') && !timestamp) return false;

  // Function replacers, so `$` sequences in the body aren't treated as patterns.
  const signed = payloadFormat
    .replace('{timestamp}', () => timestamp)
    .replace('{body}', () => rawBody);
  const expected = crypto.createHmac(algorithm, secret).update(signed).digest(encoding);

  const a = Buffer.from(signature), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b); // guard: throws on length mismatch
}

// Express: read the body raw for this route.
app.post('/webhooks/vapi', express.raw({ type: 'application/json', limit: '5mb' }), (req, res) => {
  const rawBody = req.body.toString('utf8');
  if (!verifyVapiSignature(rawBody, req.headers, process.env.VAPI_WEBHOOK_SECRET)) {
    return res.sendStatus(401);
  }
  const { message } = JSON.parse(rawBody);
  // ...
});
```

### Python

```python
import hashlib
import hmac

def verify_vapi_signature(raw_body: bytes, headers, secret: str) -> bool:
    """Vapi's defaults with the sha256 algorithm: hex HMAC of {x-timestamp}.{raw body}."""
    signature = headers.get("x-signature")
    timestamp = headers.get("x-timestamp")
    if not secret or not signature or not timestamp:
        return False
    expected = hmac.new(
        secret.encode(), timestamp.encode() + b"." + raw_body, hashlib.sha256
    ).hexdigest()
    return hmac.compare_digest(signature, expected)
```

The FastAPI example's `verify_vapi_signature` also takes the algorithm, payload
format and encoding.

### Gotchas

- **Sign with the `x-timestamp` header, not `message.timestamp`.** The header is
  stamped when the request is signed; the body field is when Vapi created the
  message.
- **Keep the timestamp in the payload format only if the header is sent.** With
  `{timestamp}.{body}`, the timestamp header must be on, or you can't rebuild the
  signed string.
- **Always set `server.credentialId`** on the server URL that receives the
  messages. Without it, Vapi may sign with a different credential from your
  organization, and your check fails.
- **A signature prefix** (such as `sha256=`) is part of the header value: strip it
  before comparing, or prepend it to your expected value.
- **Keep the secret.** Vapi encrypts it and the dashboard won't show it again.
  Rotate by updating the credential; configurations referencing its ID pick up the
  change.

## Bearer Token Credentials

Vapi sends the token unchanged: `Authorization: Bearer <token>` by default, or the
header you set, with or without the `Bearer` prefix. Compare it with a timing-safe
comparison:

```javascript
function verifyVapiBearer(headers, expected) {
  const auth = headers['authorization'];
  const token = auth ? auth.replace(/^Bearer /, '') : headers['x-vapi-secret'];
  if (!token || !expected) return false;
  const a = Buffer.from(token), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

A Bearer token doesn't sign the body, so it proves the sender knows the token but
not that the body is unchanged.

## OAuth 2.0 Credentials

Vapi calls **your** token URL (HTTPS, a public address, no redirects) with the
client ID and secret, expects back:

```json
{ "access_token": "…", "token_type": "Bearer", "expires_in": 3600 }
```

and sends that `access_token` as `Authorization: Bearer <token>` on deliveries,
fetching a new one when it expires. Validate it the way you validate any access
token you issue.

## Source IPs

With `staticIpAddressesEnabled: true` on the server, Vapi's requests come from
`167.150.224.0/23`. Each request is then capped at 10 seconds, even if
`timeoutSeconds` is higher.

## Debugging Verification Failures

- **`401` on every request:** check `VAPI_WEBHOOK_SECRET` (watch whitespace),
  that the server URL's `credentialId` is the credential you expect, and that your
  algorithm, payload format and encoding match it.
- **Body parsed before verifying:** frameworks that parse JSON change the bytes.
  Verify the raw body.
- **No signature at all:** the server URL has no credential, or it was supplied in
  the API request (see above).
- **Nothing arrives:** a higher-priority server URL (function tool > assistant >
  phone number > org) is receiving the message instead. Webhook logs in the
  Dashboard (**Logs** > **Webhooks**) show each logged delivery and its response.

## Full Documentation

- [End-of-call report: Verify requests](https://docs.vapi.ai/server-url/end-of-call-report#verify-requests)
- [Server authentication](https://docs.vapi.ai/server-url/server-authentication)
- [Server events](https://docs.vapi.ai/server-url/events)
- [Static IP addresses](https://docs.vapi.ai/security-and-privacy/static-ip-addresses)
