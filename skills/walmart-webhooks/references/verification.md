# Authenticating Walmart Webhooks

## There is no payload signature

Walmart doesn't sign notification payloads. What it offers instead is a credential per subscription, set in `authDetails` and sent in the header you name as `authHeaderName`. A subscription created without `authDetails` sends no credential, so anyone who learns the URL can post a fake order. Always set one.

From Walmart's [Create subscription](https://developer.walmart.com/us-marketplace/reference/createsubscription) reference:

| `authMethod` | Header value |
|---|---|
| `BASIC_AUTH` | "the Base64-encoded userName:password". Walmart's [supplier notifications docs](https://developer.walmart.com/suppliers/docs/notifications-overview), for the same API, show it as `Basic <base64(username:password)>` |
| `OAUTH` | `Bearer <access_token>`, from a token Walmart requests from your `authUrl` |
| `HMAC` | "HMACSHA256 of the complete response", keyed with `clientSecret`. No encoding or exact signed bytes are published |

## BASIC_AUTH (recommended for a simple receiver)

### Node.js

```javascript
const crypto = require('crypto');

function verifyWalmartBasicAuth(headerValue, user, pass) {
  if (!user || !pass) return null; // not configured: fail closed
  if (typeof headerValue !== 'string' || headerValue === '') return false;
  const expected = Buffer.from(`${user}:${pass}`).toString('base64');
  const value = headerValue.replace(/^basic\s+/i, '').trim();
  const a = Buffer.from(value);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

### Python

```python
import base64, hmac, re

def verify_walmart_basic_auth(header_value, user, password):
    if not user or not password:
        return None
    if not header_value:
        return False
    expected = base64.b64encode(f"{user}:{password}".encode()).decode()
    value = re.sub(r"^basic\s+", "", header_value, flags=re.IGNORECASE).strip()
    return hmac.compare_digest(value, expected)
```

## OAUTH

Walmart posts `grant_type=client_credentials` to your `authUrl`, with `Authorization` (in `authHeaderName`) set to the Base64 of `clientId:clientSecret`. Your token endpoint must return HTTP 200 with `access_token` and `expires_in`. Walmart then sends `Bearer <access_token>` on each notification. Validate that token against the ones your endpoint issued. Walmart calls OAuth the recommended method.

## HMAC

Walmart doesn't say whether the digest is hex or base64, or exactly which bytes are signed. Before relying on it, run Test notification with `authMethod: HMAC` and a known `clientSecret`, and compare the header with both encodings of an HMAC-SHA256 over the raw body.

## Common Gotchas

1. **No credential arrives.** The subscription has no `authDetails`. Update it and run Test notification again.
2. **Wrong header.** Walmart uses the header you set in `authHeaderName`. Most frameworks lowercase header names.
3. **`Basic ` prefix.** Accept the value with or without it, and compare the encoded string in constant time.
4. **Credentials changed in one place.** They live on each subscription. Update every subscription that sends to the URL.
5. **Looking for `WM_SEC.SIGNATURE`.** No current Walmart page documents it on deliveries. `WM_SEC.ACCESS_TOKEN` and the legacy `WM_SEC.AUTH_SIGNATURE` RSA scheme authenticate your calls to Walmart, not Walmart's calls to you.

## Beyond the credential

- Check `payload.partnerId` is a seller you serve.
- Dedupe on `source.eventId` + `source.eventType` + sub-type.
- Return `2xx` within 3 seconds, after a durable write.
- Confirm consequential events, such as a new order, with the Orders API before acting.
