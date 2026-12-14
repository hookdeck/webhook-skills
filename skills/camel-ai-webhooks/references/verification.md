# How to Verify camelAI Webhook Signatures

## How Does camelRun Sign Webhooks?

camelRun v2, camelAI's hosted agent runtime, signs every delivery with a single HMAC header. Four headers come with each POST:

| Header | Value |
|--------|-------|
| `X-CamelRun-Signature` | `t=<unixSeconds>,v1=<hmacSha256Hex>` |
| `X-CamelRun-Event` | The event type (for example `run.completed`) |
| `X-CamelRun-Delivery` | Unique event id (`evt_...`), stable across retries |
| `X-CamelRun-Timestamp` | Unix seconds, matching `t` in the signature |

The signature is computed as:

```
key       = the endpoint's signing secret, verbatim (UTF-8 bytes)
content   = "{t}.{raw request body}"
signature = hex(HMAC-SHA256(key, content))
```

Three things to get right, each of which changed from v1:

- **The digest is hex**, not base64.
- **The key is the secret verbatim.** There is no `whsec_` prefix to strip and nothing to base64-decode.
- **The event id is not signed.** The signed string has two parts (`t` and the body), not three.

Take `t` from the `X-CamelRun-Signature` header itself rather than from `X-CamelRun-Timestamp`. The two match, but only the former is the value the digest actually covers.

## Implementation

camelAI publishes its own reference verifier in the docs and does not ship a webhook SDK, so these examples mirror the published implementation. No dependency is needed beyond the standard library.

### JavaScript / TypeScript

```javascript
const { createHmac, timingSafeEqual } = require('node:crypto');

function verifyCamelRunWebhook(rawBody, signatureHeader, secret, maxAgeSeconds = 300) {
  if (!signatureHeader || !secret) return false;

  const parts = {};
  for (const part of signatureHeader.split(',')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    parts[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }

  const ts = parts.t;
  const sig = parts.v1;
  if (!ts || !/^[0-9]+$/.test(ts) || !sig) return false;
  if (!/^[0-9a-fA-F]+$/.test(sig) || sig.length % 2 !== 0) return false;

  // Pass null to drop the window entirely (see the Hookdeck section below).
  if (maxAgeSeconds !== null && Math.abs(Math.floor(Date.now() / 1000) - Number(ts)) > maxAgeSeconds) {
    return false;
  }

  const expected = createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
  const a = Buffer.from(sig, 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
```

### Python

```python
import hashlib, hmac, re, time

_DIGITS = re.compile(r"\A[0-9]+\Z")
_HEX = re.compile(r"\A[0-9a-fA-F]+\Z")


def verify_camel_run_webhook(raw_body: bytes, signature_header: str, secret: str,
                             max_age_seconds: int | None = 300) -> bool:
    if not signature_header or not secret:
        return False

    parts = {}
    for part in signature_header.split(","):
        key, sep, value = part.partition("=")
        if sep:
            parts[key.strip()] = value.strip()

    ts = parts.get("t", "")
    sig = parts.get("v1", "")
    if not ts or not _DIGITS.match(ts) or not sig:
        return False
    if not _HEX.match(sig) or len(sig) % 2 != 0:
        return False

    if max_age_seconds is not None and abs(int(time.time()) - int(ts)) > max_age_seconds:
        return False

    signed = ts.encode() + b"." + raw_body
    expected = hmac.new(secret.encode(), signed, hashlib.sha256).hexdigest()
    return hmac.compare_digest(sig.lower(), expected)
```

### Why Restrict `t` to Digits?

camelAI's published verifier parses `t` with `Number()` and then interpolates the **parsed** value back into the signed string. For a plain integer that is a no-op, so requiring `t` to be a run of digits makes these implementations byte-identical to camelAI's for every value a real delivery can carry — while removing any chance that a numeric round-trip (`1e9`, `1700000000.0`, leading zeros) silently changes the signed content. It is a hardening, not a deviation.

### Why Do Late Hookdeck Retries Fail?

