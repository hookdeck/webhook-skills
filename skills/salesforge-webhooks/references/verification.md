# How to Verify Salesforge Webhook Signatures

## How Does Salesforge Sign Webhooks?

Every delivery from a webhook created through the Salesforge API carries two headers:

| Header | Value |
|--------|-------|
| `X-SalesforgeAI-Webhook-Event-ID` | Event ID, e.g. `wh_0123456789abcdef` |
| `X-SalesforgeAI-Webhook-Signature` | `t=<unix seconds>,v1=<lowercase hex HMAC-SHA256>` |

```
signed content = event_id + "." + t + "." + raw body
v1             = hex( HMAC-SHA256( key = signingSecret, msg = signed content ) )
```

- Parse the signature header by splitting on `,`, then each part on its **first** `=`.
- `t` and the event ID go into the signed content **exactly as received** (no trimming, number parsing or re-formatting).
- The key is the **whole** `signingSecret` string as UTF-8, **including the `whsec_` prefix**. It is not base64-decoded (unlike Svix / Standard Webhooks secrets that look similar).
- `v1` is 64 lowercase hex characters. Compare in constant time.

Salesforge publishes no SDK for verification, so verify manually.

## Implementation

Build the message as **bytes**: literal `.` separators, the header strings unchanged, and the raw body bytes as received. Validate the format before comparing.

### Node.js

```javascript
const crypto = require('crypto');
const SIG_RE = /^[0-9a-f]{64}$/;

function verifySalesforgeSignature(rawBody, header, eventId, secret) { // rawBody: Buffer
  if (!header || !eventId || !secret) return false;
  const parts = { t: [], v1: [] };
  for (const part of header.split(',')) {
    const i = part.indexOf('='), key = part.slice(0, i);
    if (key === 't' || key === 'v1') parts[key].push(part.slice(i + 1));
  }
  if (parts.t.length !== 1 || !/^[0-9]+$/.test(parts.t[0])) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(`${eventId}.${parts.t[0]}.`, 'latin1'), rawBody]))
    .digest('hex'));
  return parts.v1.some((sig) => SIG_RE.test(sig) &&
    crypto.timingSafeEqual(Buffer.from(sig), expected)); // both 64 bytes after the regex
}
```

### Python

```python
import hashlib, hmac, re

def verify_salesforge_signature(raw_body: bytes, header: str, event_id: str, secret: str) -> bool:
    if not header or not event_id or not secret:
        return False
    parts = {"t": [], "v1": []}
    for part in header.split(","):
        key, sep, value = part.partition("=")
        if sep and key in parts:
            parts[key].append(value)
    if len(parts["t"]) != 1 or not re.fullmatch(r"[0-9]+", parts["t"][0]):
        return False
    message = f"{event_id}.{parts['t'][0]}.".encode("latin-1") + raw_body
    expected = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest().encode()
    return any(re.fullmatch(r"[0-9a-f]{64}", s) and hmac.compare_digest(s.encode(), expected)
               for s in parts["v1"])
```

The examples ([Express](../examples/express/), [Next.js](../examples/nextjs/), [FastAPI](../examples/fastapi/)) contain the tested versions.

## How Do I Test My Verifier? (Published Test Vector)

Salesforge publishes a known-good vector:

```
secret   = whsec_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8
event_id = wh_0123456789abcdef
header   = t=1754563200,v1=d35d432699cc9e59eb73da4396b9a3a96003ba6a9ae259256d270ff3c8f24207
raw_body = {"webhookInfo":{"type":"email_sent"}}
```

With the timestamp check disabled (the vector is old), it must verify. Change one byte of the secret, the event ID or the body and it must fail. All three examples run this vector in their tests.

## Should I Reject Old Timestamps?

Salesforge's guide suggests rejecting a `t` more than 300 seconds from now. **These examples do not do that by default**: Hookdeck retries and replays resend the original headers and timestamp, so a fixed window would reject legitimate retries (and Salesforge itself does not retry).

To opt in, set `SALESFORGE_WEBHOOK_TOLERANCE_SECONDS` (unset or `0` = off). The examples then reject a signed `t` (Unix **seconds**) more than that many seconds from the receiver's clock, after the signature check passes. Either way, deduplicate on `X-SalesforgeAI-Webhook-Event-ID`.

## Common Signature Verification Errors

| Mistake | Symptom | Fix |
|---------|---------|-----|
| Body parsed (or re-serialized) before verification | Every signature fails | Use `express.raw({ type: '*/*' })`, `await request.arrayBuffer()`, `await request.body()` |
| Stripped or base64-decoded the `whsec_` prefix | Every signature fails | Use the secret exactly as returned |
| Reformatted `t` (parsed to a number, trimmed) | Fails on some deliveries | Use the `t` string from the header |
| Left out the event ID, or used the webhook config `id` | Every signature fails | Use the `X-SalesforgeAI-Webhook-Event-ID` header value |
| Compared with `==` | Works, but leaks timing | `crypto.timingSafeEqual` / `hmac.compare_digest` |
| Webhook created in the app, Zapier or Make | No signature header at all | Recreate it through the API, or leave verification off for that webhook |
| Receiver clock drift with a tolerance enabled | Fresh deliveries rejected as stale | Sync the clock (NTP) or leave the tolerance off |

## How to Debug Verification Failures

1. Check that both headers arrive (`X-SalesforgeAI-Webhook-Event-ID`, `X-SalesforgeAI-Webhook-Signature`). Header names are case-insensitive; Node and Starlette expose them lowercased.
2. Run the published test vector through your function. If it fails, the bug is in your code, not in the delivery.
3. Log the byte length of the raw body you verify and compare it with the `Content-Length` header.
4. Confirm `SALESFORGE_WEBHOOK_SECRET` starts with `whsec_` and belongs to *this* webhook (every webhook has its own secret).
5. Respond `401` for a missing, empty, malformed or mismatched signature or event ID.
