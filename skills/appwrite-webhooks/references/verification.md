# How to Verify Appwrite Webhook Signatures

## How Does Appwrite Sign Webhooks?

Appwrite Cloud and self-hosted 2.8+ send three headers for verification:

```
X-Appwrite-Webhook-Delivery-Id: 5d41402abc4b2a76b9719d911017c592
X-Appwrite-Webhook-Timestamp: 1765792800
X-Appwrite-Webhook-Signature-256: sha256=4f0e...(64 lowercase hex characters)
```

- Algorithm: HMAC-SHA256
- Key: the webhook's **signature key**, as UTF-8 bytes
- Signed content: `<delivery id>` + `.` + `<timestamp>` + `.` + `<raw request body>`, with no spaces
- Encoding: lowercase hex, prefixed with `sha256=`

Appwrite's docs say to reject a timestamp more than **5 minutes** (300 seconds) from your clock. Each Appwrite retry is signed with a fresh timestamp, so such a window doesn't limit Appwrite's own retries; dedupe on the delivery ID, which is signed and stable. The examples make the window opt-in: set `APPWRITE_WEBHOOK_TOLERANCE_SECONDS` to a positive number of seconds (for example `300`) to enable it; unset or `0` (the default) means no window. Behind Hookdeck, retries and replays resend the original timestamp, so leave the window off (or wide) there.

## Implementation

Appwrite's server SDKs manage webhooks but don't include a verification helper, so verify with the standard library.

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

// toleranceSeconds: 0 = no timestamp window (the default); Appwrite recommends 300
function verifyAppwrite(rawBody, deliveryId, timestamp, signature, secret, toleranceSeconds = 0) {
  if (typeof signature !== 'string' || !/^sha256=[0-9a-f]{64}$/.test(signature)) return false;
  if (typeof deliveryId !== 'string' || !/^[A-Za-z0-9_-]{1,255}$/.test(deliveryId)) return false;
  if (typeof timestamp !== 'string' || !/^\d{1,12}$/.test(timestamp)) return false;
  const digest = crypto.createHmac('sha256', secret)
    .update(`${deliveryId}.${timestamp}.`).update(rawBody).digest('hex');
  const expected = Buffer.from(`sha256=${digest}`);
  const received = Buffer.from(signature);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) return false;
  return toleranceSeconds <= 0 || Math.abs(Date.now() / 1000 - Number(timestamp)) <= toleranceSeconds;
}
```

`rawBody` is a `Buffer` of the bytes as received: `express.raw({ type: '*/*' })` in Express, `Buffer.from(await request.arrayBuffer())` in Next.js.

### Python (FastAPI)

```python
import hashlib, hmac, re, time

# tolerance: 0 = no timestamp window (the default); Appwrite recommends 300
def verify_appwrite(raw_body: bytes, delivery_id, timestamp, signature, secret: str, tolerance: int = 0) -> bool:
    if not signature or not re.fullmatch(r"sha256=[0-9a-f]{64}", signature, re.ASCII):
        return False
    if not delivery_id or not re.fullmatch(r"[A-Za-z0-9_-]{1,255}", delivery_id, re.ASCII):
        return False
    if not timestamp or not re.fullmatch(r"[0-9]{1,12}", timestamp, re.ASCII):
        return False
    signed = f"{delivery_id}.{timestamp}.".encode("ascii") + raw_body
    digest = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(signature.encode("ascii"), f"sha256={digest}".encode("ascii")):
        return False
    return tolerance <= 0 or abs(time.time() - int(timestamp)) <= tolerance
```

`raw_body` comes from `await request.body()`.

## Common Gotchas

- **Verify the `-256` header.** `X-Appwrite-Webhook-Signature` (no suffix) is the deprecated base64 HMAC-SHA1 of the webhook URL + body. It is still sent for backward compatibility and is the only signature on self-hosted versions before 2.8
- **Use the raw bytes.** Never `JSON.parse`/`JSON.stringify` the body before verifying
- **Hex is lowercase and prefixed.** Compare the whole `sha256=<hex>` string; reject uppercase or unprefixed values instead of normalising them
- **Validate formats before use.** The timestamp must be digits only; the delivery ID has no dots (Appwrite sends a 32-character hex ID)
- **Unsigned headers are informational.** `X-Appwrite-Webhook-Events`, `-Id`, `-Name`, `-User-Id` and `-Project-Id` can be changed without breaking the signature: route on them, but don't authorise with them
- **Clock skew.** If you enable a timestamp window, a server clock that drifts by minutes fails it; keep NTP running
- **Respond 401** for a missing, malformed or mismatched signature (or a stale one, if you enable a window)

## How Does Hookdeck Verify Appwrite Webhooks?

Hookdeck's **Appwrite** source type verifies `X-Appwrite-Webhook-Signature-256` with the signature key you paste into the source. Hookdeck applies no timestamp window; the timestamp is only part of the signed content. When Hookdeck retries or you replay an event, the original headers (and timestamp) are resent, so if your endpoint behind Hookdeck also verifies, leave its timestamp window off (`APPWRITE_WEBHOOK_TOLERANCE_SECONDS` unset, the examples' default) or wide, and rely on the delivery ID for deduplication.

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| `X-Appwrite-Webhook-Signature-256` missing | Self-hosted Appwrite older than 2.8: upgrade |
| Every request fails | Wrong key (each webhook has its own), or the key was rotated |
| Fails only for some payloads | Body parsed or re-serialised before verifying |
| Valid signature, rejected as stale | You set `APPWRITE_WEBHOOK_TOLERANCE_SECONDS` and the server clock drifts, or a Hookdeck retry/replay carries the original timestamp (leave the window off behind Hookdeck) |
| `timingSafeEqual` throws | Buffers of different lengths compared: check the format first |
