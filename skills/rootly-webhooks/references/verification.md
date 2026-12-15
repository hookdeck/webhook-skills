# How to Verify Rootly Webhook Signatures

## How It Works

Every Rootly delivery includes one header:

```
X-Rootly-Signature: t=1492774588,v1=6657a869e8ecebeda32affa62cdca3fa51cad7e77a0e56ff536d0ce8e108d8bd
```

- `t` is the Unix timestamp in **seconds**.
- `v1` is the **lowercase hex** HMAC-SHA256 digest (64 characters).
- The key is the endpoint's **signing secret**, used as-is (UTF-8). No prefix to strip, no base64 decoding.
- The signed message is the `t` value **immediately followed by the raw request body**. There is **no** `.` or other separator (unlike Stripe or Calendly).

```
v1 = hex(HMAC-SHA256(signing_secret, t + raw_body))
```

Rootly has no SDK with a verify helper, so verify manually in every framework.

## Implementation

### Node.js (Express / Next.js)

```javascript
const crypto = require('crypto');

function verifyRootlySignature(rawBody, header, secret) { // rawBody: Buffer
  if (!secret || typeof header !== 'string') return false;
  let t = null; const sigs = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    const k = part.slice(0, i), v = part.slice(i + 1);
    if (k === 't') { if (t !== null) return false; t = v; }
    else if (k === 'v1') sigs.push(v);
  }
  if (!t || !/^\d+$/.test(t)) return false;
  const expected = crypto.createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(t, 'utf8'), rawBody])).digest();
  return sigs.some((s) => {
    if (!/^[0-9a-fA-F]{64}$/.test(s)) return false;       // validate before decoding
    const got = Buffer.from(s, 'hex');
    return got.length === expected.length && crypto.timingSafeEqual(got, expected);
  });
}
```

### Python (FastAPI)

```python
import hashlib, hmac, re
from typing import Optional

def verify_rootly_signature(raw_body: bytes, header: Optional[str], secret: Optional[str]) -> bool:
    if not secret or not header:
        return False
    t, sigs = None, []
    for part in header.split(","):
        k, sep, v = part.partition("=")
        if k == "t" and sep:
            if t is not None:
                return False
            t = v
        elif k == "v1" and sep:
            sigs.append(v)
    if not t or not re.fullmatch(r"[0-9]+", t):
        return False
    expected = hmac.new(secret.encode(), t.encode() + raw_body, hashlib.sha256).digest()
    return any(
        re.fullmatch(r"[0-9a-fA-F]{64}", s) and hmac.compare_digest(bytes.fromhex(s), expected)
        for s in sigs
    )
```

Respond `401` when the header is missing or empty, malformed, or does not match. Parse the JSON only after the signature checks out.

## Should I Check the Timestamp?

Rootly's docs suggest rejecting timestamps more than a few minutes old to prevent replays. The examples **do not** do this by default:

- Hookdeck retries and manual replays resend the **original** headers, including the original `t`. A fixed window would reject legitimate retries and replays.
- Rootly's own retries happen up to ~6 minutes after the first attempt.

To opt in, set `ROOTLY_WEBHOOK_TOLERANCE_SECONDS` (unset or `0` = off). The examples then reject a correctly signed request whose `t` is more than that many seconds from the current time, with `401`. Whether or not you enable it, deduplicate on `event.id`.

## Common Gotchas

- **Raw body only.** Use `express.raw({ type: '*/*' })`, `Buffer.from(await request.arrayBuffer())` in Next.js, or `await request.body()` in FastAPI. `JSON.parse` + `JSON.stringify` changes whitespace and escaping and breaks the signature.
- **No separator.** Sign `t + body`, not `t + "." + body`.
- **Use the `t` value exactly as sent.** Don't convert it to a number and back.
- **Build the message as bytes.** `Buffer.concat` / `bytes +` avoids encoding surprises with non-ASCII bodies.
- **Constant-time compare.** Node: check the format and length, then `crypto.timingSafeEqual`. Python: `hmac.compare_digest` on bytes.
- **The secret is per endpoint** and shown only once. Regenerating it invalidates the old one immediately.
- **Header names are case-insensitive.** Node and Starlette lowercase them: read `x-rootly-signature`.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong secret (from another endpoint, or regenerated since), or the body was parsed before verifying |
| Only some requests fail | Body re-serialized (non-ASCII characters, key order, whitespace) or a proxy rewrote it |
| Works locally, fails behind a proxy | The proxy changed the body or stripped `X-Rootly-Signature` |
| Fails only on retries or replays | A timestamp window is enabled; raise `ROOTLY_WEBHOOK_TOLERANCE_SECONDS` or unset it |

To check by hand, recompute with `openssl`:

```bash
printf '%s%s' "$T" "$BODY" | openssl dgst -sha256 -hmac "$ROOTLY_WEBHOOK_SECRET" -hex
```

The output must equal the `v1` value.

Source: [Rootly Outgoing Webhooks - Verifying Webhook Signatures](https://docs.rootly.com/configuration/webhooks#verifying-webhook-signatures)
