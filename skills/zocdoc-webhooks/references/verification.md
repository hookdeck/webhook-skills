# Zocdoc Signature Verification

## How Does Zocdoc Sign Webhooks?

Every webhook is signed with a shared key known only to Zocdoc and you. Two headers carry the signature:

| Header | Value |
|--------|-------|
| `webhook-timestamp` | Unix timestamp in **seconds** (e.g. `1686772989`) |
| `webhook-signature` | Version-prefixed signatures separated by **semicolons**: `v1:<base64>;v2:<base64>` |

```
key       = base64_decode(shared_key)
signature = base64( HMAC-SHA256( key, "<webhook-timestamp>.<raw body>" ) )
```

- The HMAC key is the **base64-decoded** shared key, not the key's text.
- The signed message is the `webhook-timestamp` header value, a `.`, then the raw body bytes, as UTF-8 bytes.
- Each entry in `webhook-signature` is `v<n>:<signature>`. Accept the request if **any** entry matches. Zocdoc's example shows the same signature under `v1` and `v2`.

Zocdoc's own example header:

```
v1:8KsUa1qDHGmJhK25hReYCRhOKkqxTYx7UC78f0FBkdA=;v2:8KsUa1qDHGmJhK25hReYCRhOKkqxTYx7UC78f0FBkdA=
```

This looks like Standard Webhooks but isn't: there is no `webhook-id`, the signed content is `timestamp.body` (no message ID), entries use `v1:` (colon) and are separated by `;` rather than spaces.

## Implementation

Zocdoc ships no SDK for webhook verification, so verify manually. Build the message as bytes and never re-serialize the body.

### Node.js

```javascript
const crypto = require('crypto');
const ENTRY_RE = /^v[0-9]+:([A-Za-z0-9+/]{43}=)$/;

// key = canonical-base64-decoded ZOCDOC_WEBHOOK_SECRET (see the examples' decodeZocdocKey)
function verifyZocdocSignature(rawBody, signatureHeader, timestamp, key) {
  if (!signatureHeader || !timestamp || !key || key.length === 0) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), rawBody]))
    .digest('base64'), 'latin1');
  let matched = false;
  for (const entry of signatureHeader.split(';')) {
    const m = ENTRY_RE.exec(entry);
    if (!m) continue;
    const candidate = Buffer.from(m[1], 'latin1');
    if (candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected)) matched = true;
  }
  return matched;
}
```

### Python

```python
import base64, hashlib, hmac, re
ENTRY_RE = re.compile(r"v[0-9]+:([A-Za-z0-9+/]{43}=)")

def verify_zocdoc_signature(raw_body, signature_header, timestamp, key):
    if not signature_header or not timestamp or not key:
        return False
    message = timestamp.encode("latin-1") + b"." + raw_body
    expected = base64.b64encode(hmac.new(key, message, hashlib.sha256).digest())
    matched = False
    for entry in signature_header.split(";"):
        m = ENTRY_RE.fullmatch(entry)
        if m and hmac.compare_digest(m.group(1).encode("ascii"), expected):
            matched = True
    return matched
```

### Decoding the shared key

Trim leading and trailing whitespace from `ZOCDOC_WEBHOOK_SECRET` (a pasted key often ends in a newline; Hookdeck trims it too), then decode it once, strictly: standard base64 alphabet, optional `=` padding, and it must re-encode to the same string. Node's `Buffer.from(s, 'base64')` silently skips invalid characters and Python's `b64decode` (without `validate=True`) does too, so a typo would otherwise become a different key with no error. The examples return `500` if the key is missing or not canonical.

## How Do I Get a Valid Sandbox Key?

Paste the base64 shared key the Zocdoc API team gave you. It must be canonical base64. Zocdoc's docs show an example sandbox key that isn't, so if you make your own sandbox key, generate one with `openssl rand -base64 32` instead of copying the example.

The docs' example `g9Y9hjTUk9KKH7ffBRbtRmJYo2OISsdMK4flbfDa3zR=` has non-zero padding bits in its last character (`R`), so strict decoders reject it.

## Optional Timestamp Tolerance

Zocdoc's docs suggest checking the timestamp is within about 5 minutes. The examples **do not** do this by default: Hookdeck retries and replays resend the original headers and timestamp, so a fixed window would reject legitimate deliveries.

To opt in, set `ZOCDOC_WEBHOOK_TOLERANCE_SECONDS` (unset or `0` = off; `300` matches Zocdoc's suggestion). The check runs after the signature is verified: the timestamp must be digits only and `|now - timestamp| <= tolerance` (seconds), otherwise `401`.

## Common Gotchas

- **Raw body.** Express: `express.raw({ type: '*/*' })`. Next.js: `Buffer.from(await request.arrayBuffer())`. FastAPI: `await request.body()`. Parse JSON only after verification. Zocdoc's step "convert the JSON payload to a string" means the body exactly as received; its Sandbox guide warns that a re-serialized body can differ in key order and null fields.
- **Decode the key.** Using the base64 text as the HMAC key is the most common cause of every request failing.
- **Semicolons and colons.** Split on `;`, then each entry is `v<n>:<sig>`. Don't split on spaces or commas, and don't trim header values.
- **Don't decode unvalidated base64 signatures.** Check each entry's format (44 characters, standard alphabet, `=` padded) and compare the base64 strings in constant time.
- **Seconds, not milliseconds**, for `webhook-timestamp`.
- **Status codes don't trigger retries.** Zocdoc retries only on connection failures and timeouts (5 seconds), so a `401` or `500` is not retried by Zocdoc. Hookdeck in front of your endpoint adds retries on error responses.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Key used as text instead of base64-decoded, wrong key, or body parsed before verifying |
| `500` before verification | `ZOCDOC_WEBHOOK_SECRET` missing or not canonical base64 (e.g. the docs' example key) |
| Fails for some payloads only | Body re-serialized or decoded as text |
| Header never parses | Splitting on spaces/commas, or expecting `v1=` instead of `v1:` |
| Tolerance rejects retries | Tolerance enabled; retries keep the original timestamp |
