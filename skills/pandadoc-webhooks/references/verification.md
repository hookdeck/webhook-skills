# How to Verify PandaDoc Webhook Signatures

## How Does PandaDoc Sign Webhooks?

PandaDoc appends the signature to your endpoint URL as a query parameter:

```http
POST https://example.com/webhooks/pandadoc?signature=5272a4de8d56277db55f423f9dfe123aedfaa510e524f72e5bdb0a9f8672fd8b
```

- Algorithm: HMAC-SHA256
- Key: the subscription's **shared key**, as UTF-8 bytes
- Signed content: the **raw request body bytes** (the JSON array), nothing else
- Encoding: hex (64 characters); PandaDoc's samples produce lowercase
- Location: the `signature` URL query parameter. **No signature header**

### Known Answer

Computed with the algorithm above (PandaDoc doesn't publish a test vector): shared key `test_pandadoc_shared_key`, body

```
[{"event":"document_creation_failed","data":{"id":"ptSNky6J4Q8yDh3QKwa7fZ","error":{"type":"validation_error","detail":"Role for form field with name='userName' is not provided in payload"}}}]
```

gives `signature=5272a4de8d56277db55f423f9dfe123aedfaa510e524f72e5bdb0a9f8672fd8b`. The examples in this skill test this value.

## Read Exactly One Parameter

Take the parameter by name from the parsed query string and require exactly one non-empty value:

| Query | Result |
|-------|--------|
| `?signature=<64 hex>` | verify |
| `?workspace_id=abc&signature=<64 hex>` | verify (other parameters are fine) |
| no `signature`, `?signature=`, `?signature` | 401 |
| `?signature=a...&signature=b...` | 401: don't guess which one was signed |
| `?Signature=...` | 401: the name is case-sensitive |

Hookdeck's PandaDoc source applies the same rule (exactly one, non-empty).

## Implementation

PandaDoc's SDKs don't include a webhook verifier; its guide shows standard-library code. The examples add format validation and the one-parameter rule.

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

function verifyPandaDocSignature(rawBody, signatures, sharedKey) {
  // signatures: new URL(req.originalUrl, 'http://localhost').searchParams.getAll('signature')
  //         or: request.nextUrl.searchParams.getAll('signature')
  if (signatures.length !== 1 || !/^[0-9a-fA-F]{64}$/.test(signatures[0])) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', sharedKey).update(rawBody).digest('hex'));
  const received = Buffer.from(signatures[0].toLowerCase());
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
```

PandaDoc's own Node sample calls `crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(received, 'hex'))` directly, which throws on a value of the wrong length and silently truncates non-hex input; validate first, as above.

### Python (FastAPI)

```python
import hashlib, hmac, re

def verify_pandadoc_signature(raw_body: bytes, signatures: list[str], shared_key: str) -> bool:
    # signatures = request.query_params.getlist("signature")
    if len(signatures) != 1 or not re.fullmatch(r"[0-9a-fA-F]{64}", signatures[0], re.ASCII):
        return False
    expected = hmac.new(shared_key.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(signatures[0].lower().encode("ascii"), expected.encode("ascii"))
```

PandaDoc's Python sample uses `str(request_body).encode('utf-8')`; with a `bytes` body that signs the text `b'...'`, not the body. Pass the raw bytes straight to `hmac.new`.

## Common Gotchas

- **It's a query parameter, not a header.** Frameworks that drop the query string (some proxies, rewrites, or code that reads only `req.path`) lose the signature
- **Use the raw bytes.** Parse the JSON array only after verifying
- **The body is an array.** Loop over it; a delivery can hold several events
- **Respond 401** (PandaDoc's guide says 403; both reject) on failure. PandaDoc doesn't retry, so a rejected delivery stays failed until you resend it from Webhooks History
- **Never respond 410**: it deactivates the subscription

## How Does Hookdeck Verify PandaDoc Webhooks?

Hookdeck's **PandaDoc** source type (`PANDADOC`) reads the `signature` query parameter of the incoming request and checks it against the HMAC-SHA256 of the body with the shared key you paste into the source. A missing, empty or repeated parameter fails. Verification on the source is optional, and Hookdeck applies no timestamp window (PandaDoc signs none).

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong shared key (another subscription's, or before a key regeneration) |
| Parameter looks missing | Query string dropped by a proxy/rewrite, or reading headers instead of the URL |
| Fails only for some events | Body parsed and re-serialised before verifying |
| Node throws `Input buffers must have the same byte length` | Comparing unvalidated values: check the format and length first |
