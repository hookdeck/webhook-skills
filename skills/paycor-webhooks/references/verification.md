# How to Verify Paycor Event Notification Signatures

## How Does Paycor Sign Notifications?

Paycor's Event Validation sample (C#, on the [Event Notification page](https://developers.paycor.com/event-notification)) computes:

```
paycor-signature = Base64( HMAC-SHA256( EventSecret, EventNotificationUrl + RawBody + DateHeader ) )
```

- Key: the **Event Secret** you set in AppCreator, as UTF-8 bytes
- Signed content: the Event Notification URL, the raw request body and the value of the `Date` header, **concatenated with no separators**
- Encoding: standard base64 with padding (44 characters), no prefix
- Header: `paycor-signature`

Paycor's sample notes: use the `Date` header Paycor sent (your clock won't match it exactly), and the request URL must match the Event Notification URL set in AppCreator. Checking that `Date` is close to now is optional replay protection.

## Implementation

Paycor doesn't ship a verification SDK. Use the standard library.

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

function verifyPaycor(rawBody, signature, date, notificationUrl, secret) {
  if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return false;
  if (typeof date !== 'string' || !/^[\x20-\x7e]{1,100}$/.test(date)) return false;
  const expected = Buffer.from(
    crypto.createHmac('sha256', secret).update(notificationUrl).update(rawBody).update(date).digest('base64')
  );
  const received = Buffer.from(signature);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
```

### Python (FastAPI)

```python
import base64, hashlib, hmac, re

def verify_paycor(raw_body: bytes, signature, date, notification_url: str, secret: str) -> bool:
    if not signature or not re.fullmatch(r"[A-Za-z0-9+/]{43}=", signature, re.ASCII):
        return False
    if not date or not re.fullmatch(r"[\x20-\x7e]{1,100}", date, re.ASCII):
        return False
    message = notification_url.encode("utf-8") + raw_body + date.encode("ascii")
    expected = base64.b64encode(hmac.new(secret.encode("utf-8"), message, hashlib.sha256).digest())
    return hmac.compare_digest(signature.encode("ascii"), expected)
```

`notification_url` comes from configuration (`PAYCOR_NOTIFICATION_URL`), never from the request. Behind Hookdeck it is the Hookdeck source URL, since that is the URL Paycor called and signed.

## Why Not Rebuild the URL From the Request?

Paycor's C# sample uses the URL of the incoming request, which only works when nothing sits between Paycor and your app. Behind a TLS-terminating load balancer, reverse proxy or tunnel, the scheme, host, port and sometimes the path differ from the Event Notification URL Paycor signed, and `X-Forwarded-*` headers are set by whatever is in front of you (and can be spoofed if nothing strips them). Configure the URL once and use it byte for byte.

## Common Gotchas

- **No separators.** URL, body and `Date` are joined directly: no newlines, dots or spaces
- **Use the raw bytes.** Never `JSON.parse`/`JSON.stringify` the body before verifying
- **Use Paycor's `Date` header**, not your own clock, in the signed content
- **Base64, not hex.** Compare the whole base64 string after checking its format; `Buffer.from(sig, 'base64')` silently drops invalid characters
- **The Event Secret is yours.** You generated it in AppCreator; it's used as text, not decoded
- **Respond 401** for a missing, malformed or mismatched signature

## How Does Hookdeck Verify Paycor Notifications?

Hookdeck's **Paycor** source type verifies `paycor-signature` with the Event Secret you paste into the source, signing the source URL. Enter the Hookdeck source URL **exactly as shown**, with no query parameters added, as the Event Notification URL in AppCreator. If your endpoint behind Hookdeck also verifies, set `PAYCOR_NOTIFICATION_URL` to the Hookdeck source URL, because that is the URL Paycor signed. Hookdeck applies no timestamp window: `Date` is only part of the signed content.

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every notification fails | `PAYCOR_NOTIFICATION_URL` differs from the Event Notification URL in AppCreator (scheme, host, trailing slash), or wrong Event Secret |
| Works directly, fails behind a proxy | The URL was rebuilt from the request instead of configuration |
| Fails only for some payloads | Body parsed or re-serialised before verifying |
| Mock events fail | `NotificationURL` / `NotificationSecret` passed to the Mock Event endpoint differ from your configuration |
| `timingSafeEqual` throws | Buffers of different lengths compared: check the format first |
