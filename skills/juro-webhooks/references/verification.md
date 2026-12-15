# How to Verify Juro Webhook Signatures

## How Does Juro Sign Webhooks?

When a webhook's **Security** is set to **Secret key**, Juro computes a hex HMAC-SHA256 of the request body with your secret and sends it in the `signature` header. From [Juro's docs](https://api-docs.juro.com/#security) (Webhooks → Security → Secret key):

```javascript
const hash = crypto.createHmac('sha256', secret).update(body).digest('hex');
// header sent with the webhook:
// signature: sha256 ${hash}
```

| Part | Value |
|------|-------|
| Header | `signature` (HTTP headers are case-insensitive; Express and FastAPI expose it lowercased) |
| Value | `sha256 ` (the word `sha256` and **one space**) + 64 lowercase hex characters |
| Algorithm | HMAC-SHA256 |
| Key | The secret key set on the webhook, as UTF-8 bytes (used as-is, not decoded) |
| Signed content | The raw request body only. No timestamp, no ID. |

```
signature = "sha256 " + hex( HMAC-SHA256( key = secret_key, msg = raw body ) )
```

Juro does not publish an SDK verify function, so verify manually.

## Implementation

### Node.js

```javascript
const crypto = require('crypto');
const SIG_RE = /^sha256 ([0-9a-f]{64})$/;

function verifyJuroSignature(rawBody, signatureHeader, secret) { // rawBody: Buffer
  const match = typeof signatureHeader === 'string' && SIG_RE.exec(signatureHeader);
  if (!match || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(match[1], 'latin1'), Buffer.from(expected, 'latin1'));
}
```

The regex guarantees 64 characters, so `timingSafeEqual` never sees buffers of different lengths.

### Python

```python
import hashlib, hmac, re
SIG_RE = re.compile(r"sha256 ([0-9a-f]{64})")

def verify_juro_signature(raw_body: bytes, signature_header, secret) -> bool:
    match = SIG_RE.fullmatch(signature_header or "")
    if not match or not secret:
        return False
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected.encode("ascii"), match.group(1).encode("ascii"))
```

Respond `401` when the header is missing, empty, malformed or doesn't match. Parse JSON only after the signature checks out.

## Is There Replay Protection?

No. Juro signs only the body, with no timestamp, so there is no window to enforce. Protect against duplicates with idempotent handlers (for example, key on `contract.id`, `event.type` and `contract.updatedDate`).

## What About Basic Auth?

Juro's Security setting also offers **Basic**: Juro then sends `Authorization: Basic base64(username:password)` instead of a signature. That authenticates the sender but doesn't protect the body's integrity. This skill and its examples cover the **Secret key** signature. If you use Basic, compare the decoded credentials in constant time and respond `401` on mismatch.

## Common Gotchas

- **Raw body.** Express: `express.raw({ type: '*/*' })`. Next.js: `Buffer.from(await request.arrayBuffer())`. FastAPI: `await request.body()`. A body that was parsed and re-serialized (`JSON.stringify(req.body)`) can differ byte-for-byte from what Juro signed.
- **The prefix has a space, not `=`.** It's `sha256 <hex>`, unlike GitHub's `sha256=<hex>`. Compare against the hex after the prefix (or the whole string), never the prefix alone.
- **Lowercase hex.** Node's `digest('hex')` and Python's `hexdigest()` produce lowercase, which matches what Juro sends.
- **Validate before decoding or comparing.** Check the format first so malformed values return `401` instead of throwing (Node's `timingSafeEqual` throws on length mismatch; `Buffer.from(x, 'hex')` silently drops invalid characters).
- **Constant-time comparison.** Use `crypto.timingSafeEqual` / `hmac.compare_digest`, never `===` or `==`.
- **Secret whitespace.** A trailing newline in `.env` or a copy-paste space changes the key.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong secret, or the body was parsed before verifying |
| Header missing | The webhook's Security is set to Basic (or none), not Secret key |
| Fails for some payloads only | Body re-serialized or decoded/re-encoded as text (non-ASCII characters) |
| Fails only behind a proxy | A proxy altered the body or stripped the `signature` header |
