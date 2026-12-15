# How to Verify Anchor Webhook Signatures

## How Does Anchor Sign Webhooks?

Each delivery carries an `x-anchor-signature` header:

```
x-anchor-signature: NDlhNDE3NGQ1ODI2ZTUzNWU2NDg1NDVhNWJiNTU3NDU4OGJhZWVjZA==
```

- Algorithm: HMAC-SHA1
- Key: the webhook's **token**, as UTF-8 bytes
- Signed content: the **raw request body bytes**, nothing else (no timestamp)
- Encoding: the digest as **lowercase hex text** (40 characters), then **standard base64 of that text**. The header is always 56 characters: `^[A-Za-z0-9+/]{54}==$`

Anchor's docs write this as `Base64(HMAC_SHA1(requestbody, key="webhook token"))`, and every code sample (JavaScript, Java, Python, PHP) base64-encodes the hex string, not the raw digest bytes.

### Known Answer (from Anchor's JavaScript sample)

Anchor's docs sign `{"hello": "world"}` (with the space) using token `1234`:

```javascript
Buffer.from(crypto.createHmac('sha1', '1234').update('{"hello": "world"}').digest('hex')).toString('base64');
// => 'NDlhNDE3NGQ1ODI2ZTUzNWU2NDg1NDVhNWJiNTU3NDU4OGJhZWVjZA=='
```

(The hex digest is `49a4174d5826e535e648545a5bb5574588baeecd`.) Every example in this skill tests this value.

## Implementation

Anchor has no verification SDK; use the standard library.

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

function verifyAnchorSignature(rawBody, header, token) {
  if (typeof header !== 'string' || !/^[A-Za-z0-9+/]{54}==$/.test(header)) return false;
  const hex = crypto.createHmac('sha1', token).update(rawBody).digest('hex');
  const expected = Buffer.from(Buffer.from(hex).toString('base64'));
  const received = Buffer.from(header);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
```

### Python (FastAPI)

```python
import base64, hashlib, hmac, re

def verify_anchor_signature(raw_body: bytes, header: str | None, token: str) -> bool:
    if not header or not re.fullmatch(r"[A-Za-z0-9+/]{54}==", header, re.ASCII):
        return False
    hex_digest = hmac.new(token.encode("utf-8"), raw_body, hashlib.sha1).hexdigest()
    return hmac.compare_digest(header.encode("ascii"), base64.b64encode(hex_digest.encode("ascii")))
```

Both compare the base64 **strings** exactly, so no untrusted value is ever decoded.

## Common Gotchas

- **Base64 of the hex text, not of the digest.** `digest('base64')` gives a 28-character value that never matches; encode `digest('hex')` instead
- **Lowercase hex.** Uppercase hex base64-encodes to a different string
- **Use the raw bytes.** Re-serialising the JSON changes spacing (the known answer above has a space after the colon) and breaks the signature
- **Validate the format first** (56 characters, `==` padding), then compare in constant time
- **Respond 401** on failure and **200** on success. Anchor's docs describe success as a 200 response, so avoid 202/204
- **Dedupe on `data.id`**: `AtLeastOnce` webhooks are retried
- **Anchor's own FastAPI sample** passes `x_anchor_signature` to `hmac.compare_digest` without checking it is present; a missing header raises there. Check for it first, as above

## How Does Hookdeck Verify Anchor Webhooks?

Hookdeck's **Anchor** source type (`ANCHOR`) computes the same base64-of-hex HMAC-SHA1 with the token you paste into the source. Verification on the source is optional, and Hookdeck applies no timestamp window (Anchor signs none).

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong token (sandbox vs live webhook, or the token of another webhook) |
| Your value is 28 characters | You base64-encoded the raw digest; encode the hex string |
| Value has the right length but never matches | Uppercase hex, SHA-256 instead of SHA-1, or a parsed/re-serialised body |
| Fails for bodies with non-ASCII text | Body decoded and re-encoded with another charset: verify the bytes |
