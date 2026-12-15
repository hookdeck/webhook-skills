# How to Verify Kaufland Push Notification Signatures

## How Does Kaufland Sign Notifications?

A notification is signed with the same function you use to sign Seller API requests:

```
Shop-Signature = hex( HMAC-SHA256( secret_key, method + "\n" + uri + "\n" + body + "\n" + timestamp ) )
```

For a push notification:

- `method` is `POST`
- `uri` is your **callback URL exactly as registered** in the subscription
- `body` is the **raw request body**
- `timestamp` is the `Shop-Timestamp` header value (Unix seconds, digits only)
- `secret_key` is your 64-character Seller API **Secret Key**, used as UTF-8 text
- The result is 64 lowercase hex characters, with no prefix

Kaufland's REST API page publishes a worked example of the function: key `a7d0cb1da1ddbc86c96ee5fedd341b7d8ebfbb2f5c83cfe0909f4e57f05dd403`, method `POST`, URI `https://sellerapi.kaufland.com/v2/units/`, empty body and timestamp `1411055926` give `da0b65f51c0716c1d3fa658b7eaf710583630a762a98c9af8e9b392bd9df2e2a`. Every example here tests its signing function against it.

## Implementation

Kaufland doesn't ship a verification SDK; its docs show the function in PHP, Python and Java. Use the standard library.

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

function verifyKaufland(rawBody, signature, timestamp, callbackUrl, secretKey) {
  if (typeof signature !== 'string' || !/^[0-9a-f]{64}$/.test(signature)) return false;
  if (typeof timestamp !== 'string' || !/^\d{1,12}$/.test(timestamp)) return false;
  const expected = Buffer.from(
    crypto.createHmac('sha256', secretKey)
      .update(`POST\n${callbackUrl}\n`).update(rawBody).update(`\n${timestamp}`)
      .digest('hex')
  );
  const received = Buffer.from(signature);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
```

### Python (FastAPI)

```python
import hashlib, hmac, re

def verify_kaufland(raw_body: bytes, signature, timestamp, callback_url: str, secret_key: str) -> bool:
    if not signature or not re.fullmatch(r"[0-9a-f]{64}", signature, re.ASCII):
        return False
    if not timestamp or not re.fullmatch(r"[0-9]{1,12}", timestamp, re.ASCII):
        return False
    message = f"POST\n{callback_url}\n".encode() + raw_body + f"\n{timestamp}".encode()
    expected = hmac.new(secret_key.encode("utf-8"), message, hashlib.sha256).hexdigest()
    return hmac.compare_digest(signature.encode("ascii"), expected.encode("ascii"))
```

`callback_url` comes from configuration (`KAUFLAND_CALLBACK_URL`), never from the request. Behind Hookdeck it is the Hookdeck source URL, since that is the URL Kaufland called and signed.

## Why Not Rebuild the URL From the Request?

The signed URL is the one Kaufland called, which is the one you registered. What your server sees is often different:

- A TLS-terminating load balancer turns `https` into `http`
- A reverse proxy or tunnel changes the host (`localhost:3000`) and may change the path
- `X-Forwarded-Host` / `X-Forwarded-Proto` are set by whatever sits in front of you, and can be spoofed if nothing strips them
- Frameworks normalise paths and trailing slashes differently

Reading the URL from configuration avoids all of these. If you register several callback URLs, keep one configured value per route.

## Common Gotchas

- **Use the raw bytes.** Never `JSON.parse`/`JSON.stringify` the body before verifying
- **Use the registered URL, byte for byte**, including the trailing slash and any query string
- **Method is `POST`.** The published example in the docs is also a POST; a GET example would give a different value
- **Lowercase hex.** Kaufland's examples produce lowercase hex; compare the whole string after checking its format
- **No timestamp window.** `Shop-Timestamp` is when the event occurred, and retries continue for about 12 hours, so a 5 minute window (which Kaufland applies to *your* API calls) would reject legitimate retries. Dedupe on `id_message` instead
- **The `GET` challenge is not signed.** Echo only the `challenge` value as text
- **Respond 401** for a missing, malformed or mismatched signature

## How Does Hookdeck Verify Kaufland Notifications?

Hookdeck's **Kaufland** source type verifies `Shop-Signature` with the Seller API secret key you paste into the source, signing the source URL. Give Kaufland the Hookdeck source URL **exactly as shown**, with no query parameters added, as the `callback_url`; Hookdeck answers the `mode=subscribe` challenge. If your endpoint behind Hookdeck also verifies, set `KAUFLAND_CALLBACK_URL` to the Hookdeck source URL, because that is the URL Kaufland signed. Hookdeck applies no timestamp window: the timestamp is only part of the signed content.

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every notification fails | `KAUFLAND_CALLBACK_URL` differs from the registered `callback_url` (scheme, host, trailing slash, query), or wrong secret key |
| Works directly, fails behind a proxy | The URL was rebuilt from request headers instead of configuration |
| Fails only for some payloads | Body parsed or re-serialised before verifying |
| Your signing function looks wrong | Test it against the published `da0b65f5...2e2a` example |
| Subscription never activates | The `GET` challenge isn't answered with only the challenge value |
