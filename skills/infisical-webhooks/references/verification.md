# How to Verify Infisical Webhook Signatures

## How Does Infisical Sign Webhooks?

When the webhook has a secret key, every delivery carries:

```
x-infisical-signature: t=1787222520000;6f1c0e8e1b6c1d6a2b0d5b8c3f4e2a1d9c8b7a6f5e4d3c2b1a0f9e8d7c6b5a4f
```

- Algorithm: HMAC-SHA256
- Key: the webhook's **secret key** as UTF-8 bytes
- Signed content: the **raw request body bytes** only
- Encoding: lowercase hex, 64 characters, after `t=<epoch ms>;`

The `t=` value is the send time in epoch milliseconds, but it is **not signed**: changing it doesn't invalidate the signature. Infisical builds the body as `{...event, timestamp: <same ms value>}` and signs `JSON.stringify` of it, so the body's `timestamp` field holds the same value and *is* covered by the HMAC. If you want a replay window, read it from the verified body, not the header.

Infisical's docs describe the scheme as "a SHA256 hash of the payload with the secret key"; the source ([`webhook-fns.ts`](https://github.com/Infisical/infisical/blob/main/backend/src/services/webhook/webhook-fns.ts)) shows it is an HMAC.

## Implementation

Infisical has no webhook verification SDK. Use the standard library.

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

function verifyInfisicalSignature(rawBody, header, secret) {
  const match = typeof header === 'string' && /^t=(\d+);([0-9a-f]{64})$/.exec(header);
  if (!match) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(rawBody).digest('hex'));
  const received = Buffer.from(match[2]);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
```

`rawBody` is a `Buffer`: `express.raw({ type: '*/*' })` in Express, `Buffer.from(await request.arrayBuffer())` in Next.js.

### Python (FastAPI)

```python
import hashlib, hmac, re

def verify_infisical_signature(raw_body: bytes, header: str | None, secret: str) -> bool:
    match = re.fullmatch(r"t=([0-9]+);([0-9a-f]{64})", header or "", re.ASCII)
    if not match:
        return False
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(match.group(2).encode(), expected.encode())
```

`raw_body` comes from `await request.body()`.

## Common Gotchas

- **No secret key, no header.** Infisical only signs when the webhook has a secret key. A missing header usually means the key was never set
- **The separator is `;`**, not `,`, and the timestamp comes first
- **Don't add the timestamp to the signed content.** Only the body is signed
- **Use the raw bytes.** Don't `JSON.parse` and re-serialise before verifying
- **Validate the format first.** Require a digits-only timestamp and exactly 64 lowercase hex characters before comparing
- **Respond 401** for a missing, malformed or mismatched signature; 500 if your own secret isn't configured

## How Does Hookdeck Verify Infisical Webhooks?

Hookdeck's **Infisical** source type checks the same HMAC with the secret key you paste into the source. It applies no timestamp window. Verification there is optional; your endpoint can rely on it or keep verifying as above.

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Header missing | The webhook has no secret key |
| Every request fails | Different secret key in Infisical and in your env, or stray whitespace in the env value |
| Fails after a framework change | Body parsed by JSON middleware before verification |
| `timingSafeEqual` throws | Buffers of different lengths compared: check the format and length first |
