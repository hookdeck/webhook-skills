# How to Verify MultiSafepay Webhook Signatures

## How Does MultiSafepay Sign Notifications?

Every POST notification has an `Auth` header. MultiSafepay's docs give this example:

```
Auth: MTY0MTIxODg4NDowNmNiZjIyNmU3Yzg3M2VmZjk2OTIxZDdmZGUzOTk4ZWI2YmUwZGU3OTE1ZWUxYzFiNTE0OTUxMWZjYTgyZTI2YmIwYWIyZTZkMGUwYWQ5OTdjYmFiMTUxZTRiYTU2MTU0MThkOGUxMjUyODMwMTcyNjE0M2VkMTE0NjI4N2Y5Mw==
```

Base64-decoded:

```
1641218884:06cbf226e7c873eff96921d7fde3998eb6be0de7915ee1c1b5149511fca82e26bb0ab2e6d0e0ad997cbab151e4ba5615418d8e12528301726143ed1146287f93
```

1. Base64-decode the `Auth` header
2. Split at the (first) colon: the timestamp (Unix **seconds**) and the HMAC signature (128 hex characters)
3. Build `{timestamp}:{request_payload}` from the **exact, unmodified** request body
4. HMAC-**SHA512** it with your **website API key** as the key, hex-encoded
5. Compare with the signature

MultiSafepay also recommends checking that the timestamp is recent and that the request comes from a MultiSafepay IP address. The docs don't publish the API key behind the example, so it can only be used to test decoding, not the HMAC.

## Implementation

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

function verifyMultiSafepaySignature(rawBody, auth, apiKey) {
  if (typeof auth !== 'string' || auth.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(auth)) return false;
  const decoded = Buffer.from(auth, 'base64');
  if (decoded.toString('base64') !== auth) return false; // canonical base64 only
  const match = /^(\d+):([0-9a-f]{128})$/.exec(decoded.toString('latin1'));
  if (!match) return false;
  const expected = Buffer.from(crypto.createHmac('sha512', apiKey).update(`${match[1]}:`).update(rawBody).digest('hex'));
  const received = Buffer.from(match[2]);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
```

### Python (FastAPI)

```python
import base64, binascii, hashlib, hmac, re

def verify_multisafepay_signature(raw_body: bytes, auth: str | None, api_key: str) -> bool:
    try:
        decoded = base64.b64decode(auth or "", validate=True)
    except (binascii.Error, ValueError):
        return False
    match = re.fullmatch(rb"([0-9]+):([0-9a-f]{128})", decoded)
    if not auth or base64.b64encode(decoded).decode() != auth or not match:
        return False
    expected = hmac.new(api_key.encode(), match.group(1) + b":" + raw_body, hashlib.sha512).hexdigest()
    return hmac.compare_digest(match.group(2), expected.encode())
```

### Optional replay window

The timestamp is signed, so after the HMAC matches you can reject old notifications: `int(timestamp) + max_age < now`. MultiSafepay's PHP and Python SDKs default to 600 seconds. Resends carry a new timestamp, so a window doesn't block legitimate retries. The examples enable this with `MULTISAFEPAY_MAX_AGE_SECONDS`.

### What about the SDKs?

MultiSafepay's PHP SDK (`Notification::verifyNotification`) and Python SDK (`multisafepay.util.webhook.Webhook.validate(request, auth, api_key, validation_time_in_seconds=600)`) implement the check. The examples don't use them: the Python SDK re-serialises the body as compact JSON before hashing (instead of using the raw bytes the docs require), compares with `==`, and pins `pydantic<2`, which conflicts with current FastAPI. There is no Node.js verification helper.

## Common Gotchas

- **SHA-512, not SHA-256.** The hex signature is 128 characters
- **Colon, not dot.** The signed string is `<timestamp>:<body>`
- **Use the raw bytes.** MultiSafepay's own example payload contains `"order_id":"my-order-id", "payment_details"` with a space: re-serialising would change it
- **Decode strictly.** Validate the base64 alphabet, length and padding before decoding; non-validating decoders skip bad characters
- **GET notifications are unsigned.** If `Auth` is missing, check that `notification_method` is `POST`
- **Test vs live keys.** Each environment and website has its own API key
- **Answer `OK`.** A verified notification still gets resent unless the 200 response body starts or ends with `OK`
- **Respond 401** for a missing, malformed or mismatched signature; 500 if your own key isn't configured

## How Does Hookdeck Verify MultiSafepay Notifications?

Hookdeck's **MultiSafepay** source type verifies the `Auth` header with the website API key you paste into the source. It applies no timestamp window. Set the source's custom response to `OK` so MultiSafepay stops resending. Verification on the source is optional; your endpoint can rely on it or keep verifying as above.

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| No `Auth` header | GET notification method, or a manual test without signing |
| Every request fails | Wrong website's API key, test key against live (or the reverse), or SHA-256 used |
| Fails only for some orders | Body re-serialised or decoded/re-encoded before hashing |
| Notifications keep repeating | Response body doesn't start or end with `OK`, or took over 15 seconds |
