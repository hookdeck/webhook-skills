# How to Verify Greenhouse Webhook Signatures

## How Does Greenhouse Sign Webhooks?

Every web hook request carries a `Signature` header:

```
Signature: sha256 37d2725109df92747ffcee59833a1d1262d74b9703fa1234c789407218b4a4ef
```

It contains the algorithm (`sha256`), **one space**, then the signature:

```
signature = lowercase_hex( HMAC-SHA256( key = Secret key (UTF-8),
                                        msg = raw request body bytes ) )
```

- Only the body is signed. There is no timestamp and no other header in the signed message.
- The key is the **Secret key** you typed when creating the web hook, used as-is (UTF-8, not decoded).
- The header holds one signature, not a list.

Greenhouse's own docs show the computation in Ruby (`OpenSSL::HMAC.hexdigest(digest, secret_key, body)`) and PHP (`hash_hmac('sha256', $body, $secret_key)`).

## Implementation

Greenhouse does not publish an SDK for web hook verification, so verify manually in every framework.

### Node.js

```javascript
const crypto = require('crypto');
const SIG_RE = /^sha256 ([0-9a-fA-F]{64})$/;

function verifyGreenhouseSignature(rawBody, signatureHeader, secret) {
  if (!signatureHeader || !secret) return false;
  const match = SIG_RE.exec(signatureHeader);
  if (!match) return false;
  // The hex is validated above, so Buffer.from(…, 'hex') can't silently drop characters
  const received = Buffer.from(match[1], 'hex');
  const expected = crypto.createHmac('sha256', Buffer.from(secret, 'utf8')).update(rawBody).digest();
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
```

### Python

```python
import hashlib, hmac, re
SIG_RE = re.compile(r"sha256 ([0-9a-fA-F]{64})")

def verify_greenhouse_signature(raw_body: bytes, signature_header, secret) -> bool:
    match = SIG_RE.fullmatch(signature_header or "")
    if not match or not secret:
        return False
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).digest()
    return hmac.compare_digest(bytes.fromhex(match.group(1)), expected)
```

Both compare the decoded 32-byte digests in constant time. Greenhouse sends lowercase hex; uppercase decodes to the same bytes, so it is accepted too.

## Why Must I Use the Raw Body?

Greenhouse escapes Unicode when it encodes the JSON, and signs the body **exactly as it appears**. A job post containing `<p>hello</p>` arrives as `<p>hello</p>`. If you parse and re-serialize the JSON, `JSON.stringify` / `json.dumps` produce different bytes and the signature no longer matches.

- **Express:** `express.raw({ type: '*/*' })` on the route, so `req.body` is a `Buffer` whatever the content type.
- **Next.js (App Router):** `Buffer.from(await request.arrayBuffer())`.
- **FastAPI:** `await request.body()`.

Parse JSON only after the signature checks out.

## Is There Replay Protection?

No timestamp is signed, so there is no replay window to enforce. Retries (Greenhouse's, or Hookdeck's) resend the same body and signature, which keep verifying. Make handlers idempotent and deduplicate on the `Greenhouse-Event-ID` header.

## What About Basic Authentication?

A web hook's advanced settings can add Basic auth credentials, sent in the `Authorization` header. That is an optional extra check on top of the signature; the examples cover the signature only.

## Common Gotchas

- **Prefix.** The header is `sha256 <hex>` with a space, not `sha256=<hex>`. Compare only the part after the space.
- **Don't trim or re-format the header.** Match the exact value; anything else (extra spaces, other algorithm names, a list) is malformed and gets `401`.
- **Validate before decoding.** Node's `Buffer.from(sig, 'hex')` silently stops at the first invalid character, so check the format (64 hex characters) first.
- **Constant-time compare.** Use `crypto.timingSafeEqual` on equal-length Buffers, or `hmac.compare_digest` on bytes; never `===` / `==`.
- **Body parsers.** A global `express.json()` that runs before the route consumes the body; mount `express.raw` on the webhook route.
- **Return exactly 200.** Greenhouse treats any other status as a failure and retries; a failed ping creates the web hook disabled.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails, including the ping | Secret key in your env differs from the one on the web hook, or the body was parsed before verifying |
| Only payloads with HTML or non-ASCII text fail | Body was re-serialized (escaped Unicode lost) or decoded as text |
| `Signature` header missing | A proxy stripped it, or the request did not come from Greenhouse |
| Web hook shows as disabled | The ping on save got a non-200 response; fix the endpoint and re-enable it |
