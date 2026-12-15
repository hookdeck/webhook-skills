# How to Verify Finch Webhook Signatures

## How Does Finch Sign Webhooks?

Every webhook carries three headers:

| Header | Value |
|--------|-------|
| `Finch-Event-Id` | Unique event ID, e.g. `msg_2SFMDibF3lmRw8DzX4t1JjiEZQl` (also your idempotency key) |
| `Finch-Timestamp` | Unix timestamp in **seconds** |
| `Finch-Signature` | Space-separated list of `<version>,<base64>` entries, e.g. `v1,8rFENj/...=` |

```
key       = base64decode(webhook_secret)          # strip an optional whsec_ prefix first
message   = Finch-Event-Id + "." + Finch-Timestamp + "." + raw body bytes
signature = base64( HMAC-SHA256(key, message) )   # standard, padded base64 (44 chars)
```

- The key is the **base64-decoded** webhook secret, not its UTF-8 text.
- Use the header values exactly as received (no trimming or re-formatting) and the raw body bytes as received.
- `Finch-Signature` can hold several entries while a secret is being rotated (and may include other versions, such as `v2,...`). Accept the webhook if **any `v1` entry** matches; ignore other versions.

This is the Standard Webhooks (Svix) scheme with `Finch-*` header names.

## Should I Use the Finch SDK to Verify Webhooks?

Both official SDKs ship a verify helper:

```javascript
// npm install @tryfinch/finch-api
import Finch from '@tryfinch/finch-api';
const finch = new Finch(); // reads FINCH_WEBHOOK_SECRET by default
const event = finch.webhooks.unwrap(rawBodyString, req.headers, process.env.FINCH_WEBHOOK_SECRET);
// or finch.webhooks.verifySignature(rawBodyString, headers, secret) — throws on failure
```

```python
# pip install finch-api
from finch import Finch
client = Finch()  # reads FINCH_WEBHOOK_SECRET by default
event = client.webhooks.unwrap(raw_body, request.headers, secret=os.environ["FINCH_WEBHOOK_SECRET"])
```

**Caveat:** both SDKs (checked in `@tryfinch/finch-api` 10.9.2 and `finch-api` 2.10.0) always reject timestamps more than **5 minutes** from now, with no option to turn that off. Hookdeck retries and replays resend the original `Finch-Timestamp`, so behind Hookdeck the SDK rejects legitimate deliveries that arrive more than 5 minutes after Finch signed them. The Node SDK also requires the body as a string and a secret with no `whsec_` prefix.

The examples therefore verify manually (below), with the timestamp check off by default. Use the SDK only if Finch delivers directly to your endpoint and you want the fixed 5-minute window. The Express example's tests cross-check the manual verifier against the Node SDK.

## Manual Verification

### Node.js

```javascript
const crypto = require('crypto');
const SIG_RE = /^[A-Za-z0-9+/]{43}=$/;

function verifyFinchSignature(rawBody, eventId, timestamp, signatureHeader, secret) {
  if (!eventId || !timestamp || !signatureHeader || !secret) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64'); // validate base64 first in real code
  const expected = Buffer.from(crypto.createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(`${eventId}.${timestamp}.`, 'latin1'), rawBody]))
    .digest('base64'));
  return signatureHeader.split(' ').some((entry) => {
    if (!entry.startsWith('v1,')) return false; // skip other versions
    const sig = entry.slice(3);
    if (!SIG_RE.test(sig)) return false;
    const candidate = Buffer.from(sig);
    return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
  });
}
```

### Python

```python
import base64, binascii, hashlib, hmac, re
SIG_RE = re.compile(r"[A-Za-z0-9+/]{43}=")

def verify_finch_signature(raw_body, event_id, timestamp, signature_header, secret):
    if not event_id or not timestamp or not signature_header or not secret:
        return False
    try:
        key = base64.b64decode(secret.removeprefix("whsec_"), validate=True)
    except (binascii.Error, ValueError):
        return False
    message = event_id.encode("latin-1") + b"." + timestamp.encode("latin-1") + b"." + raw_body
    expected = base64.b64encode(hmac.new(key, message, hashlib.sha256).digest())
    for entry in signature_header.split(" "):
        version, _, sig = entry.partition(",")
        if version == "v1" and SIG_RE.fullmatch(sig) and hmac.compare_digest(sig.encode(), expected):
            return True
    return False
```

The example handlers add base64 validation of the secret and return `401` for a missing or empty header, a malformed value or a mismatch.

## Test Vector

From Finch's SDK test suite (`finch-api-node`, `tests/api-resources/webhooks.test.ts`); every example tests it:

| Input | Value |
|-------|-------|
| Secret | `5WbX5kEWLlfzsGNjH64I8lOOqUB6e8FH` |
| `Finch-Event-Id` | `msg_2Lh9KRb0pzN4LePd3XiA4v12Axj` |
| `Finch-Timestamp` | `1676312382` |
| Body | `{"company_id":"720be419-0293-4d32-a707-32179b0827ab"}` |
| `Finch-Signature` | `v1,m7y0TV2C+hlHxU42wCieApTSTaA8/047OAplBqxIV/s=` |

## Optional Timestamp Tolerance

Finch's docs recommend rejecting timestamps more than five minutes old. The examples **do not** do this by default, because Hookdeck retries and replays resend the original headers and timestamp, and a fixed window would reject legitimate deliveries.

To opt in, set `FINCH_WEBHOOK_TOLERANCE_SECONDS` (unset or `0` = off; `300` matches Finch's recommendation). The check runs after the signature is verified: the timestamp must be digits only and `|now - timestamp| <= tolerance` (seconds), otherwise `401`. Use `Finch-Event-Id` for idempotency either way.

## Common Gotchas

- **Raw body.** Express: `express.raw({ type: '*/*' })`. Next.js: `Buffer.from(await request.arrayBuffer())`. FastAPI: `await request.body()`. Never `JSON.parse`/`JSON.stringify` before verifying.
- **Secret not decoded.** HMAC with the secret's text instead of its base64-decoded bytes fails every time.
- **Only checking the first entry.** During a rotation the matching signature may be the second `v1` entry.
- **Comparing the whole header.** Strip the `v1,` prefix from each entry and compare only the base64 part.
- **Decoding unvalidated base64.** Node's `Buffer.from(x, 'base64')` silently drops invalid characters; check the format first and compare the base64 strings in constant time.
- **Milliseconds vs seconds.** `Finch-Timestamp` is in seconds.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong secret (each webhook has its own, shown once), secret used as text instead of base64-decoded, or body parsed before verifying |
| Fails for some payloads only | Body re-serialized or decoded/re-encoded |
| Fails only during a secret rotation | Code checks only the first `v1` entry |
| Old deliveries fail with the SDK | SDK's fixed 5-minute window; use manual verification with tolerance off |
| Tolerance rejects retries | `FINCH_WEBHOOK_TOLERANCE_SECONDS` set; retries keep the original timestamp |
