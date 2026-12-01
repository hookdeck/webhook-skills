# How to Verify zerohash Webhook Signatures

## Why Signature Verification Matters

Your webhook endpoint is public. Without verification, anyone could POST a fake
`trade.status_changed` claiming a trade settled, or a fake
`payment_status_changed`, and trick your app into acting on money that never
moved.

## How It Works

zerohash sets one security method per platform. The two signing methods work
the same way:

- **Timestamp header:** `x-zh-hook-timestamp`, UNIX time in **milliseconds**
- **Signed content:** the raw request body with the timestamp string appended,
  **no delimiter** (`payload + timestamp`)
- **Encoding:** hex
- **Replay guard:** zerohash suggests rejecting a timestamp more than ±5 minutes
  from your clock

### RSA (the default)

- **Header:** `x-zh-hook-rsa-signature`
- **Algorithm:** RSA-PSS with SHA-256 and MGF1-SHA256. zerohash's
  [signature recipe](https://docs.zerohash.com/recipes/webhook-signatures)
  computes the maximum salt length in Java and uses Go's `rsa.VerifyPSS` with
  default options, so verify with an automatic salt length.
- **Key:** the `zh-public-key` your zerohash representative provides, one per
  environment

### Shared Secret (HMAC)

- **Header:** `x-zh-hook-signature`
- **Algorithm:** HMAC-SHA256 with the secret zerohash configured

```
x-zh-hook-signature = to_hex(hmac(sha256(payload + timestamp), your-secret))
```

### Legacy headers

`x-zh-hook-signature-256` (HMAC) and `x-zh-hook-rsa-signature-256` (RSA) sign
the payload alone, with no timestamp. They're sent alongside the new headers
during a grace period and will be phased out, so verify the new headers.

### OAuth 2.0 methods

With OAuth 2.0 Client Credentials, zerohash sends `Authorization: Bearer <token>`
issued by your identity provider and no payload signature; validate the token
as your identity provider documents. The "with RSA" variant adds the RSA headers,
so verify those too.

## Implementation

### Node.js (Express / Next.js)

```javascript
const crypto = require('crypto');

function verifyZeroHash(rawBody, headers, { rsaPublicKey, secret }) {
  const timestamp = headers['x-zh-hook-timestamp'];
  if (!timestamp || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(Date.now() - Number(timestamp)) > 5 * 60 * 1000) return false;

  const signed = Buffer.concat([rawBody, Buffer.from(timestamp, 'utf8')]);

  const rsaSig = headers['x-zh-hook-rsa-signature'];
  if (rsaSig && rsaPublicKey) {
    return crypto.verify('sha256', signed, {
      key: rsaPublicKey,
      padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
      saltLength: crypto.constants.RSA_PSS_SALTLEN_AUTO,
    }, Buffer.from(rsaSig, 'hex'));
  }

  const hmacSig = headers['x-zh-hook-signature'];
  if (hmacSig && secret) {
    const expected = crypto.createHmac('sha256', secret).update(signed).digest('hex');
    try {
      return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(hmacSig));
    } catch {
      return false;
    }
  }
  return false;
}
```

### Python (FastAPI)

```python
import hashlib
import hmac
import time

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding


def verify_zerohash(raw_body: bytes, headers, rsa_public_key_pem: str = "", secret: str = "") -> bool:
    timestamp = headers.get("x-zh-hook-timestamp")
    if not timestamp or not timestamp.isdigit():
        return False
    if abs(int(time.time() * 1000) - int(timestamp)) > 5 * 60 * 1000:
        return False

    signed = raw_body + timestamp.encode("utf-8")

    rsa_sig = headers.get("x-zh-hook-rsa-signature")
    if rsa_sig and rsa_public_key_pem:
        key = serialization.load_pem_public_key(rsa_public_key_pem.encode("utf-8"))
        try:
            key.verify(bytes.fromhex(rsa_sig), signed,
                       padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=padding.PSS.AUTO),
                       hashes.SHA256())
            return True
        except (InvalidSignature, ValueError):
            return False

    hmac_sig = headers.get("x-zh-hook-signature")
    if hmac_sig and secret:
        expected = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, hmac_sig)
    return False
```

## Common Gotchas

- **The timestamp is in milliseconds.** Compare it with `Date.now()` or
  `time.time() * 1000`. Comparing with seconds rejects every delivery.
- **Use the raw body.** In Express use `express.raw()`; in Next.js read
  `request.arrayBuffer()`; in FastAPI use `await request.body()`. Re-serialised
  JSON changes the bytes.
- **No delimiter.** The signed string is `payload + timestamp`, with nothing
  between them.
- **Hex, not base64.**
- **PSS, not PKCS#1 v1.5.** zerohash's recipe verifies RSA-PSS. A plain
  `RSA-SHA256` verify with the default padding never matches.
- **The right key for the environment.** CERT and PROD sign with different RSA
  keys, and the `zh-public-key` isn't your API key's public key.
- **Timing-safe compare** for HMAC: `crypto.timingSafeEqual` or
  `hmac.compare_digest`, never `==`.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every delivery fails the timestamp check | Treating `x-zh-hook-timestamp` as seconds |
| Signature never matches | Body parsed before verifying, or a delimiter added before the timestamp |
| RSA check always fails | PKCS#1 v1.5 padding instead of PSS, or the other environment's key |
| Matches only the `-256` header | You're signing the payload alone; the new headers include the timestamp |
| No signature headers, only `Authorization` | Your platform is on OAuth 2.0 Client Credentials |
