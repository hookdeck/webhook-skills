# How to Verify Mixmax Webhook Signatures

## How Does Mixmax Sign Webhooks?

Mixmax signs every delivery from a webhook that has a signing secret. Three headers come with each signed delivery:

| Header | Value |
|--------|-------|
| `X-Mixmax-Webhook-Id` | A new UUID for every delivery attempt, including retries |
| `X-Mixmax-Timestamp` | When this attempt was signed, in Unix **seconds** |
| `X-Mixmax-Signature` | `v1,` followed by the standard padded base64 signature |

```
key       = base64-decode( secret without the "whsec_" prefix )
signature = "v1," + base64( HMAC-SHA256( key, "<X-Mixmax-Webhook-Id>.<X-Mixmax-Timestamp>.<raw body>" ) )
```

- The signed message is the webhook ID, a `.`, the timestamp, a `.`, then the **raw body bytes**.
- The HMAC key is the **base64-decoded** part of the secret after `whsec_`, not the secret string itself.
- The digest is 32 bytes, so the value after `v1,` is always 44 characters of padded standard base64.

Source: [Verifying webhooks](https://developer.mixmax.com/reference/verifying-webhooks).

## Implementation

Mixmax does not ship an SDK verify function, so verify manually. Build the message as bytes: the header values exactly as received, `.` separators, and the body bytes untouched.

### Node.js

```javascript
const crypto = require('crypto');
const SIG_RE = /^v1,[A-Za-z0-9+/]{43}=$/;

function verifyMixmaxSignature(rawBody, webhookId, timestamp, signature, secret) {
  if (!webhookId || !timestamp || !signature || !SIG_RE.test(signature) || !secret) return false;
  const encoded = secret.trim().replace(/^whsec_/, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return false;
  const key = Buffer.from(encoded, 'base64');
  const message = Buffer.concat([Buffer.from(`${webhookId}.${timestamp}.`, 'latin1'), rawBody]);
  const expected = crypto.createHmac('sha256', key).update(message).digest('base64');
  const a = Buffer.from(signature.slice(3), 'latin1');
  const b = Buffer.from(expected, 'latin1');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

### Python

```python
import base64, binascii, hashlib, hmac, re
SIG_RE = re.compile(r"v1,[A-Za-z0-9+/]{43}=")

def verify_mixmax_signature(raw_body, webhook_id, timestamp, signature, secret):
    if not webhook_id or not timestamp or not signature or not secret or not SIG_RE.fullmatch(signature):
        return False
    try:
        key = base64.b64decode(secret.strip().removeprefix("whsec_"), validate=True)
    except (binascii.Error, ValueError):
        return False
    message = webhook_id.encode("latin-1") + b"." + timestamp.encode("latin-1") + b"." + raw_body
    expected = base64.b64encode(hmac.new(key, message, hashlib.sha256).digest())
    return hmac.compare_digest(expected, signature[3:].encode("ascii"))
```

The examples split the key handling into a `signingKey` / `signing_key` helper and reject an empty key.

## Test Vector

Mixmax publishes a test vector. Skip the timestamp check when you use it. Every example runs it as a test.

- Secret: `whsec_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=` (a placeholder, not a real secret)
- `X-Mixmax-Webhook-Id`: `00000000-0000-4000-8000-000000000000`
- `X-Mixmax-Timestamp`: `1791468381`
- Raw body (one line, no trailing newline):

```json
{"eventName":"call:recording-available","eventId":"65f000000000000000000001:recording-available","callId":"65f000000000000000000001","userId":"65f000000000000000000002","workspaceId":"65f000000000000000000003","recordingStartedAt":"2026-10-08T14:03:11.000Z","recordingDurationSeconds":184,"occurredAt":"2026-10-08T14:06:20.412Z","recordingUrl":"https://api.mixmax.com/v1/calls/65f000000000000000000001/recording"}
```

- Expected `X-Mixmax-Signature`: `v1,97yqJFN2Tx0WlGgkygjuwQaZHhjsIy1E+eP6ejjShHk=`

## Should I Check the Timestamp?

Mixmax's docs recommend rejecting a delivery whose `X-Mixmax-Timestamp` is more than 5 minutes from your clock. Mixmax's own retries re-sign with a new webhook ID and a fresh timestamp, so that window is safe when Mixmax posts straight to you.

**The examples do not check the timestamp by default.** Hookdeck retries and replays resend the original headers and timestamp, so a fixed window would reject legitimate deliveries that pass through Hookdeck. To opt in, set `MIXMAX_WEBHOOK_TOLERANCE_SECONDS` (unset or `0` = off; `300` matches Mixmax's recommendation). The check runs after the signature: the timestamp must be digits only and `|now - timestamp| <= tolerance` seconds, otherwise `401`.

For stricter replay protection, remember each accepted `X-Mixmax-Webhook-Id` until its timestamp falls outside your window. Don't use it to deduplicate events: Mixmax retries get new IDs. Deduplicate on `eventId` (`call:recording-available`) or `callId` + `eventName` (`call:started`, `call:completed`).

## Common Gotchas

- **Raw body.** Express: `express.raw({ type: '*/*' })` (an action can set a custom `Content-Type`). Next.js: `Buffer.from(await request.arrayBuffer())`. FastAPI: `await request.body()`. Parse JSON only after verification.
- **Decode the secret.** Using the `whsec_...` string (or the part after `whsec_`) as UTF-8 key bytes gives a different signature. Strip `whsec_`, then base64-decode.
- **Strip `v1,` before comparing**, and require it: a value without the prefix is malformed.
- **Use the header values exactly.** Don't trim, parse or re-format `X-Mixmax-Webhook-Id` or `X-Mixmax-Timestamp`.
- **Don't decode unvalidated base64.** Node's `Buffer.from(sig, 'base64')` silently skips invalid characters. Check the format first, then compare in constant time.
- **Seconds, not milliseconds.** `X-Mixmax-Timestamp` is Unix seconds.
- **Unsigned webhooks.** Webhook actions created before Mixmax began signing have no secret and are sent without the `X-Mixmax-*` headers. The examples reject them with `401`. Rotate the secret to start signing.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Secret used as UTF-8 instead of base64-decoded, wrong secret, or body parsed before verifying |
| `X-Mixmax-*` headers missing | The action has no signing secret yet; rotate it |
| Fails right after rotating | Receiver still has the old secret; rotation switches immediately |
| Fails for some payloads only | Body re-serialized or decoded as text before hashing |
| Tolerance rejects retries | Tolerance enabled while Hookdeck retries or replays with the original timestamp |
