# How to Verify Polar Webhook Signatures

## How It Works

Polar implements the [Standard Webhooks](https://www.standardwebhooks.com/) specification. Every
request includes three headers:

| Header | Description |
|--------|-------------|
| `webhook-id` | Unique message ID for this delivery |
| `webhook-timestamp` | Unix timestamp (seconds) when the message was sent |
| `webhook-signature` | Space-separated list of versioned signatures, e.g. `v1,<base64>` |

The signature is computed as:

```
signedContent = `${webhook-id}.${webhook-timestamp}.${body}`
signature      = base64( HMAC_SHA256(key, signedContent) )
webhook-signature header = `v1,${signature}`
```

Where `body` is the **raw** request body (exact bytes received) and `key` is the HMAC key
derived from your secret (see the two signing eras below).

The `webhook-signature` header may contain multiple space-separated signatures (e.g. during
secret rotation). Verification passes if **any** one matches.

## Two signing eras

Polar secrets start with `whsec_`. The HMAC key depends on when the endpoint's secret was
generated, and the endpoint page in the dashboard shows which scheme applies:

- **On or after 8 September 2026, 00:00 UTC: Standard Webhooks.** The key is the part after
  `whsec_`, base64-decoded. Pass the secret to a Standard Webhooks library as-is.
- **Before that, or a secret you set yourself: Polar's original scheme.** The key is the UTF-8
  bytes of the whole `whsec_…` string. Base64-encode the secret before passing it to a Standard
  Webhooks library.

To move an older endpoint to Standard Webhooks, regenerate its secret (**Reset Secret**) and
update your handler. The old secret stops working immediately.

Practical consequences:

- **Using the SDK:** pass the secret as-is. Polar SDKs 1.0.0-alpha.19 and later try both keys.
  The 0.x Node SDK (`@polar-sh/sdk/webhooks`) only handles the original scheme, so upgrade it.
- **Verifying manually:** try both keys, as the example below does.

## Implementation

### SDK Verification (recommended)

**Node.js (`@polar-sh/sdk` 1.x):**

Import from the module matching your endpoint's API version (`2026-10` here).

```javascript
const { webhooks } = require('@polar-sh/sdk/2026-10');

try {
  const event = await webhooks.validateEvent(
    rawBody,                         // Buffer or string of the raw HTTP body
    req.headers,                     // the request headers object
    process.env.POLAR_WEBHOOK_SECRET // whsec_ secret, as-is
  );
  // event.type, event.data
} catch (err) {
  if (err instanceof webhooks.PolarWebhookVerificationError) {
    // invalid signature
  } else if (err instanceof webhooks.PolarWebhookUnknownTypeError) {
    // authentic, but an event type this SDK version doesn't model -> acknowledge with 2xx
  }
}
```

**Python (`polar-sdk` 1.x):**

Webhook models are versioned by Polar API version; import from the module matching your
endpoint's API version (`polar.v2026_10` here).

```python
from polar.v2026_10.webhooks import (
    validate_event,
    PolarWebhookError,
    PolarWebhookUnknownTypeError,
    PolarWebhookVerificationError,
)

try:
    event = validate_event(
        raw_body,                               # bytes of the raw HTTP body
        dict(request.headers),
        os.environ["POLAR_WEBHOOK_SECRET"],
    )
except PolarWebhookVerificationError:
    ...  # invalid signature
except PolarWebhookUnknownTypeError:
    ...  # authentic, but an event type this API version doesn't model -> acknowledge with 2xx
except PolarWebhookError:
    ...  # authentic, but the payload doesn't parse
```

`polar-sdk` 0.x used `from polar_sdk.webhooks import validate_event, WebhookVerificationError`;
1.0 renamed the package to `polar` and the exceptions to `PolarWebhook*Error`.

### Manual Verification (fallback)

Use when no SDK is available. Like the SDKs, it tries both of Polar's keys: the base64-decoded
part after `whsec_` (Standard Webhooks) and the UTF-8 bytes of the whole secret (original scheme).

```python
import hmac, hashlib, base64, time

def verify_polar_signature(body: bytes, headers, secret: str, tolerance: int = 300) -> bool:
    webhook_id = headers.get("webhook-id")
    webhook_timestamp = headers.get("webhook-timestamp")
    webhook_signature = headers.get("webhook-signature")
    if not (webhook_id and webhook_timestamp and webhook_signature):
        return False

    # Reject stale timestamps to prevent replay attacks
    if abs(int(time.time()) - int(webhook_timestamp)) > tolerance:
        return False

    signed_content = f"{webhook_id}.{webhook_timestamp}.".encode() + body

    keys = [secret.encode("utf-8")]  # Polar's original scheme
    if secret.startswith("whsec_"):
        try:
            keys.append(base64.b64decode(secret[len("whsec_"):], validate=True))  # Standard Webhooks
        except ValueError:
            pass
    expected = [
        base64.b64encode(hmac.new(key, signed_content, hashlib.sha256).digest()).decode()
        for key in keys
    ]

    # Header is a space-separated list of `v1,<sig>` entries
    for part in webhook_signature.split(" "):
        _, _, sig = part.partition(",")
        if any(hmac.compare_digest(sig, e) for e in expected):  # timing-safe
            return True
    return False
```

## Common Gotchas

- **Raw body required.** Verify against the exact bytes received. In Express use
  `express.raw({ type: 'application/json' })`; in Next.js use `await request.text()`; in FastAPI
  use `await request.body()`. Never `JSON.parse`/`json.loads` before verifying.
- **Use the right key for the secret's era** (or let the SDK try both). Standard Webhooks
  secrets (from 8 September 2026) go to a Standard Webhooks library as-is; older ones must be
  base64-encoded first.
- **Timestamp tolerance.** Standard Webhooks rejects messages outside a ~5-minute window to
  prevent replay. Ensure your server clock is accurate.
- **Header casing.** HTTP headers are case-insensitive; most frameworks lowercase them
  (`webhook-id`). Read them case-insensitively.
- **Only the Raw endpoint format** sends verifiable payloads — Discord/Slack formats do not.

## Debugging Verification Failures

| Symptom | Likely Cause |
|---------|--------------|
| Always fails, valid-looking payload | Body was parsed/re-serialized before verifying — use the raw body |
| Fails with SDK, passes manually (or vice-versa) | Double base64-encoding the secret — pass it as-is to the SDK |
| Fails only on a new endpoint | 0.x Node SDK or a manual verifier that only uses the original key — upgrade to SDK 1.x or try both keys |
| Fails after resetting the secret | The old secret stops working immediately — deploy the new one |
| Intermittent failures | Server clock drift beyond the timestamp tolerance |
| Missing headers | Endpoint format is Discord/Slack instead of Raw |
