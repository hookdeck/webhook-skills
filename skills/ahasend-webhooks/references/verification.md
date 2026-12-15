# How to Verify AhaSend Webhook Signatures

## How It Works

AhaSend follows the [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md) signing scheme, with one important difference in how the secret is used.

| Item | Value |
|------|-------|
| Headers | `webhook-id`, `webhook-timestamp` (Unix seconds), `webhook-signature` |
| Signature header format | Space-separated `v1,<base64>` entries; accept if **any** `v1` entry matches |
| Algorithm | HMAC-SHA256, standard padded base64 (44 characters) |
| Signed content | `<webhook-id>` + `.` + `<webhook-timestamp>` + `.` + `<raw body bytes>` |
| HMAC key | **The whole secret string as UTF-8**, `aha-whsec-` (or `aha-rsec-`) prefix included |

From [AhaSend's security docs](https://ahasend.com/docs/api-reference/webhooks/security): "The HMAC key is the literal UTF-8 bytes of your webhook secret, exactly as returned when the webhook was created — including any prefix. Do not Base64-decode the secret and do not strip a prefix before signing."

```
signed_content = webhook_id + "." + webhook_timestamp + "." + raw_body
signature      = base64(HMAC-SHA256(key = utf8(AHASEND_WEBHOOK_SECRET), signed_content))
header         = "v1," + signature   (possibly several, separated by spaces)
```

## Implementation

### Manual verification (used by all three examples)

Node.js:

```javascript
const crypto = require('crypto');
const SIG_RE = /^[A-Za-z0-9+/]{43}=$/;

function verifyAhaSend(rawBody, id, timestamp, sigHeader, secret) {
  if (!id || !timestamp || !sigHeader || !secret) return false;
  // Build the message as bytes; header strings are latin1 in Node, so this keeps their exact bytes
  const signed = Buffer.concat([Buffer.from(`${id}.${timestamp}.`, 'latin1'), rawBody]);
  const expected = Buffer.from(
    crypto.createHmac('sha256', Buffer.from(secret, 'utf8')).update(signed).digest('base64')
  );
  return sigHeader.split(' ').some((entry) => {
    const comma = entry.indexOf(',');
    const sig = entry.slice(comma + 1);
    if (comma === -1 || entry.slice(0, comma) !== 'v1' || !SIG_RE.test(sig)) return false;
    const provided = Buffer.from(sig);
    if (provided.length !== expected.length) return false;
    try { return crypto.timingSafeEqual(provided, expected); } catch { return false; }
  });
}
```

Python:

```python
import base64, hashlib, hmac, re
SIG_RE = re.compile(r"[A-Za-z0-9+/]{43}=")

def verify_ahasend(raw_body: bytes, webhook_id, timestamp, sig_header, secret) -> bool:
    if not webhook_id or not timestamp or not sig_header or not secret:
        return False
    signed = b".".join([webhook_id.encode("latin-1"), timestamp.encode("latin-1"), raw_body])
    expected = base64.b64encode(hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).digest())
    for entry in sig_header.split(" "):
        version, sep, sig = entry.partition(",")
        if version == "v1" and sep and SIG_RE.fullmatch(sig):
            if hmac.compare_digest(sig.encode("ascii"), expected):
                return True
    return False
```

### Official SDK and Standard Webhooks libraries

These work if you configure them for a raw key, but each enforces a timestamp window (see below):

- **Node.js, `@ahasend/sdk`**: `new WebhookVerifier(secret, { toleranceSeconds })` from `@ahasend/sdk/webhooks`, then `await verifier.verify(headers, rawBody)` or `await verifier.parse(headers, rawBody)`. It uses the whole secret as the key. It requires a positive `toleranceSeconds` (default 300), so the window can only be made very large, not disabled; the examples verify manually so Hookdeck retries and replays, which resend the original timestamp, aren't rejected.
- **Node.js, `standardwebhooks`**: `new Webhook(secret, { format: 'raw' })`. The default constructor base64-decodes the secret and rejects every AhaSend delivery.
- **Python, `standardwebhooks`**: pass bytes, `Webhook(secret.encode('utf-8'))`. A `str` secret is base64-decoded (after stripping `whsec_`), which derives the wrong key.
- **Go**: `webhooks.NewWebhookVerifier(secret)` from `github.com/AhaSend/ahasend-go`, or `standardwebhooks.NewWebhookRaw([]byte(secret))`.

The examples in this skill verify manually so the timestamp check can stay off by default. Their tests include a known-answer vector that was checked against `@ahasend/sdk` 0.9.0.

## Timestamp Tolerance (Opt-In)

AhaSend recommends rejecting timestamps more than five minutes away. The examples **do not** check the timestamp by default: Hookdeck retries and replays (and your own manual redeliveries) resend the original `webhook-timestamp`, so a fixed window would reject legitimate retries.

To opt in, set `AHASEND_WEBHOOK_TOLERANCE_SECONDS` to a positive number of seconds (unset or `0` = off). The examples then reject a correctly signed request whose `webhook-timestamp` is more than that many seconds before or after now, with `401`. Deduplicate on `webhook-id` whether or not the window is on.

## Common Gotchas

- **Prefix stripped or secret base64-decoded.** The most common failure. Use the whole `aha-whsec-...` string as UTF-8 bytes.
- **Parsed body.** `express.json()`, `request.json()` or re-serializing changes the bytes. Use `express.raw({ type: '*/*' })`, `await request.arrayBuffer()` or `await request.body()`, and parse only after verifying.
- **Header values altered.** Use `webhook-id` and `webhook-timestamp` exactly as received; don't trim, parse or reformat the timestamp.
- **Only checking the first entry.** `webhook-signature` can carry several space-separated entries; any matching `v1` entry is valid. Skip unknown versions.
- **Non-constant-time compare.** Use `crypto.timingSafeEqual` (after a length check) or `hmac.compare_digest` on bytes.
- **Wrong ID for deduplication.** Use the `webhook-id` header, not the payload's `webhook_id` (which identifies the configured webhook).
- **Route vs webhook secret.** Inbound routes are signed with their own `aha-rsec-` secret; the algorithm is the same.

## Debugging Verification Failures

1. Confirm the secret starts with `aha-whsec-` (or `aha-rsec-` for a route) and is the one for this webhook. Each webhook has its own secret.
2. Log the length of the raw body and make sure no middleware parsed it first.
3. Save the raw body unmodified as `body.json`, then recompute by hand and compare with the value after `v1,`:

   ```bash
   { printf '%s.%s.' "$WEBHOOK_ID" "$WEBHOOK_TIMESTAMP"; cat body.json; } \
     | openssl dgst -sha256 -hmac "$AHASEND_WEBHOOK_SECRET" -binary | base64
   ```
4. If you use a library, check it is in raw-key mode and that its timestamp window isn't rejecting a retried or replayed delivery.
5. Behind a proxy, check that `webhook-*` headers are forwarded unchanged.
