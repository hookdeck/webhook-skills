# Carbium Signature Verification

## How Does Carbium Sign Webhooks?

- Headers: `webhook-id`, `webhook-timestamp` (Unix seconds), `webhook-signature`
- Signed content: `{webhook-id}.{webhook-timestamp}.{raw body}`
- Algorithm: HMAC-SHA256, base64, written as `v1,<base64>`
- Key: the base64 text after `whsec_`, **decoded to bytes**
- During the day after a rotation: two `v1,` entries separated by a space. Accept either.

This is the [Standard Webhooks](https://www.standardwebhooks.com/) scheme.

## Implementation

### With Carbium's Packages

| Language | Package | Function |
|----------|---------|----------|
| Node.js 22.12+ | `@carbium/sdk` (npm) | `verifyWebhook` from `@carbium/sdk/webhooks` |
| Python 3.11+ | `carbium` (PyPI) | `verify_webhook` from `carbium.webhooks` |

Both take the raw body, the headers and the secret, and return the body as a list. They throw a `CarbiumError`
whose `reason` is one of `missing_header`, `bad_timestamp`, `stale`, `bad_secret`, `no_match` or `bad_json`.
Their timestamp window is 300 seconds unless you pass another `toleranceSeconds` / `tolerance_seconds`. An infinite
one (`Infinity`, `math.inf`) turns it off.

### By Hand, Node.js

```javascript
const crypto = require('crypto');

function verify(rawBody, headers, secret, toleranceSeconds = 0) {
  const id = headers['webhook-id'];
  const ts = headers['webhook-timestamp'];
  if (!id || !/^\d{1,12}$/.test(ts || '')) return false;
  if (toleranceSeconds > 0 && Math.abs(Date.now() / 1000 - Number(ts)) > toleranceSeconds) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const want = crypto.createHmac('sha256', key).update(`${id}.${ts}.`).update(rawBody).digest();
  // Two entries, split by a space, for one day after a rotation: either may match
  return String(headers['webhook-signature'] || '').split(' ').some((entry) => {
    const got = Buffer.from(entry.replace(/^v1,/, ''), 'base64');
    return entry.startsWith('v1,') && got.length === want.length && crypto.timingSafeEqual(got, want);
  });
}
```

### By Hand, Python

```python
import base64, hashlib, hmac, time

def verify(raw_body: bytes, headers, secret: str, tolerance: int = 0) -> bool:
    msg_id, ts = headers.get("webhook-id") or "", headers.get("webhook-timestamp") or ""
    # Cap the digits: a longer number overflows the float math below (a 500, not a 401)
    if not msg_id or not ts.isascii() or not ts.isdigit() or len(ts) > 12:
        return False
    if tolerance > 0 and abs(time.time() - int(ts)) > tolerance:
        return False
    key = base64.b64decode(secret.removeprefix("whsec_"))
    digest = hmac.new(key, f"{msg_id}.{ts}.".encode() + raw_body, hashlib.sha256).digest()
    expected = b"v1," + base64.b64encode(digest)
    # Compare bytes so a non-ASCII header returns False, not a TypeError
    return any(hmac.compare_digest(expected, entry.encode()) for entry in (headers.get("webhook-signature") or "").split(" "))
```

## Timestamp Window and Retries

Carbium advises refusing a `webhook-timestamp` more than 300 seconds off, against replay. Hookdeck retries and
replays resend the original timestamp, so behind Hookdeck that window rejects anything redelivered later.

The examples therefore skip the check by default. Set `CARBIUM_WEBHOOK_TOLERANCE_SECONDS` to a positive whole
number (`300`) to turn it on when Carbium delivers to your handler directly. Either way, dedupe on `webhook-id`.

## Common Gotchas

- **Raw body**: Express needs `express.raw({ type: '*/*' })`; Next.js uses `request.arrayBuffer()`; FastAPI uses
  `await request.body()`. Parsing and re-serializing changes the bytes and the signature fails.
- **Decode the secret**: the key is the decoded base64, not the `whsec_` string itself.
- **Two signatures**: split the header on a space. Comparing the whole header fails for a day after a rotation.
- **`signature` in the body** is the Solana transaction's signature. It has nothing to do with the webhook check.
- **Answer first**: a handler that works for more than 15 seconds before its 200 gets the same event again.

## Debugging Verification Failures

1. Check that the secret belongs to this webhook. Each webhook has its own.
2. Hash the raw bytes, before any JSON parser.
3. With a tolerance set, check the server's clock, and whether the delivery is a replay with its old timestamp.
4. Send a test and read its line in the delivery log.
