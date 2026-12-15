# Frame.io Signature Verification

## How Does Frame.io Sign Webhooks?

Every webhook has a signing secret that you can't configure, returned once when the webhook is created. Each delivery carries two headers:

| Header | Value |
|--------|-------|
| `X-Frameio-Request-Timestamp` | Unix timestamp in **seconds**, e.g. `1604004499` |
| `X-Frameio-Signature` | `v0=` followed by the lowercase hex HMAC-SHA256, e.g. `v0=a77ce685...ffca883` |

```
signature = "v0=" + hex( HMAC-SHA256( key = signing secret,
                                      msg = "v0:" + X-Frameio-Request-Timestamp + ":" + raw body ) )
```

- The version (`v0`), timestamp and raw body are joined with **colons**.
- The key is the webhook's signing secret as UTF-8 bytes, used as-is (no prefix to strip, not base64-decoded).
- `v0` is the only signing version today. Strip `v0=` from the header (or prepend it to your digest) before comparing.

Legacy (V2) webhooks use the same headers and scheme, so one verifier handles both.

## Implementation

Frame.io has no SDK verification helper, so verify manually. Build the message as **bytes**: the literal `v0:` and `:` separators, the timestamp header exactly as received, then the raw body bytes untouched.

### Node.js

```javascript
const crypto = require('crypto');
const SIG_RE = /^v0=[0-9a-fA-F]{64}$/;

function verifyFrameioSignature(rawBody, signature, timestamp, secret) { // rawBody: Buffer
  if (!signature || !timestamp || !secret || !SIG_RE.test(signature)) return false;
  const message = Buffer.concat([
    Buffer.from('v0:'), Buffer.from(timestamp, 'latin1'), Buffer.from(':'), rawBody,
  ]);
  const expected = crypto.createHmac('sha256', secret).update(message).digest();
  const received = Buffer.from(signature.slice(3), 'hex');
  try {
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  } catch {
    return false;
  }
}
```

### Python

```python
import hashlib, hmac, re
SIG_RE = re.compile(r"v0=[0-9a-fA-F]{64}")

def verify_frameio_signature(raw_body: bytes, signature, timestamp, secret) -> bool:
    if not signature or not timestamp or not secret or not SIG_RE.fullmatch(signature):
        return False
    message = b"".join([b"v0:", timestamp.encode("latin-1"), b":", raw_body])
    expected = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).digest()
    return hmac.compare_digest(bytes.fromhex(signature[3:]), expected)
```

Respond `401` when the signature or timestamp header is missing, empty or malformed, or when the signature doesn't match. Frame.io does not retry `4xx` responses.

## Test Vector

Frame.io's legacy webhook docs publish a sample that verifies with this code (the examples test it in every framework):

| Input | Value |
|-------|-------|
| Secret | `yxSE59T0gtZOFZxw6UhLwTkhd2m8ntNSdSWnApQ0xOnMEzSoXbD8sGFP4bzb7MbS` |
| Timestamp | `1604004499` |
| Body | `{"project":{"id":"f348e9f4-f142-42f9-b3bf-478d93f0feb4"},"resource":{"id":"6aad9151-c216-4d6f-b5e9-530df551a426","type":"asset"},"team":{"id":"aa891687-4b1e-4150-9b6d-9e4911c5b436"},"type":"asset.label.updated","user":{"id":"59c9ade1-311b-4c3b-8231-b9d88e9a1a85"}}` |
| Signature | `v0=a77ce6856e609c884575c2fd211d07a9ad1c3f72e19c06ff710e8f086ffca883` |

## Optional Timestamp Tolerance

Frame.io recommends checking that the timestamp is within 5 minutes of local time. The examples **do not** do this by default: Hookdeck retries and replays resend the original headers and timestamp, so a fixed window would reject legitimate deliveries.

To opt in, set `FRAME_IO_WEBHOOK_TOLERANCE_SECONDS` (unset or `0` = off; `300` matches Frame.io's recommendation). The check runs after the signature is verified: the timestamp must be digits only and `|now - timestamp| <= tolerance` (both in seconds), otherwise `401`. Make handlers idempotent either way.

## Common Gotchas

- **Raw body.** Express: `express.raw({ type: '*/*' })`. Next.js: `Buffer.from(await request.arrayBuffer())`. FastAPI: `await request.body()`. Parse JSON only after verification.
- **Never `JSON.parse` / `JSON.stringify` before verifying.** Frame.io's own JS sample signs `JSON.stringify(payload)`, which only works because that sample payload is compact. Real deliveries must be verified on the bytes received.
- **Colons, not dots.** The message is `v0:timestamp:body`, not `timestamp.body`.
- **Prefix.** The header carries `v0=`. Comparing the bare hex digest against the full header always fails.
- **Seconds.** The timestamp is in seconds, not milliseconds.
- **Use the header string exactly.** Don't trim, parse to a number and reformat, or otherwise rebuild the timestamp before signing.
- **Validate before decoding.** Node's `Buffer.from(sig, 'hex')` silently stops at the first non-hex character, so check the format (`v0=` + 64 hex characters) first, then compare in constant time.
- **Secret is shown once.** If you didn't store it at creation, delete and recreate the webhook.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong secret (each webhook has its own), body parsed before verifying, or `v0=` not handled |
| Fails for some payloads only | Body re-serialized or decoded as text before verifying |
| Fails only behind a proxy | Proxy altered the body or dropped `X-Frameio-Request-Timestamp` |
| Tolerance rejects retries | Tolerance enabled; retries keep the original timestamp |
