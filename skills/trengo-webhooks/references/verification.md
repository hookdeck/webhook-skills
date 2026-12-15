# How to Verify Trengo Webhook Signatures

## How Does Trengo Sign Webhooks?

Every webhook carries a `Trengo-Signature` header:

```
Trengo-Signature: 1569508124;1298b36aefaeb7e0e93073744b954266515b69304b3dfe044cbf7203525061f4
```

- Format: `<timestamp>;<hash>`, split on `;`
- Timestamp: Unix seconds, digits only
- Hash: lowercase hex SHA-256 HMAC (64 characters)
- Signed content: the timestamp, a `.`, and the **raw request body**: `<timestamp>.<body>`
- Key: your webhook's **signing secret** as UTF-8 text

Note the two different separators: `;` in the header, `.` in the signed content.

## Form-Encoded Bodies

Trengo posts `application/x-www-form-urlencoded` bodies. Its own example keeps the raw bytes (`express.urlencoded({ verify: (req, res, buf) => { req.rawBody = buf } })`) and signs those. So:

1. Read the raw bytes (`express.raw({ type: '*/*' })`, `request.arrayBuffer()`, `await request.body()`)
2. Verify the signature over those bytes
3. Only then parse by `Content-Type`: `URLSearchParams` / `parse_qsl` for form data, `JSON.parse` for JSON

Never rebuild the form string from parsed fields: encoding differences (`+` vs `%20`, field order) break the signature.

## Implementation

Trengo has no verification SDK; its docs show PHP (`hash_hmac`) and JavaScript (`crypto-js`).

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

function verifyTrengoSignature(rawBody, header, signingSecret) {
  const match = typeof header === 'string' && /^(\d+);([0-9a-f]{64})$/.exec(header);
  if (!match) return false;
  const [, timestamp, signature] = match;
  const expected = Buffer.from(
    crypto.createHmac('sha256', signingSecret).update(`${timestamp}.`).update(rawBody).digest('hex')
  );
  const received = Buffer.from(signature);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
```

Trengo's sample compares with `===`; use `crypto.timingSafeEqual` instead.

### Python (FastAPI)

```python
import hashlib, hmac, re

def verify_trengo_signature(raw_body: bytes, header: str | None, signing_secret: str) -> bool:
    match = re.fullmatch(r"(\d+);([0-9a-f]{64})", header or "", re.ASCII)
    if not match:
        return False
    timestamp, signature = match.groups()
    signed = timestamp.encode() + b"." + raw_body
    expected = hmac.new(signing_secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()
    return hmac.compare_digest(signature.encode(), expected.encode())
```

## What About the Timestamp?

The timestamp is signed, but Trengo's docs give no tolerance and don't say whether retries are re-signed. The examples don't reject old timestamps. If you add a window, log rejected timestamps first to make sure genuine deliveries aren't dropped.

## Common Gotchas

- **`.` in the signed content, `;` in the header**
- **Verify before parsing.** A body parser that consumes the stream (e.g. `express.urlencoded()` without `verify`) leaves nothing to verify
- **The type isn't in the body** for most webhooks; route by URL
- **Respond 401** for a missing, malformed or mismatched signature

## How Does Hookdeck Verify Trengo Webhooks?

Hookdeck's **Trengo** source type checks `Trengo-Signature` (`<timestamp>;<hex>` over `<timestamp>.<body>`) with the signing secret you paste into the source. Verification on the source is optional, and Hookdeck applies no timestamp window (the timestamp is only part of the signed content). If you route by `?type=`, add it to the Hookdeck source URL you give Trengo for each webhook; the query string isn't signed.

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong secret (another webhook's), or `;` used in the signed content instead of `.` |
| Fails only for some requests | Form body re-encoded from parsed fields instead of the raw bytes |
| Fails for messages with accents or emoji | Body decoded with another charset before hashing: hash the bytes |
| `req.rawBody` is undefined | The body parser didn't run for this content type, or ran without `verify` |
