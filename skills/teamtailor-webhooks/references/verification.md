# How to Verify Teamtailor Webhook Signatures

## How Does Teamtailor Sign Webhooks (v2)?

```
TT-Signature: dD0xNzAxMjM0NTY3LHYyPTNmYzQ...
```

Base64-decoded, the header reads:

```
t=1701234567,v2=3fc4...64 lowercase hex characters...
```

- Algorithm: HMAC-SHA256
- Key: the webhook's **signature key** as UTF-8 bytes
- Signed content: **`<t>.<raw request body>`** (the timestamp, a dot, then the exact bytes received)
- Encoding: lowercase hex, wrapped together with `t=` in standard base64
- `t`: a Unix timestamp (the docs' example is in seconds). It's signed, so changing it breaks the signature

Teamtailor's docs say: "You must use the raw request body (before JSON parsing) to verify the signature. Do NOT re-serialize the parsed JSON payload", since other languages serialise JSON differently.

The docs' example header decodes to `t=1701234567,v2=abcdef1234567890...` with a shortened, 48-character hex value; a real v2 value is 64 characters.

### v1 (deprecated)

v1 is the base64 of the hex HMAC-SHA256 of `payload.data.id` alone. It doesn't cover the body and is being removed. Don't implement it; set the webhook to v2.

## Implementation

Teamtailor has no verification SDK; its docs show plain JavaScript and PHP. Use the standard library, and decode strictly (the docs' sample decodes and splits without validating, and compares buffers that may differ in length).

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

function verifyTeamtailorSignature(rawBody, header, key) {
  if (typeof header !== 'string' || header.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(header)) return false;
  const decoded = Buffer.from(header, 'base64');
  if (decoded.toString('base64') !== header) return false; // canonical base64 only
  const match = /^t=(\d+),v2=([0-9a-f]{64})$/.exec(decoded.toString('latin1'));
  if (!match) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', key).update(`${match[1]}.`).update(rawBody).digest('hex'));
  const received = Buffer.from(match[2]);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
```

### Python (FastAPI)

```python
import base64, binascii, hashlib, hmac, re

def verify_teamtailor_signature(raw_body: bytes, header: str | None, key: str) -> bool:
    try:
        decoded = base64.b64decode(header or "", validate=True)
    except (binascii.Error, ValueError):
        return False
    match = re.fullmatch(rb"t=([0-9]+),v2=([0-9a-f]{64})", decoded)
    if not header or base64.b64encode(decoded).decode() != header or not match:
        return False
    expected = hmac.new(key.encode(), match.group(1) + b"." + raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(match.group(2), expected.encode())
```

## Common Gotchas

- **Decode strictly.** `Buffer.from(x, 'base64')` and non-validating decoders skip invalid characters; check the alphabet, length and padding first, and re-encode to reject non-canonical input
- **Exact decoded layout.** `t=<digits>,v2=<64 hex>`: timestamp first, no spaces, nothing after the hex
- **Sign `<t>.` + raw body.** Not the body alone, not the resource id (that's v1)
- **Use the raw bytes.** `express.raw({ type: '*/*' })`, `await request.arrayBuffer()`, `await request.body()`
- **Ignore the body's `signature` field** and verify the header
- **Replay window is up to you.** Teamtailor doesn't define one. Because `t` is signed you may reject old timestamps, but there are no retries to worry about either way
- **Respond 401** for a missing, malformed, v1 or mismatched signature; 500 if your own key isn't configured

## How Does Hookdeck Verify Teamtailor Webhooks?

Hookdeck's **Teamtailor** source type verifies v2 `TT-Signature` with the signature key you paste into the source. It applies no timestamp window. v1 signatures and partner webhooks fail verification there. Verification on the source is optional; your endpoint can rely on it or keep verifying as above.

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Decoded header has no `v2=` | The webhook still uses v1: switch it to v2 |
| Every request fails | Wrong signature key, or the timestamp and dot weren't prepended |
| Fails only for some candidates | Body re-serialised (numbers, unicode) before verifying |
| Partner integration requests fail | Partner webhooks use `Teamtailor-Signature` and JWT, not `TT-Signature` |
