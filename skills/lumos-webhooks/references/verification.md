# How to Verify Lumos Webhooks

## How Does Lumos Sign Webhooks?

Lumos signs every webhook and sends the signature in `X-Lumos-Webhook-Signature`
([Verifying Webhook Signatures](https://docs.lumos.com/integrations/webhooks-itsm-and-manual-tasks/verifying-webhook-signatures)):

```
ts=1648572300000,sig:v1=fd5355e3f42be2f0820c805df780694ce1ab2a0c236f978983697ff25a25bf12
```

- One `ts=` part first: the Unix timestamp, in milliseconds, set when Lumos dispatches the webhook.
- One or more `sig:v<n>=<hex>` parts. Only scheme version 1 exists today; Lumos says the number
  may change, so ignore versions you don't know.

Scheme v1 is the HMAC-SHA256 of the UTF-8 string `{ts}:{request body}`, keyed with the webhook's
signing secret, hex-encoded and compared in constant time. Lumos computes it over the body
**serialised as compact JSON**, with no whitespace between keys and values, and the body you
receive may include whitespace. Parse it and re-serialise it compactly before computing the
HMAC. In Python: `json.dumps(json.loads(body), separators=(",", ":"))`.

The timestamp is signed, so you can reject requests outside a window you choose. Lumos doesn't
name one.

## Implementation

### Node.js

```javascript
const crypto = require('crypto');

function safeEqual(a, b) {
  const ba = Buffer.from(String(a), 'utf8');
  const bb = Buffer.from(String(b), 'utf8');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function compactJson(rawBody) {
  return JSON.stringify(JSON.parse(rawBody)).replace(
    /[\u0080-\uffff]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')
  );
}

function verifyLumosSignature(rawBody, header, secret) {
  if (!secret || typeof header !== 'string') return false;
  const [tsPart, ...sigParts] = header.split(',');
  if (!tsPart || !tsPart.startsWith('ts=') || !/^\d+$/.test(tsPart.slice(3))) return false;
  const signatures = sigParts.filter((p) => p.startsWith('sig:v1=')).map((p) => p.slice(7));
  if (signatures.length === 0) return false;
  let compact;
  try { compact = compactJson(rawBody); } catch { return false; }
  const expected = crypto.createHmac('sha256', secret)
    .update(`${tsPart.slice(3)}:${compact}`, 'utf8').digest('hex');
  return signatures.some((sig) => safeEqual(sig, expected));
}
```

### Python

```python
import hashlib, hmac, json

def verify_lumos_signature(raw_body: bytes, header, secret) -> bool:
    if not secret or not header:
        return False
    ts_part, *sig_parts = header.split(",")
    if not ts_part.startswith("ts=") or not ts_part[3:].isdigit():
        return False
    signatures = [p[len("sig:v1="):] for p in sig_parts if p.startswith("sig:v1=")]
    if not signatures:
        return False
    compact = json.dumps(json.loads(raw_body), separators=(",", ":"))
    expected = hmac.new(secret.encode(), f"{ts_part[3:]}:{compact}".encode(), hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(expected.encode(), s.encode()) for s in signatures)
```

### Test vector

Lumos's page prints one: header
`ts=1694184183813,sig:v1=180fd37372087b41e47b7ca2c2ceb04900ed1be602835350383691e85c07e5e2`,
secret `webhook-signing-secret`, and a compact deprovisioning-style body. Every example's tests
check it, and check that a pretty-printed copy of the body still verifies.

## Custom Headers

Lumos also sends any custom header you add to the webhook, such as an `Authorization` token or
an API key. The examples check it too when `LUMOS_WEBHOOK_SECRET` is set, comparing the whole
value (don't strip a `Bearer ` prefix). Lumos suggests using both: the signature for
authenticity and integrity, the header so the endpoint can reject unauthenticated traffic early.

## Common Gotchas

- **Hashing the raw bytes.** Re-serialise as compact JSON first; a body with whitespace won't match otherwise.
- **Colon, not dot.** The message is `{ts}:{body}`, with `ts` exactly as printed in the header.
- **Several signatures.** The header can carry more than one `sig:v1`. Lumos's prose says all
  v1 signatures should be valid, while its sample code accepts a match on any one; the examples
  accept any one, which keeps working if more than one secret is ever in play.
- **Non-ASCII characters.** Lumos's Python sample uses `json.dumps` defaults, which escape
  non-ASCII characters as `\uXXXX`. The Node.js examples do the same; JavaScript's
  `JSON.stringify` alone doesn't. Lumos's page doesn't show a non-ASCII example, so check a real
  delivery with an accented name if your directory has them.
- **Unsaved webhooks.** Lumos signs **Test Webhook** requests only after the webhook is saved.
- **Constant-time compare.** `timingSafeEqual` throws on unequal lengths, so check lengths first.
- **Fail closed.** With no secret configured, reject everything.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| 401 on every request | `LUMOS_WEBHOOK_SIGNING_SECRET` is from another webhook, or unset while `LUMOS_WEBHOOK_SECRET` doesn't match |
| 401 only from Test Webhook | The webhook wasn't saved before testing, so the request is unsigned |
| 401 after a framework parses the body | You hashed a re-encoded body that differs from Lumos's compact form; read the raw body and re-serialise it yourself |
| 401 but the header secret looks right | Missing or extra `Bearer ` prefix in `LUMOS_WEBHOOK_SECRET` |
| Task shows Failed in Lumos, your logs show success | Reply wasn't a `204` or a JSON `response` value, or took longer than 15 seconds |
| Delivery fails with no request | The URL is HTTP, redirects, or resolves to a private address |