`t` is inside the signed string, so it cannot be refreshed without invalidating the digest. Hookdeck retries and replays therefore resend the **original** timestamp, and a 5-minute freshness window rejects a retry that arrives later than that even though its signature is perfectly valid.

Both verifiers above take the window as a parameter for this reason: widen it, or pass `null` / `None` to drop it, and rely on event-id dedupe for replay protection instead. Dropping the window is the normal choice when you receive through Hookdeck, because Hookdeck already authenticates the delivery at its own edge.

## camelRun v1 (legacy)

Before v2, camelRun signed deliveries per [Standard Webhooks](https://www.standardwebhooks.com/):

| v1 header | Value |
|-----------|-------|
| `webhook-id` | The event id (`evt_...`) |
| `webhook-timestamp` | Unix seconds |
| `webhook-signature` | Space-separated `v1,<base64 HMAC-SHA256>` entries |

```
key       = base64_decode(secret without the "whsec_" prefix)
content   = "{webhook-id}.{webhook-timestamp}.{raw request body}"
signature = base64(HMAC-SHA256(key, content))
```

camelAI **no longer documents this scheme** — its webhooks page covers v2 only, and there is no surviving v1 webhooks page to check against. This section is kept so an existing v1 handler is recognisable, not as a current specification; treat it as historical. If you maintain a v1 endpoint, migrate it to v2.

Mapping v1 to v2:

| v1 | v2 |
|----|----|
| `webhook-id` | `X-CamelRun-Delivery` (and `id` in the body) |
| `webhook-timestamp` | `X-CamelRun-Timestamp`, and `t` inside `X-CamelRun-Signature` |
| `webhook-signature` (`v1,<base64>`) | `X-CamelRun-Signature` (`t=...,v1=<hex>`) |
| Key = base64-decoded `whsec_` tail | Key = secret verbatim |
| Signed `{id}.{timestamp}.{body}` | Signed `{t}.{body}` |
| `created` (Unix seconds) | `createdAt` (Unix **milliseconds**) |
| `POST /v1/webhooks` | `POST https://run.camelai.com/v2/webhooks` |

## Common Gotchas

- **Raw body.** Verify the exact bytes, before parsing. Use `express.raw({ type: '*/*' })`, `await request.text()` or `await request.body()`. Parsing and re-serialising JSON changes whitespace and key order and breaks the digest.
- **Don't decode the secret.** The v2 key is the secret string itself. Base64-decoding it (the v1 behaviour) produces a different key and fails every delivery.
- **Hex, not base64.** A base64 digest is the v1 encoding.
- **Two parts, not three.** v2 signs `{t}.{body}`. Including the event id is the v1 construction.
- **One secret per endpoint.** A staging endpoint's secret won't verify production deliveries.
- **Timestamp window.** `t` is signed, so Hookdeck retries keep the original (see above).
- **Dedupe on `id`.** Delivery is at least once and retries can reorder. Dedupe on `id` (equal to `X-CamelRun-Delivery`) and order by `createdAt` — **milliseconds** in v2.
- **Fail closed.** If the secret is unset, reject the request rather than skipping verification.

## How Do I Debug camelAI Verification Failures?

| Symptom | Likely cause |
|---------|--------------|
| Every request fails since upgrading | Still on the v1 scheme: base64 digest, base64-decoded key, or the three-part signed string. See the mapping table above |
| Every request fails | Wrong endpoint's secret, or the body was parsed before verification |
| Digest length mismatch | Comparing a hex string against raw digest bytes, or a base64 digest against a hex one |
| Fails only for retries or replays | The freshness window plus Hookdeck's original timestamp. Widen or drop `maxAgeSeconds` |
| Works for some bodies, fails for others | The raw body isn't reaching the verifier intact — check for body-parsing middleware ahead of the route |
| Missing headers | A proxy stripped `X-CamelRun-*`, or the request isn't from camelRun |
| `createdAt` looks like the year 57000 | It is Unix **milliseconds** in v2; v1's `created` was seconds |
