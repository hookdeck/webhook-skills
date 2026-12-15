# How to Verify Patreon Webhook Signatures

## How Does Patreon Sign Webhooks?

Patreon's docs: the `X-Patreon-Signature` header is "the HEX digest of the message body HMAC signed (with MD5) using your webhook's secret".

```
X-Patreon-Signature = hex( HMAC-MD5( key = webhook secret (UTF-8),
                                     msg = raw request body bytes ) )
```

- Algorithm: **HMAC-MD5**. Not SHA-1, not SHA-256.
- Encoding: hex, 32 characters (a 16-byte digest), no prefix such as `md5=`.
- Signed content: the raw body only. No timestamp or other header is signed.
- Key: the webhook's own `secret`, as UTF-8 bytes, used as-is (not hex- or base64-decoded).
- `X-Patreon-Event` (the trigger name) is **not** signed. Treat it as routing information only.

HMAC-MD5 is still a sound MAC, even though plain MD5 is broken for collision resistance. It's what Patreon sends, so verify it as-is.

## Is There an SDK Helper?

No. Patreon's official libraries (`patreon` for Python, `patreon/patreon` for PHP) wrap the OAuth and resource APIs and have no webhook verification function, and there is no official Node.js library. Verify manually in every framework.

## Implementation

### Node.js

```javascript
const crypto = require('crypto');
const SIG_RE = /^[0-9a-fA-F]{32}$/;

function verifyPatreonSignature(rawBody, signature, secret) { // rawBody: Buffer
  if (!signature || !secret || !SIG_RE.test(signature)) return false;
  const expected = crypto.createHmac('md5', secret).update(rawBody).digest();
  const received = Buffer.from(signature, 'hex');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
```

### Python

```python
import hashlib, hmac, re
SIG_RE = re.compile(r"[0-9a-fA-F]{32}")

def verify_patreon_signature(raw_body: bytes, signature: str, secret: str) -> bool:
    if not signature or not secret or not SIG_RE.fullmatch(signature):
        return False
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.md5).digest()
    return hmac.compare_digest(bytes.fromhex(signature), expected)
```

Both compare the **decoded digest bytes** in constant time, after checking the header is exactly 32 hex characters. Hex digests are normally lowercase; decoding first means letter case can't cause a false mismatch.

Respond `401` when the signature is missing, empty, malformed or wrong, and only parse the JSON after it verifies.

## Is There a Timestamp or Replay Window?

No. Nothing time-based is signed, so there is no tolerance to configure. A captured request could be replayed, so make handlers idempotent (for example key on `X-Patreon-Event` + `data.id` + the attributes you act on). Patreon itself redelivers queued events after failures.

## Common Gotchas

- **Raw body.** Express: `express.raw({ type: '*/*' })` so any content type stays bytes. Next.js: `Buffer.from(await request.arrayBuffer())`. FastAPI: `await request.body()`. A global `express.json()` before the route breaks verification.
- **Don't re-serialize.** `JSON.stringify(JSON.parse(body))` changes whitespace, key order and escapes, so the HMAC won't match.
- **Wrong algorithm.** Copying a SHA-256 handler from another provider never matches. It's `md5`.
- **Wrong secret.** Use the webhook's secret, not the API client's secret or a creator access token. Each webhook has a different secret.
- **Validate before decoding.** Node's `Buffer.from(sig, 'hex')` silently stops at the first bad character, so check the 32-hex-character format first.
- **`timingSafeEqual` throws on unequal lengths.** Check lengths first (the examples do).
- **Event header isn't authenticated.** Don't trust `X-Patreon-Event` unless the body's signature verified.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong secret (each webhook has its own), SHA-256 instead of MD5, or body parsed before verifying |
| Fails for some payloads only | Body decoded/re-encoded or re-serialized (non-ASCII names, whitespace) |
| Works locally, fails behind a proxy | Proxy or middleware rewrote the body |
| Test payloads from the portal fail | Secret from a different webhook, or a trailing newline pasted into the env var |
