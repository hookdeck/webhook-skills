# How to Verify Personio Webhook Signatures

## How Does Personio Sign Webhooks?

Every event delivery carries three headers:

```
X-Personio-Webhook-Timestamp:         2026-06-24T15:00:00Z
X-Personio-Webhook-Signature:         <hex_hmac>,<hex_hmac>
X-Personio-Webhook-Signature-Key-Ids: <secret_id>,<secret_id>
```

- `X-Personio-Webhook-Timestamp`: ISO-8601 UTC, seconds precision, `Z` suffix.
- `X-Personio-Webhook-Signature`: comma-separated **lowercase hex** `HMAC-SHA256(secret, "{timestamp}.{raw_body}")`, one entry per secret in use (two during a rotation grace window, one otherwise).
- `X-Personio-Webhook-Signature-Key-Ids`: the secret IDs that produced each signature, in the same order. Optional to use; the examples ignore it and try every entry.

| Property | Value |
|----------|-------|
| Algorithm | HMAC-SHA256 |
| Key | The signing secret, verbatim as UTF-8 bytes (no decoding) |
| Signed content | `{X-Personio-Webhook-Timestamp}` + `.` + raw body bytes |
| Encoding | Lowercase hex (64 characters per entry) |
| Multiple signatures | Comma-separated; accept if **any** matches |

## Implementation

Personio publishes no SDK verify function, so verify manually.

### Node.js

```javascript
const crypto = require('crypto');
const HEX64 = /^[0-9a-f]{64}$/;

function verifyPersonioSignature(rawBody, signatureHeader, timestamp, secret) {
  if (!signatureHeader || !timestamp || !secret) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(timestamp, 'latin1'), Buffer.from('.'), rawBody]))
    .digest();
  return signatureHeader.split(',').some((entry) => {
    if (!HEX64.test(entry)) return false; // validate before decoding
    try {
      return crypto.timingSafeEqual(Buffer.from(entry, 'hex'), expected);
    } catch {
      return false;
    }
  });
}
```

### Python

```python
import hashlib, hmac, re

HEX64 = re.compile(r"[0-9a-f]{64}")

def verify_personio_signature(raw_body: bytes, signature_header, timestamp, secret) -> bool:
    if not signature_header or not timestamp or not secret:
        return False
    message = b"".join([timestamp.encode("latin-1"), b".", raw_body])
    expected = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest().encode("ascii")
    return any(
        HEX64.fullmatch(entry) and hmac.compare_digest(entry.encode("ascii"), expected)
        for entry in signature_header.split(",")
    )
```

Respond `401` when the signature or timestamp header is missing or empty, an entry is malformed, or nothing matches. Parse the JSON only after the check passes.

## Published Test Vector

Use Personio's fixed example to unit-test a verifier (all three examples include it):

```
secret:        5e54aea2f2746789e0a569d6208f2cf40944b3ba262f344628816bd8ea20dc28
timestamp:     2026-06-24T15:00:00Z
body:          {"event":"ping"}
signed string: 2026-06-24T15:00:00Z.{"event":"ping"}
signature:     a8bf1302902ef5eb7e215be6609aa86462adeb7cbc378811801fea691e0f064d
```

```bash
printf '%s' '2026-06-24T15:00:00Z.{"event":"ping"}' \
  | openssl dgst -sha256 -hmac '5e54aea2f2746789e0a569d6208f2cf40944b3ba262f344628816bd8ea20dc28'
```

## Should I Check the Timestamp?

Personio's docs recommend rejecting requests outside a 5-minute window. The examples **do not** by default: Hookdeck retries and replays (and your own redeliveries) resend the original headers and timestamp, so a fixed window would reject legitimate retries. Set `PERSONIO_WEBHOOK_TOLERANCE_SECONDS` (for example `300`) to opt in; unset or `0` means off. The check parses the ISO-8601 timestamp and compares it with the current time, after the signature check. Make handlers idempotent either way.

## Common Gotchas

- **Raw body:** sign the exact bytes received. Use `express.raw({ type: '*/*' })`, `await request.arrayBuffer()` (Next.js) or `await request.body()` (FastAPI). `JSON.parse` + `JSON.stringify` changes whitespace and escapes and breaks the signature.
- **Secret decoding:** Personio-generated secrets look like hex, but the key is the 64-character string itself, not the 32 bytes it decodes to.
- **Timestamp string:** concatenate the header exactly as received. Re-formatting it (for example to `2026-06-24T15:00:00.000Z`) changes the signed string.
- **Separator:** a literal `.` between timestamp and body.
- **Comma list:** split on `,` and compare each entry; do not compare the whole header against one digest. During rotation the first entry may belong to either secret.
- **Hex case:** Personio sends lowercase hex; the examples reject other formats before comparing.
- **Timing-safe comparison:** use `crypto.timingSafeEqual` (Node, on equal-length buffers) or `hmac.compare_digest` (Python), never `===` / `==`.

## How to Debug Verification Failures

1. Confirm `PERSONIO_WEBHOOK_SECRET` is the `active_secret.value` from the latest `POST /v2/webhooks/{id}/signing-secret` (or creation) response, with no surrounding quotes or whitespace.
2. Check the `X-Personio-Webhook-Signature-Key-Ids` header against `GET /v2/webhooks/{id}` (`signing.active_secret.id`) to see which secret signed the request.
3. Run the published test vector through your verifier.
4. Log the length of the raw body you verify and compare with `Content-Length`; a mismatch means something parsed the body first.
5. Send `POST /v2/webhooks/{id}/ping` and inspect the request in the Hookdeck CLI web UI.
