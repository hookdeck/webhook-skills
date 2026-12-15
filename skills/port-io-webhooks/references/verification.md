# How to Verify Port (port.io) Webhook Signatures

## How Does Port Sign Webhooks?

Every Webhook-backend request from a Port self-service action or automation carries:

| Header | Value |
|--------|-------|
| `x-port-timestamp` | When the message was generated, Unix **seconds** |
| `x-port-signature` | `v1,` + standard padded base64 of the HMAC-SHA256 digest, e.g. `v1,2ehMaSsW+OTSDFERA/SmIKSSySlE3uaJELVlNIOLJ1OE=` |

```
signed_content = <x-port-timestamp> + "." + <raw body bytes>
signature      = "v1," + base64(HMAC-SHA256(key = client secret as UTF-8, signed_content))
```

The key is your Port organization's **client secret** (from the Credentials modal). There is no separate webhook signing secret and no prefix or encoding to strip from the secret.

Source: [Validate webhook signatures](https://docs.port.io/workflows/actions-and-automations/setup-backend/webhook/signature-verification/).

## Implementation

Port has no SDK verify helper, so verify manually in every framework.

### Node.js

```javascript
const crypto = require('crypto');
const SIG_RE = /^v1,([A-Za-z0-9+/]{43}=)$/;

function verifyPortSignature(rawBody, signature, timestamp, secret) {
  if (typeof signature !== 'string' || !timestamp || !secret) return false;
  const match = SIG_RE.exec(signature);
  if (!match) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), rawBody]))
    .digest('base64');
  const received = Buffer.from(match[1], 'latin1');
  const computed = Buffer.from(expected, 'latin1');
  if (received.length !== computed.length) return false;
  return crypto.timingSafeEqual(received, computed);
}
```

### Python

```python
import base64, hashlib, hmac, re

SIG_RE = re.compile(r"v1,([A-Za-z0-9+/]{43}=)")

def verify_port_signature(raw_body: bytes, signature, timestamp, secret) -> bool:
    if not signature or not timestamp or not secret:
        return False
    match = SIG_RE.fullmatch(signature)
    if not match:
        return False
    try:
        message = b"".join([timestamp.encode("latin-1"), b".", raw_body])
    except UnicodeEncodeError:
        return False
    digest = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).digest()
    return hmac.compare_digest(base64.b64encode(digest), match.group(1).encode("ascii"))
```

### Optional timestamp tolerance

```javascript
function isTimestampFresh(timestamp, toleranceSeconds, nowSeconds = Date.now() / 1000) {
  if (!toleranceSeconds || toleranceSeconds <= 0) return true; // off by default
  if (!/^\d+$/.test(timestamp)) return false;
  return Math.abs(nowSeconds - Number(timestamp)) <= toleranceSeconds;
}
```

Port's docs suggest comparing `x-port-timestamp` with your clock to block replays. The examples make that **opt-in** through `PORT_IO_WEBHOOK_TOLERANCE_SECONDS` (unset or `0` = off), because Hookdeck retries and replays resend the original headers and timestamp, so a fixed window would reject legitimate retries. Check the timestamp only after the signature verifies; the signature covers it.

## Common Gotchas

- **Raw body, not re-serialized JSON.** Port's JavaScript sample signs `JSON.stringify(request.body)` after `express.json()`. That works only when the re-serialized string matches the bytes Port sent (key order, whitespace, unicode escapes). Use `express.raw({ type: '*/*' })`, `await request.arrayBuffer()` in Next.js, or `await request.body()` in FastAPI, and parse JSON after verifying.
- **Build the message as bytes.** Concatenate the timestamp header exactly as received (no trimming or number parsing), a literal `.`, and the raw body bytes.
- **Strip `v1,` only.** Port's samples use `split(",")[1]`; a strict `^v1,<44 base64 chars>$` match is safer and rejects other versions, missing prefixes and junk. Base64 is case-sensitive.
- **Wrong secret.** Use the organization `CLIENT_SECRET`, not the client ID, an API token, or a Port secret you created under `.secrets`.
- **Comparison.** Compare in constant time (`crypto.timingSafeEqual` after a length check; `hmac.compare_digest` on bytes), never with `===` / `==` as Port's samples do.
- **Status codes.** Missing or empty signature or timestamp, malformed signature, or mismatch: `401`. A correctly signed body that isn't JSON, or isn't a JSON object (an array, string, number or `null`), is still a genuine Port request, since the payload mapping is user-defined: the examples log it and return `200`.
- **Header case.** Node, Next.js and Starlette lower-case header names, so read `x-port-signature` / `x-port-timestamp`. Proxies such as AWS API Gateway may change casing; look headers up case-insensitively.
- **Other backends.** The Azure pipeline backend page describes a SHA-1 signature over the payload, in the format Azure DevOps incoming webhooks expect. That's separate from the generic Webhook backend scheme above.

## How to Debug Verification Failures

1. Log the length of the raw body and the exact header values (never the secret).
2. Recompute locally: `printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$PORT_IO_WEBHOOK_SECRET" -binary | base64`, and compare with the part after `v1,`.
3. If they differ, check for a body parser running before your route (Express `app.use(express.json())`, framework middleware), a proxy that rewrites the body, or a client secret from a different Port organization.
4. If only old requests fail with a tolerance set, they are retries or replays: raise or unset `PORT_IO_WEBHOOK_TOLERANCE_SECONDS`.
