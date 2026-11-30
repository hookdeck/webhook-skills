# How to Verify SHOPLINE Webhook Signatures

## Why Signature Verification Matters

Your webhook endpoint is a public URL. Anyone can `POST` to it. Verifying the
`X-Shopline-Hmac-Sha256` signature proves the request really came from SHOPLINE
and that the body was not tampered with in transit. Never act on an unverified
webhook.

## How It Works

SHOPLINE signs every webhook request using **HMAC-SHA256**:

```
HMAC-SHA256(raw_request_body, app_secret)
```

- **Key:** your **app secret** from the Developer Center → App credentials
  (the same secret for every webhook — there is no per-endpoint secret).
- **Message:** the **raw, unparsed request body** bytes.
- **Header:** the digest is sent in `X-Shopline-Hmac-Sha256`.

### Encoding: hex (base64 accepted as a fallback)

SHOPLINE's [signatures page](https://developer.shopline.com/docs/apps/api-instructions-for-use/generate-and-verify-signatures)
verifies webhooks with a Go sample that **hex-encodes** the digest, and a live
`products/create` delivery carried 64 lowercase hex characters that matched.
The overview's example header, though, shows a **base64** value. The code below
computes the digest once and **timing-safe compares against both encodings**:
the correct one matches, the other never will.

**Confirm which encoding your real deliveries use.** Log the raw
`X-Shopline-Hmac-Sha256` value from one live delivery: a 44-character string
ending in `=` is base64, 64 lowercase `[a-f0-9]` characters is hex. Once you
know, you can narrow the check to that single encoding.

## Implementation

### Node.js

```javascript
const crypto = require('crypto');

function verifyShoplineWebhook(rawBody, hmacHeader, secret) {
  if (!hmacHeader) return false;
  const digest = crypto.createHmac('sha256', secret).update(rawBody).digest();
  return [digest.toString('base64'), digest.toString('hex')].some((expected) => {
    try {
      return crypto.timingSafeEqual(Buffer.from(hmacHeader), Buffer.from(expected));
    } catch {
      return false; // length mismatch → not a match
    }
  });
}

// Express — note express.raw() so req.body is the raw Buffer
app.post('/webhooks/shopline',
  express.raw({ type: 'application/json' }),
  (req, res) => {
    const hmac = req.headers['x-shopline-hmac-sha256'];
    if (!verifyShoplineWebhook(req.body, hmac, process.env.SHOPLINE_APP_SECRET)) {
      return res.status(400).send('Invalid signature');
    }
    // Verified — safe to parse and handle
    res.status(200).send('OK');
  }
);
```

### Python (manual — no official SDK)

SHOPLINE does not publish an official webhook SDK, so verify manually:

```python
import hmac
import hashlib
import base64

def verify_shopline_webhook(raw_body: bytes, hmac_header: str, secret: str) -> bool:
    if not hmac_header:
        return False
    digest = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).digest()
    return (
        hmac.compare_digest(hmac_header, base64.b64encode(digest).decode("utf-8"))
        or hmac.compare_digest(hmac_header, digest.hex())
    )
```

## Common Gotchas

### 1. Use the raw body, not parsed JSON

The signature is computed over the exact bytes SHOPLINE sent. If you parse the
JSON and re-serialize it, key ordering and whitespace change and the HMAC will
never match.

```javascript
// WRONG — body already parsed and re-serialized
app.use(express.json());
verifyShoplineWebhook(JSON.stringify(req.body), hmac, secret); // fails!

// CORRECT — raw Buffer
app.post('/webhooks/shopline', express.raw({ type: 'application/json' }), ...);
```

In Next.js App Router, read `await request.text()` before `JSON.parse`. In
FastAPI, read `await request.body()` before parsing.

### 2. Header name casing

The header is `X-Shopline-Hmac-Sha256`. HTTP headers are case-insensitive, and
most frameworks lowercase them — read `x-shopline-hmac-sha256`.

### 3. Encoding assumptions

Expect hex, which is what the signatures page's code and real deliveries use.
Accepting base64 as well costs nothing and covers the overview's example
header, which shows base64.

### 4. Timing-safe comparison

Compare with `crypto.timingSafeEqual` / `hmac.compare_digest`, never `===`.
Wrap `timingSafeEqual` in try/catch — it throws on length mismatch, which should
just mean "invalid".

### 5. No timestamp header — dedupe instead of a replay window

SHOPLINE sends **no timestamp header**, so the usual "reject anything older than
N minutes" replay check is not available here. Use `X-Shopline-Webhook-Id`
instead: it is stable across resends, so store it and treat a repeat as
already-processed. That also handles the legitimate case — SHOPLINE retries a
failed delivery up to 19 times over 48 hours, all carrying the same webhook id.

## Debugging Verification Failures

```javascript
const digest = crypto.createHmac('sha256', secret).update(rawBody).digest();
console.log('body is Buffer:', Buffer.isBuffer(rawBody));
console.log('expected base64:', digest.toString('base64'));
console.log('expected hex   :', digest.toString('hex'));
console.log('received       :', hmacHeader);
```

- **Both expected values differ from received** → wrong secret (confirm you are
  using the **app secret**, not an API key/token) or the body was mutated before
  hashing.
- **Received matches neither encoding's length (64 hex or 44 base64 characters)** → it isn't SHOPLINE's signature header.
- **Received is the right length but comparison fails** → you are hashing
  parsed/re-serialized JSON instead of the raw body.

## Full Documentation

- [Generate and verify signatures](https://developer.shopline.com/docs/apps/api-instructions-for-use/generate-and-verify-signatures)
- [SHOPLINE Webhooks overview](https://developer.shopline.com/docs/apps/api-instructions-for-use/webhooks/overview)
