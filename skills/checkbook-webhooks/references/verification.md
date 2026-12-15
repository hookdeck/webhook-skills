# How to Verify Checkbook Webhook Signatures

## How Does Checkbook Sign Webhooks?

Every request carries a header literally named `signature`:

```
signature: nonce=1243549809,signature=ee23a8e152384caa501647cf550c9b7c3e74162af2811863d1c5f62f67b93bb2
```

- Algorithm: HMAC-SHA256
- Key: your **webhook key** (developer settings page) as UTF-8 text
- Signed content: the **raw request body bytes followed directly by the nonce**, with no separator
- Encoding: lowercase hex, 64 characters

Checkbook's published example:

| Input | Value |
|-------|-------|
| Webhook key | `335b5728e25b582e88995fce207bff380` |
| Body | `{ "id": "de7ef9b5ed7945368cd9d5c84c13d86b" }` (note the spaces) |
| Nonce | `1243549809` |
| Signed content | `{ "id": "de7ef9b5ed7945368cd9d5c84c13d86b" }1243549809` |
| Signature | `ee23a8e152384caa501647cf550c9b7c3e74162af2811863d1c5f62f67b93bb2` |

The examples in this skill test against this vector.

## Parsing the Header

The header holds two `key=value` pairs separated by a comma: `nonce` first, then `signature`. Checkbook's example has no space after the comma; accept optional whitespace there (Hookdeck does too). Validate the whole value before using it:

```
^nonce=([\x21-\x2b\x2d-\x7e]{1,256}),[ \t]*signature=([0-9a-f]{64})$
```

The nonce in the docs is digits only; the pattern allows any printable ASCII except a comma so a different nonce format doesn't break verification.

## Implementation

Checkbook has no verification SDK; its docs show the computation in Python, PHP, Go and Java with standard libraries.

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

const FORMAT = /^nonce=([\x21-\x2b\x2d-\x7e]{1,256}),[ \t]*signature=([0-9a-f]{64})$/;

function verifyCheckbookSignature(rawBody, header, webhookKey) {
  const match = typeof header === 'string' && FORMAT.exec(header);
  if (!match) return false;
  const [, nonce, signature] = match;
  const expected = Buffer.from(
    crypto.createHmac('sha256', webhookKey).update(rawBody).update(nonce, 'utf8').digest('hex')
  );
  const received = Buffer.from(signature);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
```

`rawBody` must be a `Buffer` of the bytes as received: `express.raw({ type: '*/*' })` in Express, `Buffer.from(await request.arrayBuffer())` in Next.js.

### Python (FastAPI)

```python
import hashlib, hmac, re

FORMAT = re.compile(r"nonce=([\x21-\x2b\x2d-\x7e]{1,256}),[ \t]*signature=([0-9a-f]{64})", re.ASCII)

def verify_checkbook_signature(raw_body: bytes, header: str | None, webhook_key: str) -> bool:
    match = FORMAT.fullmatch(header or "")
    if not match:
        return False
    nonce, signature = match.groups()
    expected = hmac.new(webhook_key.encode(), raw_body + nonce.encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(signature.encode(), expected.encode())
```

`raw_body` comes from `await request.body()`.

## Common Gotchas

- **Append the nonce to the body.** The message is `body + nonce` with nothing between them, not `nonce.body` or the body alone
- **Use the raw bytes.** Checkbook's own tip: the spacing must match exactly. Never `JSON.parse`/`JSON.stringify` before verifying
- **The header is called `signature`**, and it also contains a `signature=` pair. Read the header, then the pair
- **The key is text.** Use the webhook key's UTF-8 bytes, not a hex decoding of it
- **No timestamp is signed.** There's no replay window to check; dedupe on `type` + `id` + `status` instead
- **Respond 401** for a missing, malformed or mismatched signature, and answer within 10 seconds

## How Does Hookdeck Verify Checkbook Webhooks?

Hookdeck's **Checkbook** source type parses `nonce=..., signature=...` (with or without the space) and checks the HMAC of the body followed by the nonce, using the webhook key you paste into the source. Verification on the source is optional, and Hookdeck applies no replay window (the nonce is only part of the signed content). Your endpoint can rely on Hookdeck's check or keep verifying as shown above.

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong key (an API key instead of the webhook key) or a key from the other environment |
| Fails only for some requests | Body was parsed or re-serialised before verifying |
| Published example fails | Nonce placed before the body, or a separator added between body and nonce |
| Header looks fine but fails | Parser didn't strip the whitespace after the comma, or a proxy changed the body |
| `timingSafeEqual` throws | Compared buffers of different lengths: validate the format first |
