# Chatwoot Signature Verification

## How Does Chatwoot Sign Webhooks?

Chatwoot signs every outgoing webhook request when the webhook has a secret:

| Header | Value |
|--------|-------|
| `X-Chatwoot-Signature` | `sha256=` + lowercase hex HMAC-SHA256 (71 characters in total) |
| `X-Chatwoot-Timestamp` | Unix timestamp in **seconds** when the request was signed |
| `X-Chatwoot-Delivery` | Unique delivery ID (when available); not part of the signature |

```
signature = "sha256=" + hex( HMAC-SHA256( key = webhook secret,
                                          msg = X-Chatwoot-Timestamp + "." + raw body ) )
```

- The timestamp comes **first**, then a literal `.`, then the raw body bytes.
- The key is the webhook secret shown on the webhook's edit form in Chatwoot, as UTF-8 bytes, used as-is (not decoded).
- The `sha256=` prefix is part of the header value. The examples compare the whole header against `"sha256=" + expected_hex`.

Source: [Chatwoot: How to use webhooks → Verifying webhooks](https://www.chatwoot.com/hc/user-guide/articles/1677693021-how-to-use-webhooks).

## Implementation

Chatwoot does not ship an SDK for webhook verification, so verify manually. Build the signed message as bytes: the timestamp header string exactly as received, a `.`, then the body bytes untouched.

### Node.js

```javascript
const crypto = require('crypto');
const SIG_RE = /^sha256=[0-9a-f]{64}$/;

function verifyChatwootSignature(rawBody, signature, timestamp, secret) {
  if (!signature || !timestamp || !secret || !SIG_RE.test(signature)) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), rawBody]))
    .digest('hex');
  const a = Buffer.from(signature, 'latin1');
  const b = Buffer.from(expected, 'latin1');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

### Python

```python
import hashlib, hmac, re
SIG_RE = re.compile(r"sha256=[0-9a-f]{64}")

def verify_chatwoot_signature(raw_body, signature, timestamp, secret):
    if not signature or not timestamp or not secret or not SIG_RE.fullmatch(signature):
        return False
    message = b"".join([timestamp.encode("latin-1"), b".", raw_body])
    expected = "sha256=" + hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected.encode(), signature.encode())
```

Chatwoot's own Node.js sample builds the message with a template string (`` `${timestamp}.${rawBody}` ``) and calls `timingSafeEqual` without a length check. That re-decodes the body as text and throws on a wrong-length header; the version above avoids both.

## Optional Timestamp Tolerance

Chatwoot suggests rejecting timestamps older than 5 minutes. By default the examples **do not**: Hookdeck retries and replays resend the original headers and timestamp, so a fixed window would reject legitimate deliveries.

To opt in, set `CHATWOOT_WEBHOOK_TOLERANCE_SECONDS` (unset or `0` = off). The check runs after the signature is verified: the timestamp must be digits only, and `|now - timestamp| <= tolerance` (both in seconds), otherwise `401`.

## Common Gotchas

- **Raw body.** Express: `express.raw({ type: '*/*' })`. Next.js: `Buffer.from(await request.arrayBuffer())`. FastAPI: `await request.body()`. Parse JSON only after verification.
- **Don't re-serialize.** `JSON.parse` then `JSON.stringify` changes whitespace, key order and unicode escaping, which changes the signature.
- **Separator.** The message is `timestamp.body`, with a `.` between them.
- **Prefix.** The header starts with `sha256=`. Comparing the bare hex against the full header (or vice versa) always fails.
- **Validate before decoding.** Check the format (`sha256=` + 64 lowercase hex characters) before any `Buffer.from(…, 'hex')`; Node silently drops invalid hex.
- **No signature at all.** Older self-hosted versions and webhooks without a secret send no `X-Chatwoot-Signature`. The examples reject these with `401`.
- **Wrong secret.** Each webhook has its own secret. Use the one on that webhook's edit form.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong secret (another webhook's), or the body was parsed before verifying |
| `X-Chatwoot-Signature` missing | Chatwoot version predates signing, or the webhook has no secret |
| Fails for some payloads only | Body re-serialized or decoded as text (non-ASCII content, whitespace) |
| Fails only behind a proxy | Proxy altered the body or dropped `X-Chatwoot-Timestamp` |
| Tolerance rejects retries | Tolerance enabled; retries keep the original timestamp |
