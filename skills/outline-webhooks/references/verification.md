# How to Verify Outline Webhook Signatures

## How Does Outline Sign Webhooks?

When the webhook has a signing secret, every delivery carries one header:

```
Outline-Signature: t=1765800000000,s=fc5f0fcc5cdac8d89738df789b912a2ec6246f3c6f437b3f5b82bf24473e8ad6
```

| Part | Value |
|------|-------|
| `t` | Unix timestamp in **milliseconds** (`Date.now()` when signing) |
| `s` | Lowercase **hex** HMAC-SHA256 (64 characters) |

```
s = hex( HMAC-SHA256( key = signing secret (UTF-8, used as-is, "ol_whs_" prefix included),
                      msg = t + "." + raw body ) )
```

Outline signs `JSON.stringify(payload)` and sends that same string as the body, so the raw bytes you receive are exactly what was signed. This comes from Outline's source, [`WebhookSubscription.signature`](https://github.com/outline/outline/blob/main/server/models/WebhookSubscription.ts) and [`DeliverWebhookTask`](https://github.com/outline/outline/blob/main/plugins/webhooks/server/tasks/DeliverWebhookTask.ts), and matches the [webhooks guide](https://docs.getoutline.com/s/guide/doc/webhooks-gB7HYhS6yq).

If the webhook has **no** secret, Outline sends no `Outline-Signature` header at all. Treat a missing header as a failure (`401`), not as "unsigned and fine".

## Implementation

Outline ships no SDK for webhook verification, so verify manually. Build the signed message as bytes: `t` exactly as it appears in the header, a literal `.`, then the raw body bytes untouched.

### Node.js

```javascript
const crypto = require('crypto');
const SIGNATURE_RE = /^t=([0-9]+),s=([0-9a-fA-F]{64})$/;

function verifyOutlineSignature(rawBody, header, secret, toleranceSeconds = 0, now = Date.now()) {
  if (!secret) return { valid: false, error: 'Webhook secret not configured' };
  if (!header) return { valid: false, error: 'Missing Outline-Signature header' };
  const match = SIGNATURE_RE.exec(header);
  if (!match) return { valid: false, error: 'Malformed Outline-Signature header' };
  const [, timestamp, signature] = match;
  const expected = crypto.createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), rawBody]))
    .digest('hex');
  const a = Buffer.from(signature.toLowerCase(), 'latin1');
  const b = Buffer.from(expected, 'latin1');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { valid: false, error: 'Invalid signature' };
  if (toleranceSeconds > 0 && Math.abs(now - Number(timestamp)) > toleranceSeconds * 1000) {
    return { valid: false, error: 'Timestamp outside tolerance' };
  }
  return { valid: true };
}
```

### Python

```python
import hashlib, hmac, re, time

SIGNATURE_RE = re.compile(r"t=([0-9]+),s=([0-9a-fA-F]{64})")

def verify_outline_signature(raw_body, header, secret, tolerance_seconds=0, now_ms=None):
    if not secret:
        return False, "Webhook secret not configured"
    if not header:
        return False, "Missing Outline-Signature header"
    match = SIGNATURE_RE.fullmatch(header)
    if not match:
        return False, "Malformed Outline-Signature header"
    timestamp, signature = match.group(1), match.group(2)
    expected = hmac.new(secret.encode("utf-8"), timestamp.encode("ascii") + b"." + raw_body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(signature.lower().encode("ascii"), expected.encode("ascii")):
        return False, "Invalid signature"
    if tolerance_seconds and tolerance_seconds > 0:
        now_ms = time.time() * 1000 if now_ms is None else now_ms
        if abs(now_ms - int(timestamp)) > tolerance_seconds * 1000:
            return False, "Timestamp outside tolerance"
    return True, None
```

## Optional Timestamp Tolerance

By default the examples **do not** reject old timestamps. Hookdeck retries and replays resend the original headers and timestamp, so a fixed window would reject legitimate deliveries.

To opt in, set `OUTLINE_WEBHOOK_TOLERANCE_SECONDS` (unset or `0` = off). The check runs only after the signature has verified: `|now_ms - t| <= tolerance * 1000`, otherwise `401`. `t` is **milliseconds**, not seconds.

## Common Gotchas

- **Raw body.** Express: `express.raw({ type: '*/*' })`. Next.js: `Buffer.from(await request.arrayBuffer())`. FastAPI: `await request.body()`. Parse JSON only after verification; never `JSON.parse`/`JSON.stringify` (or `json.loads`/`json.dumps`) before verifying.
- **Separator.** The message is `t` + `.` + body. Leaving out the dot, or signing the body alone, fails every time.
- **Use the whole secret.** The `ol_whs_` prefix is part of the key; don't strip or decode it.
- **Milliseconds.** `t` is `Date.now()`. Seconds-based tolerance code will reject everything (or nothing).
- **Validate before decoding.** Check the header matches `t=<digits>,s=<64 hex>` first. Node's `Buffer.from(x, 'hex')` silently stops at invalid characters, so never decode an unvalidated value; compare the hex strings in constant time.
- **No secret, no header.** A webhook saved with an empty secret sends unsigned requests; set a secret in Outline.
- **Header name.** `Outline-Signature`; frameworks expose it lowercased (`outline-signature`).

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| `Missing Outline-Signature header` | The webhook has no signing secret in Outline |
| Every request fails with `Invalid signature` | Wrong secret, prefix stripped, or the body was parsed before verifying |
| Fails for some payloads only | Body re-serialized or decoded/re-encoded as text (non-ASCII characters) |
| `Timestamp outside tolerance` on retries | Tolerance enabled; retries and replays keep the original timestamp |
| Works locally, fails behind a proxy | Proxy rewrote the body or dropped the header |
