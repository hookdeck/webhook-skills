# How to Verify Zonos Webhook Signatures

## How Does Zonos Sign Webhooks?

Every request carries:

```
zonos-signature: timestamp=1723399999123,hmac=X6+KKoN/xePC3yN6i+DVbDza3JqoasnMNDX1dz2c5fA=
```

- Algorithm: HMAC-SHA256
- Key: the webhook's **secret** (from the `webhookCreate` response) as UTF-8 bytes
- Signed content: the **raw, unparsed request body** only
- Encoding: standard base64 with padding, 44 characters (`[A-Za-z0-9+/]{43}=`)
- `timestamp`: Unix epoch **milliseconds** when the request was signed. It is **not** part of the signed content

Zonos's docs show the header without a space after the comma; accepting one optional space costs nothing. The docs' example value `hmac=Y2FmZTEyMzQ1Ng==` is a placeholder (it decodes to 10 bytes, not a 32-byte digest).

## Implementation

Zonos has no verification SDK; its docs show a plain Node.js `crypto` example. Use the standard library.

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

function verifyZonosSignature(rawBody, header, secret) {
  const match = typeof header === 'string' && /^timestamp=(\d+), ?hmac=([A-Za-z0-9+/]{43}=)$/.exec(header);
  if (!match) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(rawBody).digest('base64'));
  const received = Buffer.from(match[2]);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
```

### Python (FastAPI)

```python
import base64, hashlib, hmac, re

def verify_zonos_signature(raw_body: bytes, header: str | None, secret: str) -> bool:
    match = re.fullmatch(r"timestamp=([0-9]+), ?hmac=([A-Za-z0-9+/]{43}=)", header or "", re.ASCII)
    if not match:
        return False
    digest = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).digest()
    return hmac.compare_digest(match.group(2).encode(), base64.b64encode(digest))
```

## Common Gotchas

- **Keep the base64 padding.** The docs' sample parses with `hmacPart.split("=")[1]`, which cuts the value at the first `=` and drops the trailing padding, so the length check against a padded digest fails. Parse with a regex (or split on the first `=` only)
- **Only the body is signed.** Don't prepend or append the timestamp
- **The timestamp can't stop replays.** It isn't signed, so an attacker can change it. If you want a freshness check, use it only as a hint; rely on idempotency (order/shipment ID plus status) instead
- **Use the raw bytes.** Parse JSON only after verifying
- **Validate the format first.** `Buffer.from(x, 'base64')` silently skips invalid characters
- **Lost the secret?** It's shown only once; create a new webhook
- **Respond 401** for a missing, malformed or mismatched signature; 500 if your own secret isn't configured

## How Does Hookdeck Verify Zonos Webhooks?

Hookdeck's **Zonos** source type checks the same HMAC with the secret you paste into the source. It applies no timestamp window. Verification there is optional; your endpoint can rely on it or keep verifying as above.

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong secret (each webhook has its own), or `=` padding stripped while parsing |
| Fails after adding middleware | Body parsed or re-encoded before verification |
| Header present but rejected as malformed | Unexpected spacing, or URL-safe base64 from your own test tooling |
| `timingSafeEqual` throws | Buffers of different lengths: check the format first |
