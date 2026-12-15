# How to Verify DocuSeal Webhook Signatures

## How Does DocuSeal Sign Webhooks?

Every request is signed with HMAC-SHA256 and carries:

```
X-Docuseal-Signature: 1727185716.9e7b2f6c...0d41
```

- Format: `<timestamp>.<signature>`. Split on the **first** `.`
- Timestamp: Unix seconds, digits only
- Algorithm: HMAC-SHA256, lowercase hex (64 characters)
- Signed content: `<timestamp>.<raw body>`
- Key: the **whole** signing secret from the HMAC tab, `whsec_` prefix included, as UTF-8 bytes. Don't strip the prefix and don't base64-decode the rest (DocuSeal's own Node sample passes the secret straight to `createHmac`)

DocuSeal's sample rejects requests whose timestamp is more than **5 minutes** (300 seconds) from now. DocuSeal's open-source sender (`lib/send_webhook_request.rb`) signs every attempt with a fresh timestamp, so DocuSeal's own retries pass such a check. The examples make the window opt-in: set `DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS` to a positive number of seconds (for example `300`) to enable it; unset or `0` (the default) means no window. Behind Hookdeck, retries and replays resend the original timestamp, so leave the window off (or wide) there.

## Implementation

There is no DocuSeal verification SDK; the docs show plain Node.js `crypto`.

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

// toleranceSeconds: 0 = no timestamp window (the default); DocuSeal's sample uses 300
function verifyDocusealSignature(rawBody, header, secret, toleranceSeconds = 0) {
  const match = typeof header === 'string' && /^(\d+)\.([0-9a-f]{64})$/.exec(header);
  if (!match) return false;
  const [, timestamp, signature] = match;
  const expected = Buffer.from(
    crypto.createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex')
  );
  const received = Buffer.from(signature);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) return false;
  return toleranceSeconds <= 0 || Math.abs(Date.now() / 1000 - Number(timestamp)) <= toleranceSeconds;
}
```

### Python (FastAPI)

```python
import hashlib, hmac, re, time

# tolerance_seconds: 0 = no timestamp window (the default); DocuSeal's sample uses 300
def verify_docuseal_signature(raw_body: bytes, header: str | None, secret: str, tolerance_seconds: int = 0) -> bool:
    match = re.fullmatch(r"(\d+)\.([0-9a-f]{64})", header or "", re.ASCII)
    if not match:
        return False
    timestamp, signature = match.groups()
    signed = timestamp.encode() + b"." + raw_body
    expected = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(signature.encode(), expected.encode()):
        return False
    return tolerance_seconds <= 0 or abs(time.time() - int(timestamp)) <= tolerance_seconds
```

## The Custom Header Alternative

Under **Security > Secret** you can make DocuSeal send a static header (your own key and value) with every request. It proves only that the sender knows the value, and the value never changes between requests. Prefer the HMAC signature; if you use the static header too, compare it in constant time. In DocuSeal's open-source sender, a custom header named `X-Docuseal-Signature` replaces the HMAC signature, so pick another name.

## Common Gotchas

- **Keep the `whsec_` prefix.** The whole string is the key
- **Use the raw bytes.** DocuSeal's docs: "Always verify against the exact bytes received on the wire." Never re-serialise JSON
- **Validate the header before using it.** Digits-only timestamp, exactly 64 lowercase hex characters
- **Check the timestamp after the HMAC** (if you enable a window). It's signed, so once the HMAC matches you can trust it
- **Respond 401** to missing, malformed or mismatched signatures (and to stale ones, if you enable a window). A 4xx is retried by DocuSeal like a 5xx, so a misconfigured secret shows up as repeated deliveries

## How Does Hookdeck Verify DocuSeal Webhooks?

Hookdeck's **DocuSeal** source type checks `X-Docuseal-Signature` (`<timestamp>.<hex>` over `<timestamp>.<body>`) with the whole `whsec_` secret you paste into the source. Verification on the source is optional. Hookdeck applies no timestamp window; the timestamp is only part of the signed content. Hookdeck retries and replays resend the original timestamp, so leave `DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS` unset (or wide) on an endpoint behind Hookdeck and dedupe on `event_type` + `data.id` + `timestamp` instead.

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | `whsec_` prefix stripped, secret base64-decoded, or the secret of another webhook |
| Fails only for some requests | Body parsed or re-serialised before verifying |
| Fails with "timestamp outside the tolerance window" | You set `DOCUSEAL_WEBHOOK_TOLERANCE_SECONDS` and the server clock drifts (sync with NTP), or a Hookdeck retry/replay carries the original timestamp (leave the window off behind Hookdeck) |
| Header missing | A custom secret header named `X-Docuseal-Signature` replaced the HMAC |
| `timingSafeEqual` throws | Compared buffers of different lengths: validate the format first |
