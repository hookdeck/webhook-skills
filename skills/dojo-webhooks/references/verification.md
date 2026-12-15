# How to Verify Dojo Webhook Signatures

## How Does Dojo Sign Webhooks?

Every webhook carries a `dojo-signature` header (Dojo sends it as `Dojo-Signature`; header names are case-insensitive):

```
dojo-signature: sha256=4B-49-F8-FE-25-A7-E6-7D-00-4F-A7-9C-F8-0B-63-00-C7-77-B4-F2-2D-E5-E1-22-84-FA-04-18-50-A1-76-FD
```

- Algorithm: HMAC-SHA256
- Key: the webhook secret's `value`, as UTF-8 bytes
- Signed content: the **raw request body bytes**, nothing else (no timestamp, no id)
- Encoding: `sha256=` then the 32 digest bytes as **uppercase hex pairs joined by `-`** (the .NET `BitConverter.ToString` format): always 102 characters, matching `^sha256=[0-9A-F]{2}(-[0-9A-F]{2}){31}$`

### Dojo's Worked Example (Test Vector)

Dojo's docs publish this example, and every example in this skill tests against it:

- Secret: `PDYkJQq6sESYHp_zJuTTBQ`
- Body (compact, no spaces or line breaks):
  `{"id":"evt_hnnHxIKR_Uy6bhZCusCltw","event":"payment_intent.created","accountId":"acc_test","createdAt":"2022-02-01T13:07:41.8667859Z","data":{"paymentIntentId":"pi_vpwd4ooAPEqyNAQe4z89WQ","paymentStatus":"Created","captureMode":"Auto"}}`
- Signature: `sha256=4B-49-F8-FE-25-A7-E6-7D-00-4F-A7-9C-F8-0B-63-00-C7-77-B4-F2-2D-E5-E1-22-84-FA-04-18-50-A1-76-FD`

The docs show the body pretty-printed but warn that the signature is computed over the compact form. Real deliveries are signed over whatever bytes Dojo sends, so always verify the raw body.

## Implementation

Dojo's .NET SDK has `WebhookPayloadUtils.ReadPayload(body, secret, signatureHeader)`; there is no Node or Python verification helper, so the examples verify manually with the standard library.

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

const SIGNATURE_FORMAT = /^sha256=[0-9A-F]{2}(?:-[0-9A-F]{2}){31}$/;

function verifyDojoSignature(rawBody, header, secret) {
  if (typeof header !== 'string' || !SIGNATURE_FORMAT.test(header)) return false;
  const digest = crypto.createHmac('sha256', secret).update(rawBody).digest('hex').toUpperCase();
  const expected = Buffer.from('sha256=' + digest.match(/../g).join('-'));
  const received = Buffer.from(header);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
```

`rawBody` is a `Buffer` of the bytes as received: `express.raw({ type: '*/*' })` in Express, `Buffer.from(await request.arrayBuffer())` in Next.js.

### Python (FastAPI)

```python
import hashlib, hmac, re

SIGNATURE_FORMAT = re.compile(r"sha256=[0-9A-F]{2}(?:-[0-9A-F]{2}){31}", re.ASCII)

def verify_dojo_signature(raw_body: bytes, header: str | None, secret: str) -> bool:
    if not header or not SIGNATURE_FORMAT.fullmatch(header):
        return False
    digest = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).digest()
    expected = "sha256=" + "-".join(f"{b:02X}" for b in digest)
    return hmac.compare_digest(header.encode("ascii"), expected.encode("ascii"))
```

`raw_body` comes from `await request.body()`.

## Common Gotchas

- **Not plain hex.** `digest('hex')` gives `4b49f8fe...`; Dojo sends `4B-49-F8-FE-...`. Uppercase it and join the byte pairs with `-`
- **Keep the `sha256=` prefix** when comparing (or strip it from both sides)
- **Use the raw bytes.** Never `JSON.parse`/`JSON.stringify` before verifying; the worked example only matches the compact body
- **The secret is text.** Use the secret's `value` as UTF-8; don't base64- or hex-decode it
- **Validate the format first**, then compare in constant time (`crypto.timingSafeEqual` after a length check, `hmac.compare_digest`)
- **Respond 401** for a missing, malformed or mismatched signature. Dojo retries any 4xx/5xx up to 12 times, so a misconfigured secret produces a burst of retries
- **Dedupe on `id`**: retries resend the same event

## How Does Hookdeck Verify Dojo Webhooks?

Hookdeck's **Dojo** source type (`DOJO`) checks `dojo-signature` with the same secret value. It strips the dashes and compares the hex case-insensitively, so it also accepts a lowercase digest. Verification on the source is optional, and Hookdeck applies no timestamp window because Dojo signs none.

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong secret (sandbox vs production, or an old secret after rotation) |
| Your digest looks right but never matches | Missing `sha256=` prefix, lowercase hex, or no dashes |
| Worked example fails | Body was pretty-printed: sign the compact JSON |
| Fails only for some events | Body parsed and re-serialised before verifying |
| `timingSafeEqual` throws | Buffers of different lengths: check length first |
