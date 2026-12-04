# How to Verify Autodesk Flow Production Tracking Webhook Signatures

## How Does Flow Sign Webhooks?

From Autodesk's docs: "The token value is sent with the request as a header named X-SG-SIGNATURE. The signature is calculated using HMAC with SHA1 and the message signed is the JSON body of the request." The header format is `<algorithm>=<signature>`, and the algorithm is `sha1`:

```
x-sg-signature: sha1=32824e0ea4b3f1ae37ba8d67ec40042f3ff02f6c
```

| | |
|---|---|
| Header | `X-SG-SIGNATURE` (arrives as `x-sg-signature`; header names are case-insensitive) |
| Algorithm | HMAC-**SHA1** (not SHA-256) |
| Encoding | lowercase hex (40 characters), prefixed `sha1=` |
| Key | The webhook's **Secret Token**, as UTF-8 bytes, used as-is (no hex or base64 decoding) |
| Signed content | The raw request body bytes, exactly as received. No timestamp, delivery ID, method or path. |
| Standard Webhooks? | No |

Signing is optional: "Assigning a secret token to a webhook is optional. When provided, any request sent to the webhook URL will be signed using that token." Without a token there is **no header at all** and nothing else to authenticate with.

Set a Secret Token on the webhook in Flow Production Tracking (formerly ShotGrid) and paste it here. Without one, deliveries are unsigned and fail verification.

## Implementation

Autodesk publishes no webhook-verification SDK (the `shotgun_api3` Python package doesn't verify webhooks), so verification is manual in every framework.

### Node.js

```javascript
const crypto = require('crypto');
const SIGNATURE_FORMAT = /^sha1=([0-9a-fA-F]{40})$/;

function verifyAutodeskFlowSignature(rawBody, header, secret) {
  if (!header || !secret) return false;                  // fail closed
  const match = SIGNATURE_FORMAT.exec(header);
  if (!match) return false;                               // also rejects bare hex and sha256=
  const expected = crypto.createHmac('sha1', secret).update(rawBody).digest();
  const received = Buffer.from(match[1], 'hex');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
```

### Python

```python
import hashlib, hmac, re

def verify_autodesk_flow_signature(raw_body: bytes, header: str | None, secret: str | None) -> bool:
    if not header or not secret:
        return False
    match = re.fullmatch(r"sha1=([0-9a-fA-F]{40})", header)
    if not match:
        return False
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha1).digest()
    return hmac.compare_digest(bytes.fromhex(match.group(1)), expected)
```

### Reading the raw body

| Framework | Raw body |
|-----------|----------|
| Express | `express.raw({ type: 'application/json' })`. This matches Flow's `application/json; charset=utf-8`. Raise `limit` above the 100 KB default, since deliveries can reach 1 MB. |
| Next.js (App Router) | `Buffer.from(await request.arrayBuffer())`. `await request.text()` also works for valid UTF-8, but the bytes are the safer input. |
| FastAPI | `await request.body()` |

## About Autodesk's Own Sample

The docs' Python example is a Python 2 REPL transcript:

```python
'sha1=' + hmac.new(token, body, hashlib.sha1).hexdigest() == 'sha1=32824e0e...'
```

- On Python 3, `hmac.new` raises `TypeError` with `str` arguments. Encode the token (`token.encode()`) and pass the raw body **bytes**.
- It compares with `==`, which leaks timing. Use `hmac.compare_digest` / `crypto.timingSafeEqual`.
- The digest shown is illustrative. It is not the HMAC of the literal `'<json body>'` keyed with `'mytoken'`, so don't use it as a test vector.

## Common Gotchas

- **Compare the prefix too.** The header is `sha1=<hex>`. Comparing a bare hex digest with the full header value always fails. Validate the whole format, then compare the hex part.
- **SHA-1 is current and correct here.** An HMAC-SHA256 check never matches.
- **Hash the bytes, not re-serialised JSON.** An Autodesk engineer on the vendor forum: "All the bytes in the same order need to be used in the signing process. Some clients have had issues in the past with the body payload being parsed by a library or it's data being reordered ... Some have also encountered issues because of extra whitespace."
- **Fail closed.** Missing or empty header, malformed value, or no `AUTODESK_FLOW_WEBHOOK_SECRET` configured: return `401` and log. Don't skip verification and don't crash.
- **Headers aren't signed.** `x-sg-webhook-site-url`, `x-sg-delivery-id` and the others are only trustworthy after the body verifies, and never enough on their own.
- **No timestamp is signed**, so there is no replay window to check. Deduplicate on the delivery ID instead.

## Debugging Verification Failures

Work through these in order:

1. **Every delivery returns 401.** You're comparing a bare digest against `sha1=<hex>`, or computing SHA-256.
2. **Digest mismatch.** Something parsed and re-serialised the body (key order or whitespace changed). Make sure no JSON middleware runs before the handler.
3. **`TypeError` in Python.** `hmac.new` needs bytes: `.encode()` the token and use the raw body bytes.
4. **No `X-SG-SIGNATURE` header.** The webhook has no Secret Token. Set one. Don't fall back to accepting unsigned requests.
5. **Wrong secret.** Compare `AUTODESK_FLOW_WEBHOOK_SECRET` with the webhook's Secret Token, watching for stray whitespace. It is not your API key or PAT.
6. **`meta.new_value` / `old_value` missing.** Not a signature problem: the payload went over 1 MB and they were stripped. Look for `warning` and re-fetch via `event_log_entry_id`.
7. **An array where you expected one event, or the reverse.** "Deliver in Batched Format" was switched on or off. Normalise with `data.deliveries ?? [data]`.
8. **The webhook went Failed.** 100 failures in 24 h. Fix the endpoint, then re-enable it in the Webhooks page.
9. **Deliveries slowed to a trickle.** Site-wide response-time throttling. Return `200` immediately and process asynchronously.
10. **Thumbnail URL not usable.** The first `image` change has `meta.is_transient: true`. Wait for the `false` one.
11. **Occasional mismatches on attachment/URL-field events.** In 2021 a customer on the vendor forum reported verification failing only for a few attribute changes with long signed S3 URLs (`sg_uploaded_movie_mp4` / `sg_uploaded_movie_webm` on `Version`, `uploaded_config` on `PipelineConfiguration`), and staff suggested the header might sometimes be missing. No cause was published and it may no longer happen. If you see it, log the raw body length and whether the header was present, keep returning `401`, and investigate. Don't fail open, and don't retry-loop on a mismatch that persists.
