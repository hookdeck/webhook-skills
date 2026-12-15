# How to Verify Synthesia Webhook Signatures

## How Does Synthesia Sign Webhooks?

Every webhook carries two headers:

| Header | Value |
|--------|-------|
| `Synthesia-Timestamp` | The request timestamp. Synthesia doesn't name the unit; its other timestamps are Unix seconds |
| `Synthesia-Signature` | Lowercase hex HMAC-SHA256 (64 characters, no prefix) |

```
signature = hex( HMAC-SHA256( key = webhook secret (UTF-8),
                              msg = Synthesia-Timestamp + "." + raw body ) )
```

- The signed message is the `Synthesia-Timestamp` header value, a literal `.`, then the **raw request body** (Synthesia: "concatenate the timestamp and the request body (the actual JSON payload) using the character `.`").
- The key is the `secret` returned when the webhook was created, used as-is as UTF-8 bytes. No prefix, no base64 decoding.
- The header holds one digest. There is no `sha256=` prefix, no version tag and no list of signatures.
- Each webhook subscription has its own secret.

Source: [Verifying Synthesia Signatures](https://developers.synthesia.io/docs/verifying-synthesia-signatures).

## Is There an SDK?

Synthesia does not document an SDK helper for webhook verification, so verify manually in every framework. Build the message as **bytes**: the timestamp header string exactly as received, the `.` separator, then the body bytes untouched.

### Node.js

```javascript
const crypto = require('crypto');
const SIG_RE = /^[0-9a-f]{64}$/;

function verifySynthesiaSignature(rawBody, signature, timestamp, secret) {
  if (!signature || !timestamp || !secret || !SIG_RE.test(signature)) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), rawBody]))
    .digest('hex');
  // Both strings are 64 ASCII characters here, so the lengths always match
  return crypto.timingSafeEqual(Buffer.from(signature, 'latin1'), Buffer.from(expected, 'latin1'));
}
```

### Python

```python
import hashlib, hmac, re
SIG_RE = re.compile(r"[0-9a-f]{64}")

def verify_synthesia_signature(raw_body, signature, timestamp, secret):
    if not signature or not timestamp or not secret or not SIG_RE.fullmatch(signature):
        return False
    message = b".".join([timestamp.encode("latin-1"), raw_body])
    expected = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected.encode("ascii"), signature.encode("ascii"))
```

Synthesia's own Python sample decodes the body to text and compares with `==`. Use the raw bytes and a constant-time compare instead: the result is the same for valid UTF-8 bodies, and `==` leaks timing.

## Should I Check the Timestamp?

Synthesia calls the timestamp check optional ("you might choose to ignore events that were created more than 10 minutes ago").

By default the examples **do not** reject old timestamps. Hookdeck retries and replays resend the original headers and timestamp, so a fixed window would reject legitimate deliveries.

To opt in, set `SYNTHESIA_WEBHOOK_TOLERANCE_SECONDS` (unset or `0` = off). The check runs after the signature is verified: the timestamp must be digits only and `|now - timestamp| <= tolerance` (both in seconds), otherwise `401`. If you enable it, pick a window longer than Synthesia's ten-minute retry window (for example `900`).

## Common Signature Verification Errors

- **Parsed body.** Express: `express.raw({ type: '*/*' })` so the body is a Buffer whatever the content type. Next.js: `Buffer.from(await request.arrayBuffer())`. FastAPI: `await request.body()`. Parse JSON only after verification. `JSON.parse` + `JSON.stringify` changes whitespace and escaping and breaks the signature.
- **Missing separator.** The message is `timestamp.body`, with a `.` between them.
- **Wrong order.** Timestamp first, then body.
- **Wrong encoding.** The header is hex, not base64. Compare it as lowercase hex.
- **Wrong secret.** Each webhook has its own secret, shown only when it was created. Your API key is not the webhook secret.
- **Trimmed or reformatted timestamp.** Use the header string exactly as received.
- **Don't decode unvalidated hex.** `Buffer.from(sig, 'hex')` silently stops at the first invalid character, so check the format (`/^[0-9a-f]{64}$/`) before comparing.
- **Non-constant-time compare.** Use `crypto.timingSafeEqual` (after the format check guarantees equal length) or `hmac.compare_digest`.

## How Do I Debug Verification Failures?

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong secret (each webhook has its own), or the body was parsed before verifying |
| Fails only for some payloads | Body re-serialized or decoded/re-encoded as text |
| Fails only behind a proxy | Proxy altered the body or dropped `Synthesia-Timestamp` |
| Retries rejected after enabling tolerance | Retries keep the original timestamp; widen or disable `SYNTHESIA_WEBHOOK_TOLERANCE_SECONDS` |
| Lost the secret | It can't be retrieved again. Create a new webhook and use its secret |

Respond `401` to a missing, empty, malformed or mismatched signature or timestamp, and `400` to a correctly signed body that isn't valid JSON.
