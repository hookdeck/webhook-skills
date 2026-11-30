# How to Verify Twitter / X Webhook Signatures

## How It Works

X uses one HMAC primitive for two jobs:

- **CRC (GET):** X sends `?crc_token=<token>`; you return
  `{"response_token": "sha256=" + base64(HMAC-SHA256(secret, crc_token))}`.
- **Event signature (POST):** X sends `sha256=<base64 HMAC-SHA256(secret, raw_body)>`
  in a signature header; recompute it over the **raw request body** and compare
  in constant time.

| Header | Secret |
|--------|--------|
| `X-Twitter-Webhooks-Signature-OAuth2` | OAuth 2.0 client secret (recommended) |
| `X-Twitter-Webhooks-Signature` | OAuth 1.0 consumer secret, the API Secret Key (legacy) |

- Apps with only a client secret receive only the OAuth2 header.
- Apps with both secrets may receive both headers while X migrates apps.
- Apps with only a consumer secret receive only the legacy header.

The CRC follows the same rule: compute it with the client secret when the app
has one. The OAuth 2.0 App Only Bearer Token and user access tokens are never
the key. There is **no timestamp** in the scheme.

## Implementation

X has no SDK helper for this; its docs show the check in Python and Node.js.

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

function buildSignature(message, secret) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(message).digest('base64');
}

function safeEqual(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function verifyTwitterSignature(rawBody, headers, { clientSecret, consumerSecret }) {
  return [
    [headers['x-twitter-webhooks-signature-oauth2'], clientSecret],
    [headers['x-twitter-webhooks-signature'], consumerSecret],
  ].some(([sig, secret]) => typeof sig === 'string' && !!secret && safeEqual(sig, buildSignature(rawBody, secret)));
}

// CRC handler
app.get('/webhooks/twitter', (req, res) => {
  const secret = process.env.TWITTER_CLIENT_SECRET || process.env.TWITTER_CONSUMER_SECRET;
  res.json({ response_token: buildSignature(String(req.query.crc_token), secret) });
});
```

With Express, read the body with `express.raw()` so you sign the exact bytes.
In Next.js, use `await request.text()`.

### Python (FastAPI)

```python
import base64, hashlib, hmac

def build_signature(message: bytes, secret: str) -> str:
    digest = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).digest()
    return "sha256=" + base64.b64encode(digest).decode("utf-8")

def verify_twitter_signature(raw_body: bytes, headers, client_secret, consumer_secret=None) -> bool:
    checks = [
        (headers.get("x-twitter-webhooks-signature-oauth2"), client_secret),
        (headers.get("x-twitter-webhooks-signature"), consumer_secret),
    ]
    return any(
        sig and secret and hmac.compare_digest(build_signature(raw_body, secret), sig)
        for sig, secret in checks
    )
```

Use `await request.body()` for the raw bytes.

## Common Gotchas

1. **Only checking the legacy header.** An OAuth 2.0-only app never sends
   `X-Twitter-Webhooks-Signature`, so code that reads it alone rejects every
   delivery.
2. **Header and secret mismatched.** The OAuth2 header uses the client secret
   and the legacy header the consumer secret.
3. **Wrong key.** The bearer token you call `/2/webhooks` with is not the key.
4. **Parsed body.** Re-serialising JSON changes the bytes. Verify the raw body.
5. **Forgetting the GET handler.** The CRC arrives as a GET on the same URL;
   without it the webhook can't be registered and is later marked invalid.
6. **Missing prefix or wrong encoding.** The value is `sha256=` plus **base64**,
   not hex.

## Testing Your Handler

```bash
# X's profile.update.bio example from its event payloads page
BODY='{"data":{"event_uuid":"-8917909039855612786","created_at":"2026-10-07T19:17:36.304Z","filter":{"user_id":"1111111111111111111"},"event_type":"profile.update.bio","tag":"profile-bio","payload":{"before":"Building with the X API","after":"Building with the X API @XDevelopers"}}}'
SECRET="your_client_secret"
SIG="sha256=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -binary | base64)"

curl -X POST http://localhost:3000/webhooks/twitter \
  -H "Content-Type: application/json" \
  -H "x-twitter-webhooks-signature-oauth2: $SIG" \
  -d "$BODY"
```

Check the CRC handler:

```bash
curl "http://localhost:3000/webhooks/twitter?crc_token=test"
```
