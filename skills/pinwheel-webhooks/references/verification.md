# Pinwheel Signature Verification

## How Does Pinwheel Sign Webhooks?

| Header | Value |
|--------|-------|
| `x-pinwheel-signature` | `v2=` + hex-encoded HMAC-SHA256 (`v2=` then 64 hex characters) |
| `x-timestamp` | Unix timestamp in **seconds** |

```
message   = UTF-8("v2:" + x-timestamp + ":") ++ raw_request_body
signature = "v2=" + hex( HMAC-SHA256( key = API secret (UTF-8), msg = message ) )
```

- Note the trailing `:` after the timestamp, before the body.
- The body is the raw, un-parsed, un-decoded request bytes. Pinwheel signs raw bytes on purpose, so that framework and language differences don't matter.
- The key is your Pinwheel **API secret** as UTF-8 bytes. There is no separate webhook secret.
- `v2` is the only signature version documented.

## Implementation

Pinwheel ships no SDK verify function, so verify manually. Build the message as bytes: the literal separators, the `x-timestamp` header string exactly as received, then the body bytes untouched.

### Node.js

```javascript
const crypto = require('crypto');
const SIG_RE = /^v2=[0-9a-fA-F]{64}$/;

function verifyPinwheelSignature(rawBody, signature, timestamp, apiSecret) {
  if (!signature || !timestamp || !apiSecret || !SIG_RE.test(signature)) return false;
  const message = Buffer.concat([
    Buffer.from('v2:', 'utf8'), Buffer.from(timestamp, 'latin1'), Buffer.from(':', 'utf8'), rawBody,
  ]);
  const expected = crypto.createHmac('sha256', Buffer.from(apiSecret, 'utf8')).update(message).digest();
  const received = Buffer.from(signature.slice(3), 'hex');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
```

### Python

```python
import hashlib, hmac, re
SIG_RE = re.compile(r"v2=[0-9a-fA-F]{64}")

def verify_pinwheel_signature(raw_body, signature, timestamp, api_secret):
    if not signature or not timestamp or not api_secret or not SIG_RE.fullmatch(signature):
        return False
    message = b"".join([b"v2:", timestamp.encode("latin-1"), b":", raw_body])
    expected = hmac.new(api_secret.encode("utf-8"), message, hashlib.sha256).digest()
    return hmac.compare_digest(bytes.fromhex(signature[3:]), expected)
```

Checking the format first (`v2=` and exactly 64 hex characters) means the hex decode can't silently drop characters or produce a shorter buffer, and `timingSafeEqual` never throws on a length mismatch. Comparing decoded digests also makes hex case irrelevant.

## Optional Timestamp Tolerance

By default the examples **do not** reject old timestamps. Hookdeck retries and replays resend the original headers and timestamp, so a fixed window would reject legitimate deliveries.

To opt in, set `PINWHEEL_WEBHOOK_TOLERANCE_SECONDS` (unset or `0` = off). The check runs after the signature is verified: `x-timestamp` must be digits only, and `|now_seconds - x-timestamp| <= tolerance`, otherwise `401`. Pinwheel's own retries happen within 15 minutes, so a window shorter than that can also reject Pinwheel's redeliveries.

## Common Gotchas

- **Raw body.** Express: `express.raw({ type: '*/*' })`. Next.js: `Buffer.from(await request.arrayBuffer())`. FastAPI: `await request.body()`. Parse JSON only after verification. Don't `JSON.parse`/`JSON.stringify` or decode/re-encode the body first.
- **Missing trailing colon.** The prefix is `v2:{timestamp}:`, not `v2:{timestamp}`.
- **Prefix.** Strip `v2=` from the header before comparing digests (or compare against `"v2=" + hex`).
- **Wrong secret.** Use the API secret (`x-api-secret`) for the mode the webhook was registered in. A sandbox secret won't verify production events.
- **Header used as-is.** Don't trim, parse or re-format `x-timestamp` before building the message.
- **Seconds.** `x-timestamp` is in seconds, not milliseconds.
- **Responses.** Missing, empty or malformed signature or timestamp, or a mismatch: `401`. Pinwheel only retries `5xx` and network errors, so a `401` is not redelivered.

## Test Vectors

Pinwheel publishes a signature test suite (timestamp `860860860`, key `TEST_KEY`) on the [verification page](https://docs.pinwheelapi.com/public/docs/webhook-signature-verification), but the test body files are not publicly downloadable. The example tests build signatures with the documented algorithm instead, including bodies with reordered keys, no whitespace, emoji and non-text bytes.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong secret (sandbox vs production, or a revoked key) or the body was parsed before verifying |
| Fails for some payloads only | Body re-serialized, or decoded as text (emoji / non-Latin-1 characters) |
| Fails only behind a proxy | Proxy altered the body or dropped `x-timestamp` |
| Starts failing after key rotation | Handler still uses the old API secret |
| Tolerance rejects retries | Tolerance enabled; retries keep the original timestamp |

## IP Allow List (optional)

Pinwheel also sends webhooks from a fixed set of IPs (`3.227.93.147/32`, `18.214.233.159/32`, `35.168.171.219/32`, `54.235.190.63/32`). When the webhook goes through Hookdeck, your server sees Hookdeck's IPs instead, so rely on the signature.
