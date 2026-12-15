# How to Verify Powens Webhook Signatures

## How Does Powens Sign Webhooks?

With an auth provider of type `hmac_signature` associated with a webhook, every delivery carries:

```
BI-Signature-Date: 2022-06-27T11:08:52.577831Z
BI-Signature: <base64>
```

```
BI-Signature = BASE_64( HMAC_SHA256( <METHOD> + "." + <endpoint> + "." + <date> + "." + <payload>, secret_key ) )
```

- `<METHOD>`: `POST`, in capitals
- `<endpoint>`: the listening URL endpoint, as a **path**; the docs' example uses `/v1/webhook-listener`
- `<date>`: the `BI-Signature-Date` header value, exactly as sent
- `<payload>`: the raw request body
- `secret_key`: the auth provider's `config.secret_key`, as UTF-8
- Encoding: standard base64 with padding (44 characters), no prefix

The docs' worked example: `BASE_64(HMAC_SHA256('POST./v1/webhook-listener.2022-06-27T11:08:52.577831Z.{"id": 1, "state": "done", ...}', secret_key))`.

**Query strings:** the docs don't say whether a query string is part of `<endpoint>`. The examples (and Hookdeck) sign the path without the query, so register webhook URLs without a query string.

## Implementation

Powens doesn't ship a verification SDK. Use the standard library.

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

const DATE_FORMAT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?$/;

function verifyPowens(rawBody, signature, date, path, secret) {
  if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return false;
  if (typeof date !== 'string' || !DATE_FORMAT.test(date)) return false;
  const expected = Buffer.from(
    crypto.createHmac('sha256', secret).update(`POST.${path}.${date}.`).update(rawBody).digest('base64')
  );
  const received = Buffer.from(signature);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

// path = new URL(process.env.POWENS_WEBHOOK_URL).pathname
```

### Python (FastAPI)

```python
import base64, hashlib, hmac, re

DATE_FORMAT = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?(?:Z|[+-][0-9]{2}:?[0-9]{2})?", re.ASCII)

def verify_powens(raw_body: bytes, signature, date, path: str, secret: str) -> bool:
    if not signature or not re.fullmatch(r"[A-Za-z0-9+/]{43}=", signature, re.ASCII):
        return False
    if not date or not DATE_FORMAT.fullmatch(date):
        return False
    message = f"POST.{path}.{date}.".encode("utf-8") + raw_body
    expected = base64.b64encode(hmac.new(secret.encode("utf-8"), message, hashlib.sha256).digest())
    return hmac.compare_digest(signature.encode("ascii"), expected)

# path = urllib.parse.urlsplit(os.environ["POWENS_WEBHOOK_URL"]).path
```

## Why Take the Path From Configuration?

Powens signs the path of the URL it called. Your server may see another one: a reverse proxy that strips a prefix (`/api/webhooks/powens` → `/webhooks/powens`), a tunnel, or Hookdeck, whose source URL path (`/abc123xyz`) differs from the destination path it forwards to. Configure the registered URL (`POWENS_WEBHOOK_URL`) and sign its path.

## Common Gotchas

- **Use the raw bytes.** Never `JSON.parse`/`JSON.stringify` the body before verifying
- **Dots are separators.** The date contains a `.` before the microseconds; that's part of the date value, sign it as sent
- **Validate the date's format** (ISO 8601) before use, so a value can't shift bytes between the date and the body
- **Base64, not hex.** Compare the whole base64 string after checking its format
- **No timestamp window is required.** Powens' retries ("flusher") can deliver data much later; dedupe on `id_webhook_data` instead
- **Compression:** verify the bytes as received (Express: `express.raw({ type: '*/*', inflate: false })`, which refuses gzipped bodies with 415; Next.js and FastAPI don't inflate). Powens doesn't document which bytes are signed when `webhooks.compression.enabled` is on, so keep it off until tested (see `setup.md`)
- **Respond 401** for a missing, malformed or mismatched signature

## How Does Hookdeck Verify Powens Webhooks?

Hookdeck's **Powens** source type verifies `BI-Signature` with the `secret_key` you paste into the source, signing the source URL's path without the query string. Create an `hmac_signature` auth provider, associate it with your webhooks, and register the Hookdeck source URL **exactly as shown**, with no query parameters added, as the webhook URL. Hookdeck applies no timestamp window: `BI-Signature-Date` is only part of the signed content. If your endpoint behind Hookdeck also verifies, set `POWENS_WEBHOOK_URL` to the Hookdeck source URL, since that is the URL Powens signed. Keep `webhooks.compression.enabled` **off** while Powens sends to Hookdeck, until you have tested it: Powens doesn't document which bytes are signed when the body is gzipped.

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| No `BI-Signature` header | The `hmac_signature` provider isn't associated with this webhook |
| Every request fails | `POWENS_WEBHOOK_URL` path differs from the registered URL, or wrong `secret_key` |
| Works directly, fails behind a proxy | The path was taken from the request instead of configuration |
| Fails only for some payloads | Body parsed or re-serialised before verifying |
| Fails only with compression on (415 in the Express example) | The body is gzipped and the signature covers other bytes than the ones you hashed: turn compression off |
