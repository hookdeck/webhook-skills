# How to Verify Finix Webhook Signatures

## How Does Finix Sign Webhooks?

Every event includes:

```
Finix-Signature: timestamp=1764948460, sig=0f0250ab7266dbe7a4d4cf7a502c9df1e76683cc739de289e30d0cc01bb8efd5
```

- Format: `timestamp=<epoch seconds>, sig=<hex>`
- Algorithm: HMAC-SHA256, lowercase hex output
- Signed content: the string `<timestamp>:<body>`, where the body is exactly as delivered (whitespace and line breaks included)
- Key: the webhook's `secret_signing_key`, used as a UTF-8 string, **not hex-decoded**

Finix's verification steps:

1. Read `Finix-Signature` and parse out `timestamp` and `sig`
2. Check the timestamp is recent, "for example, within 5 minutes/300 seconds"
3. Recompute the HMAC of `timestamp:body` and accept the event "if any provided signature exactly matches your computed value (case-insensitive compare or normalize to lowercase)", in constant time

The examples collect every `sig=` entry (the docs' "any provided signature" suggests there can be more than one, for example while a key rotates), lowercase them, and reject unknown keys and duplicate timestamps.

## About Finix's Worked Example

Finix's page publishes a key (`a1fc2b789d958e8a9a3517c9c8b129d5c2cecedfc68788345aaf9a5b2a859976`), a header (`timestamp=1764948460, sig=0f0250ab...efd5`) and a sample body. Computing `HMAC-SHA256(key, "1764948460:" + body)` over the sample body does **not** produce that `sig`: we tried the bash example's Jackson-style body (`"id" : ...`), the 2-space JSON body shown above it, compact JSON, trailing newlines, CRLF line endings, a millisecond timestamp, `.` and no separator, and a hex-decoded key. None matched, so the published body is probably not the exact payload that was signed. The tests in this skill therefore sign with the documented algorithm (`<timestamp>:<raw body>`, UTF-8 key) and use the documented key and timestamp only as inputs.

## Implementation

Finix doesn't document an SDK helper for webhook signatures; use the standard library.

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

function parseFinixSignature(header) {
  if (typeof header !== 'string' || header === '') return null;
  let timestamp = null;
  const sigs = [];
  for (const part of header.split(',')) {
    const [key, value, extra] = part.trim().split('=');
    if (extra !== undefined || value === undefined) return null;
    if (key === 'timestamp' && timestamp === null && /^\d+$/.test(value)) timestamp = value;
    else if (key === 'sig' && /^[0-9a-fA-F]{64}$/.test(value)) sigs.push(value.toLowerCase());
    else return null;
  }
  return timestamp !== null && sigs.length ? { timestamp, sigs } : null;
}

function verifyFinixSignature(rawBody, header, signingKey, now = Math.floor(Date.now() / 1000)) {
  const parsed = parseFinixSignature(header);
  if (!parsed) return false;
  const expected = Buffer.from(
    crypto.createHmac('sha256', signingKey).update(`${parsed.timestamp}:`).update(rawBody).digest('hex')
  );
  const matched = parsed.sigs.some((sig) => crypto.timingSafeEqual(Buffer.from(sig), expected));
  return matched && Math.abs(now - Number(parsed.timestamp)) <= 300;
}
```

### Python (FastAPI)

```python
import hashlib, hmac, re, time

def parse_finix_signature(header):
    if not header:
        return None
    timestamp, sigs = None, []
    for part in header.split(","):
        key, sep, value = part.strip(" \t").partition("=")
        if key == "timestamp" and sep and timestamp is None and re.fullmatch(r"\d+", value, re.ASCII):
            timestamp = value
        elif key == "sig" and sep and re.fullmatch(r"[0-9a-fA-F]{64}", value):
            sigs.append(value.lower())
        else:
            return None
    return (timestamp, sigs) if timestamp is not None and sigs else None

def verify_finix_signature(raw_body: bytes, header: str | None, signing_key: str) -> bool:
    parsed = parse_finix_signature(header)
    if not parsed:
        return False
    timestamp, sigs = parsed
    expected = hmac.new(signing_key.encode(), timestamp.encode() + b":" + raw_body, hashlib.sha256).hexdigest().encode()
    if not any(hmac.compare_digest(sig.encode(), expected) for sig in sigs):
        return False
    return abs(time.time() - int(timestamp)) <= 300
```

## The Empty Validation Request

Creating a webhook through the API makes Finix send an empty test event; the webhook is enabled only if your URL answers 2xx. Finix's docs don't say whether that request is signed. The examples:

- answer **200 without processing** when the body is empty **and** there's no `Finix-Signature` header
- verify an empty body that does carry a signature like any other request

Acknowledging an empty unsigned request reveals nothing and triggers no work, so it doesn't weaken verification.

## Basic and Bearer Authentication

Webhooks can carry `Authorization: Basic ...` or `Authorization: Bearer <token>` with credentials you set in `authentication`. Check the header in constant time if you configured it:

```javascript
const expectedAuth = Buffer.from(`Bearer ${process.env.FINIX_WEBHOOK_BEARER_TOKEN}`);
const auth = Buffer.from(req.headers.authorization || '');
const authorized = auth.length === expectedAuth.length && crypto.timingSafeEqual(auth, expectedAuth);
```

Finix calls this a layered check: use it together with `Finix-Signature`, not instead of it.

## Common Gotchas

- **The separator is a colon**: `<timestamp>:<body>`, not `<timestamp>.<body>`
- **The key is text.** `secret_signing_key` looks like hex; use its UTF-8 bytes
- **Use the raw bytes.** Finix pretty-prints its JSON; re-serialising changes it
- **Compare case-insensitively**, as Finix says, by lowercasing the received hex after validating it
- **Check the timestamp after the HMAC**, within 300 seconds; it's signed, so it can't be altered
- **Respond 401** to missing, malformed, mismatched or stale signatures; any non-2xx is retried up to 10 times

## How Does Hookdeck Verify Finix Webhooks?

Hookdeck's **Finix** source type checks `Finix-Signature` (`timestamp=<ts>, sig=<hex>` over `<timestamp>:<body>`) with the signing key you paste into the source. Verification on the source is optional. Hookdeck applies no timestamp window; the timestamp is only part of the signed content, so keep your own 300-second check if you want replay protection.

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Key hex-decoded, key of another webhook, or `.` used instead of `:` |
| Fails only for some requests | Body parsed or re-serialised before verifying |
| "Timestamp outside the tolerance window" | Server clock drift; sync with NTP |
| Creating the webhook fails with an empty-payload error | Your URL returned non-2xx to the empty validation request |
| Uppercase `sig` rejected | Compare after lowercasing, as Finix recommends |
