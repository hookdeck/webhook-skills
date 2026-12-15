# How to Verify Printful Webhook Signatures

## How Does Printful Sign Webhooks?

API v2 webhook configurations have a public key and a secret key. Every event carries:

| Header | Value |
|--------|-------|
| `x-pf-webhook-signature` | Hexadecimal HMAC-SHA256 of the raw request body (64 hex characters, no prefix) |
| `x-pf-webhook-public-key` | Base64 public key that identifies the configuration (not secret, not signed) |

```
signature = hex( HMAC-SHA256( key = hex_decode(secret_key),
                              msg = raw request body bytes ) )
```

- The key is the **bytes** you get by hex-decoding `secret_key`. Printful: "in the `secret_key` field we return the hexadecimal representation of the secret key. It means that you need to decode it before passing it to the tool or method that calculates the signature".
- Only the body is signed: no timestamp, no event ID, no separator.
- v1 webhooks are not signed at all.

Printful's guidance: "If you find that you receive an event with invalid or missing signature, you should ignore the event." The examples respond `401`.

## Implementation

Printful does not ship an SDK verification helper, so verify manually.

### Node.js

```javascript
const crypto = require('crypto');
const SIG_RE = /^[0-9a-f]{64}$/i;
const HEX_KEY_RE = /^(?:[0-9a-f]{2})+$/i;

function verifyPrintfulSignature(rawBody, signature, secretHex) {
  if (typeof signature !== 'string' || !SIG_RE.test(signature)) return false;
  if (typeof secretHex !== 'string' || !HEX_KEY_RE.test(secretHex)) return false;
  const expected = crypto
    .createHmac('sha256', Buffer.from(secretHex, 'hex'))
    .update(rawBody)
    .digest();
  const received = Buffer.from(signature, 'hex');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
```

### Python

```python
import hashlib, hmac, re
SIG_RE = re.compile(r"[0-9a-fA-F]{64}")
HEX_KEY_RE = re.compile(r"(?:[0-9a-fA-F]{2})+")

def verify_printful_signature(raw_body, signature, secret_hex):
    if not signature or not SIG_RE.fullmatch(signature):
        return False
    if not secret_hex or not HEX_KEY_RE.fullmatch(secret_hex):
        return False
    expected = hmac.new(bytes.fromhex(secret_hex), raw_body, hashlib.sha256).digest()
    return hmac.compare_digest(expected, bytes.fromhex(signature))
```

### Known-answer check

With `secret_key` = `0123456789abcdef` repeated 8 times (128 hex characters, 64 bytes) and this exact body:

```
{"type":"order_created","occurred_at":"2023-04-04T12:36:42Z","retries":0,"store_id":123456,"data":{"order":{"id":11111,"external_id":null,"status":"pending","store_id":123456,"dashboard_url":"https://www.printful.com/dashboard?order_id=11111","created_at":"2023-04-04T12:36:41Z","updated_at":"2023-04-04T12:36:42Z"}}}
```

the signature is `7a828f2ccb599dba79145f849037bf65b0c3061e4356e30beca8048093669355`. If you get `e9900a3fd68cf4d9b3f5c03781f5832fed604ef291806d21aadb43f90be0a708`, you keyed the HMAC with the hex text instead of the decoded bytes. Check it yourself:

```bash
printf '%s' "$BODY" | openssl dgst -sha256 -mac HMAC -macopt hexkey:$PRINTFUL_WEBHOOK_SECRET
```

All three example test suites include this vector.

## Common Gotchas

- **Hex-decode the secret.** `createHmac('sha256', secretHex)` (string key) is wrong. Use `Buffer.from(secretHex, 'hex')` / `bytes.fromhex(secret_hex)`.
- **Validate the secret is hex.** Node's `Buffer.from(str, 'hex')` silently stops at the first invalid character, so a pasted secret with a stray character would give a short key. The examples treat a non-hex secret as a configuration error (`500`).
- **Raw body.** Express: `express.raw({ type: '*/*' })`. Next.js: `Buffer.from(await request.arrayBuffer())`. FastAPI: `await request.body()`. Printful: a mismatch can be caused by signing "the formatted event content instead of the raw content".
- **Don't `JSON.parse`/`JSON.stringify` before verifying.** Re-serializing changes whitespace, key order and escaping.
- **Validate the header before decoding.** Check for exactly 64 hex characters; `Buffer.from(sig, 'hex')` would otherwise silently drop invalid input.
- **Constant-time compare.** `crypto.timingSafeEqual` on equal-length buffers; `hmac.compare_digest` on bytes.
- **No timestamp.** Nothing time-based is signed, so there is no tolerance window to enforce. Verify each delivery over the body it arrived with (the body's `retries` field counts previous attempts), and make handlers idempotent.
- **New configuration, new key.** Every `POST /v2/webhooks` (and every re-subscription after expiry) issues a new `secret_key`.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Secret used as hex text instead of decoded bytes, wrong/old `secret_key`, or body parsed before verifying |
| Started failing after a config change | `POST /v2/webhooks` was called again and issued a new key |
| Fails for some payloads only | Body re-serialized or decoded as text |
| No signature header at all | A v1 webhook configuration (v1 events are unsigned) |
| `500` from the examples | `PRINTFUL_WEBHOOK_SECRET` missing or not a hex string |
