# Billit Signature Verification

## How Does Billit Sign Webhooks?

Every Billit webhook carries one header:

```
Billit-Signature: t=1657133145,s=479f86b8baa181b97281b767b8db125cc312d18b3e611d6157571abcd539f09f
```

| Part | Value |
|------|-------|
| `t=` | Unix timestamp in **seconds** |
| `s=` | Lowercase **hex** HMAC-SHA256 (64 characters) |

```
s = hex( HMAC-SHA256( key = webhook Secret (UTF-8),
                      msg = t + "." + raw request body ) )
```

1. Split the header on `,`, then split each part on its **first** `=`.
2. Build the signed message as bytes: the `t` value exactly as sent, a literal `.`, then the raw body bytes as received.
3. Compute the HMAC-SHA256 with the Secret Billit returned when you created the webhook, and compare it to `s` in constant time.
4. Optionally check the timestamp against your tolerance (off by default here; see below).

Source: [Verify Signature](https://docs.billit.be/docs/verify-signature).

## Implementation

Billit does not publish an SDK verify function, so verify manually.

### Node.js

```javascript
const crypto = require('crypto');
const SIG_RE = /^[0-9a-fA-F]{64}$/;

function parseBillitSignature(header) {
  if (typeof header !== 'string' || header === '') return null;
  let timestamp = null;
  const signatures = [];
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1);
    if (key === 't' && timestamp === null) timestamp = value;
    else if (key === 's') signatures.push(value);
  }
  if (timestamp === null || !/^[0-9]+$/.test(timestamp) || signatures.length === 0) return null;
  return { timestamp, signatures };
}

function verifyBillitSignature(rawBody, header, secret) {
  if (!secret) return false;
  const parsed = parseBillitSignature(header);
  if (!parsed) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(parsed.timestamp, 'utf8'), Buffer.from('.', 'utf8'), rawBody]))
    .digest();
  return parsed.signatures.some((sig) => {
    if (!SIG_RE.test(sig)) return false; // validate before Buffer.from(sig, 'hex')
    const received = Buffer.from(sig, 'hex');
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  });
}
```

### Python

```python
import hashlib, hmac, re

def parse_billit_signature(header):
    if not header:
        return None
    timestamp, signatures = None, []
    for part in header.split(","):
        key, sep, value = part.partition("=")
        if not sep:
            continue
        if key.strip() == "t" and timestamp is None:
            timestamp = value
        elif key.strip() == "s":
            signatures.append(value)
    if timestamp is None or not re.fullmatch(r"[0-9]+", timestamp) or not signatures:
        return None
    return timestamp, signatures

def verify_billit_signature(raw_body: bytes, header, secret) -> bool:
    parsed = parse_billit_signature(header)
    if not secret or parsed is None:
        return False
    timestamp, signatures = parsed
    message = b"".join([timestamp.encode("utf-8"), b".", raw_body])
    expected = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).digest()
    return any(
        re.fullmatch(r"[0-9a-fA-F]{64}", s) and hmac.compare_digest(bytes.fromhex(s), expected)
        for s in signatures
    )
```

## Optional Timestamp Tolerance

Billit says you *can* check the timestamp against your own tolerance. By default the examples **do not** reject old timestamps: Hookdeck retries and replays resend the original `Billit-Signature` header, so a fixed window would reject legitimate deliveries.

To opt in, set `BILLIT_WEBHOOK_TOLERANCE_SECONDS` (unset or `0` = off). The check runs after the signature is verified: `|now - t| <= tolerance` in **seconds**, otherwise `401`. Make handlers idempotent either way.

## Common Gotchas

- **Raw body.** Express: `express.raw({ type: '*/*' })`. Next.js: `Buffer.from(await request.arrayBuffer())`. FastAPI: `await request.body()`. Billit's docs say "the received payload as a JSON string": that means the bytes as received, not `JSON.stringify(JSON.parse(body))`.
- **Signed message is `t.body`**, with a literal dot between the `t=` value and the body. Changing either breaks the signature.
- **Wrong secret.** Each webhook has its own Secret. Use the one returned when *that* webhook was created; refreshing it replaces the old one.
- **Don't decode unvalidated hex.** Node's `Buffer.from(sig, 'hex')` stops at the first invalid character, so check the format (64 hex chars) first.
- **Constant-time comparison.** Use `crypto.timingSafeEqual` on equal-length Buffers or `hmac.compare_digest` on bytes, never `===` / `==`.
- **Status codes.** Missing, empty or malformed header, or a mismatch: `401`. Invalid JSON after a valid signature: `400`.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong Secret (another webhook's, or refreshed since), or the body was parsed before verifying |
| Fails for some payloads only | Body re-serialized or decoded/re-encoded as text |
| First delivery after creating the webhook fails | The confirmation webhook arrived before the Secret was stored |
| Tolerance rejects retries | Tolerance enabled; retries keep the original `t=` |
| Header missing | A proxy stripped `Billit-Signature` |
