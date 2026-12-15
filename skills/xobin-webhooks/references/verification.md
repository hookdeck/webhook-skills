# How to Verify Xobin Webhook Signatures

## How Does Xobin Sign Webhooks?

Every webhook carries an `x-xobin-signature` header:

```
x-xobin-signature = base64url( HMAC-SHA256( key = secret, msg = raw request body ) )   # no '=' padding
```

- **Algorithm:** HMAC-SHA256.
- **Signed content:** the raw request body bytes only. No timestamp, no ID, no separator.
- **Encoding:** base64 **URL-safe** alphabet (`-` and `_` instead of `+` and `/`) with the `=` padding **stripped**. A 32-byte digest is always 43 characters.
- **Key:** the custom secret from your Xobin webhook settings, or your company API key if you didn't set one, as UTF-8 bytes (not base64- or hex-decoded).
- **Format:** the whole header is one signature. No `sha256=` prefix and no list.

Xobin publishes no SDK for verification, so verify manually.

## Implementation

### Node.js

```javascript
const crypto = require('crypto');
const SIG_RE = /^[A-Za-z0-9_-]{43}$/;

function verifyXobinSignature(rawBody, signature, secret) { // rawBody: Buffer
  if (typeof signature !== 'string' || !secret || !SIG_RE.test(signature)) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('base64url');
  const a = Buffer.from(signature, 'latin1');
  const b = Buffer.from(expected, 'latin1');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

Node's `digest('base64url')` already produces the unpadded URL-safe form.

### Python

```python
import base64, hashlib, hmac, re
SIG_RE = re.compile(r"[A-Za-z0-9_-]{43}")

def verify_xobin_signature(raw_body: bytes, signature, secret) -> bool:
    if not signature or not secret or not SIG_RE.fullmatch(signature):
        return False
    digest = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).digest()
    expected = base64.urlsafe_b64encode(digest).rstrip(b"=")
    return hmac.compare_digest(expected, signature.encode("ascii"))
```

Xobin's own Python sample takes the body as a `str` and calls `data.encode("utf-8")`. Passing the raw bytes you received is equivalent and avoids any decode/re-encode round trip.

### Known-answer vector

| Input | Value |
|-------|-------|
| Secret | `company-wide-signing-secret` |
| Body | `{"event":"tracks.applicant.completed","event_id":"550e8400-e29b-41d4-a716-446655440000"}` |
| `x-xobin-signature` | `YhiQiOYbFEhB3AzGZe5PBP04m_5Zs8Pq5DU2P4OX49M` |

Computed with the `verify_webhook` function from Xobin's docs; every example's tests check it.

## Why Is There No Timestamp Check?

Xobin signs only the body, so there is nothing to bound a replay window with. Deduplicate on `event_id` instead (see [idempotency](https://github.com/hookdeck/webhook-skills/blob/main/skills/webhook-handler-patterns/references/idempotency.md)).

## Common Gotchas

- **Raw body.** Express: `express.raw({ type: '*/*' })`. Next.js: `Buffer.from(await request.arrayBuffer())`. FastAPI: `await request.body()`. Never `JSON.parse`/`JSON.stringify` (or `json.loads`/`json.dumps`) before verifying; key order, whitespace and Unicode escapes change.
- **Standard base64 vs base64url.** `digest('base64')` or `base64.b64encode` gives `+`, `/` and a trailing `=`, which never matches. Use `base64url` / `urlsafe_b64encode(...).rstrip(b"=")`.
- **Wrong key.** If a custom secret is set (company default or per-track override), the API key will not verify, and vice versa. A per-track override can have its own secret.
- **Don't decode the secret.** Use it as UTF-8 text.
- **Validate before decoding.** Check the 43-character base64url format first; Node's `Buffer.from(sig, 'base64')` silently drops invalid characters. The examples compare the ASCII strings in constant time instead of decoding.
- **Case-sensitive.** Base64url is compared exactly.
- **Status codes.** Missing, empty, malformed or mismatched signature: respond `401`.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong key (custom secret vs company API key), or body parsed before verifying |
| Computed value ends in `=` or contains `+`/`/` | Using standard base64 instead of unpadded base64url |
| Only one track fails | That track has its own secret in a per-track override |
| Fails only behind a proxy | Proxy re-encoded the body or stripped `x-xobin-signature` |
