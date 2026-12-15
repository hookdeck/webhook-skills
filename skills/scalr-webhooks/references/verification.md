# How to Verify Scalr Webhook Signatures

## How Does Scalr Sign Webhooks?

Every delivery carries two headers that matter:

| Header | Value |
|--------|-------|
| `X-Signature` | Lowercase hex HMAC-SHA256 (64 characters, no prefix) |
| `Date` | The HTTP date the request was sent, e.g. `Tue, 14 Nov 2023 22:13:20 GMT` |

```
X-Signature = hex( HMAC-SHA256( key = webhook secret key (UTF-8),
                                msg = raw body bytes + Date header value ) )
```

- The **raw body comes first**, then the `Date` header value, with **no separator**. This is the reverse of the usual `timestamp.body` order.
- The key is the **secret key you set on the webhook**, used as-is (UTF-8, not decoded).
- Use the `Date` header string exactly as received: don't parse, re-format or trim it before hashing.
- A request without `Date` cannot be verified: reject it.

This matches Scalr's sample server in the [webhook docs](https://docs.scalr.io/docs/webhooks):

```python
expected_signature = hmac.new(
   SCALR_SIGNING_KEY.encode(), request.data + date.encode(), hashlib.sha256
).hexdigest()
```

## Implementation

Scalr has no SDK for webhook verification, so verify manually. Build the message as bytes: the raw body untouched, then the `Date` header.

### Node.js

```javascript
const crypto = require('crypto');
const SIG_RE = /^[0-9a-f]{64}$/;

function verifyScalrSignature(rawBody, signature, date, secret) { // rawBody: Buffer
  if (!signature || !date || !secret || !SIG_RE.test(signature)) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([rawBody, Buffer.from(date, 'latin1')]))
    .digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(signature, 'latin1'), Buffer.from(expected, 'latin1'));
  } catch {
    return false;
  }
}
```

### Python

```python
import hashlib, hmac, re
SIG_RE = re.compile(r"[0-9a-f]{64}")

def verify_scalr_signature(raw_body: bytes, signature, date, secret) -> bool:
    if not signature or not date or not secret or not SIG_RE.fullmatch(signature):
        return False
    expected = hmac.new(secret.encode(), raw_body + date.encode("latin-1"), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected.encode("ascii"), signature.encode("ascii"))
```

Respond `401` for a missing or empty `X-Signature` or `Date`, a malformed signature, or a mismatch. (Scalr's sample returns `403`; any 4xx tells Scalr the delivery was rejected.)

## Should I Check the Date Header's Age?

Scalr's sample also rejects requests whose `Date` is 300 seconds old or more. The examples here **do not** do that by default: Hookdeck retries and replays resend the original headers, including `Date`, so a fixed window would reject legitimate deliveries.

To opt in, set `SCALR_WEBHOOK_TOLERANCE_SECONDS` (unset or `0` = off). The check runs after the signature is verified: `Date` must be an RFC 7231 IMF-fixdate (`Tue, 14 Nov 2023 22:13:20 GMT`), and `|now - Date| <= tolerance`, otherwise `401`. Make handlers idempotent either way; a window alone still allows replays inside it.

## Common Gotchas

- **Raw body.** Express: `express.raw({ type: '*/*' })` so any content type is read as bytes. Next.js: `Buffer.from(await request.arrayBuffer())`. FastAPI: `await request.body()`. Parse JSON only after verification, and never `JSON.parse`/`JSON.stringify` before verifying.
- **Order.** `body + Date`, not `Date + body`, and no `.` or newline between them.
- **Date header.** Some proxies or frameworks rewrite or drop `Date`. Use the value from the incoming request, not one you generate.
- **Validate the format first.** Check for 64 lowercase hex characters before comparing, so malformed values (prefixes, wrong length) fail cleanly.
- **Constant-time compare.** Scalr's sample uses `!=`; use `crypto.timingSafeEqual` (after a length check) or `hmac.compare_digest` instead.
- **Secret.** It's the secret key you typed on the webhook. If you rotate it in Scalr, update `SCALR_WEBHOOK_SECRET` (and Hookdeck) at the same time.

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong secret, body parsed before verifying, or `Date` placed before the body |
| Fails for some payloads only | Body re-serialized or decoded as text |
| Fails only behind a proxy | Proxy altered the body or replaced/dropped the `Date` header |
| Tolerance rejects retries | Tolerance enabled; retries keep the original `Date` |
