# How to Verify Ghost Webhook Signatures

## How Does Ghost Sign Webhooks?

When the webhook has a secret, every delivery carries:

```
X-Ghost-Signature: sha256=3a1f...64 hex chars..., t=1734300000000
```

- Algorithm: HMAC-SHA256
- Key: the webhook's **secret** as UTF-8 bytes
- Signed content: the **raw request body** immediately followed by the timestamp digits, with no separator: `body + "1734300000000"`
- Encoding: lowercase hex, 64 characters
- Header layout: `sha256=<hex>`, a comma and a space, then `t=<epoch milliseconds>`

Ghost's documentation doesn't describe the signature. The scheme above comes from Ghost's source, [`webhook-trigger.js`](https://github.com/TryGhost/Ghost/blob/main/ghost/core/server/services/webhooks/webhook-trigger.js):

```javascript
headers['X-Ghost-Signature'] =
  `sha256=${crypto.createHmac('sha256', secret).update(`${reqPayload}${ts}`).digest('hex')}, t=${ts}`;
```

The timestamp is signed, so changing it breaks the signature. Ghost doesn't define a replay window; if you want one, compare `t` (milliseconds) with your clock after the signature checks out, with enough slack for clock skew.

## Implementation

Ghost has no verification SDK. Use the standard library.

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

function verifyGhostSignature(rawBody, header, secret) {
  const match = typeof header === 'string' && /^sha256=([0-9a-f]{64}), t=(\d+)$/.exec(header);
  if (!match) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(rawBody).update(match[2]).digest('hex'));
  const received = Buffer.from(match[1]);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
```

### Python (FastAPI)

```python
import hashlib, hmac, re

def verify_ghost_signature(raw_body: bytes, header: str | None, secret: str) -> bool:
    match = re.fullmatch(r"sha256=([0-9a-f]{64}), t=([0-9]+)", header or "", re.ASCII)
    if not match:
        return False
    expected = hmac.new(secret.encode(), raw_body + match.group(2).encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(match.group(1).encode(), expected.encode())
```

## Common Gotchas

- **No secret, no header.** A missing `X-Ghost-Signature` usually means the webhook has no secret
- **Append the timestamp directly.** No `.` or `:` between body and timestamp, and the timestamp goes *after* the body
- **Use the raw bytes.** Parse JSON only after verifying; never re-serialise
- **Validate the format first.** 64 lowercase hex characters and a digits-only timestamp; the space after the comma is always there
- **The event name may not be in the body.** Before Ghost 6.45 it isn't; see the `?event=` approach in `overview.md`. The query string is outside the signature, so prefer the body's `event` when present
- **Respond 401** for a missing, malformed or mismatched signature; 500 if your own secret isn't configured

## How Does Hookdeck Verify Ghost Webhooks?

Hookdeck's **Ghost** source type checks the same HMAC (body plus timestamp) with the secret you paste into the source. It applies no timestamp window. Verification there is optional; your endpoint can rely on it or keep verifying as above.

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Header missing | The webhook has no secret |
| Every request fails | Secret differs between Ghost and your env, or the timestamp was joined with a separator |
| Fails only for some posts | Body re-encoded (non-ASCII titles) or parsed before verifying |
| `timingSafeEqual` throws | Buffers of different lengths: check the format first |
