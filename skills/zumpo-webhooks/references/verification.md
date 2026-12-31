# How to Verify Zumpo Webhook Signatures

This covers the native `zumpo` payload format, the only format for endpoints created with `POST /v1/webhooks`. Endpoints in the Zernio-compatible `zernio` format are signed differently (`X-Zernio-Signature` over the raw body, with no timestamp and no replay protection). For those, use the [zernio-webhooks](https://github.com/hookdeck/webhook-skills/tree/main/skills/zernio-webhooks) skill and the Hookdeck **Zernio** source.

## Two Signatures Arrive on Every Delivery. Verify One.

Every `zumpo`-format delivery is signed twice over the same body:

| Path | Headers | Who implements it |
|------|---------|-------------------|
| **A. Native (recommended)** | `x-zumpo-signature`, `x-zumpo-timestamp`, `x-zumpo-event-id` | All five official Zumpo SDKs; the docs lead with it |
| **B. Standard Webhooks** | `webhook-id`, `webhook-timestamp`, `webhook-signature` | Any [Standard Webhooks](https://www.standardwebhooks.com) library. The Hookdeck `zumpo` source verifies this one |

Zumpo's docs say: *"Verify one of the two signatures, not both."* Pick one path and make your handler depend only on it. Requiring both adds nothing (same secret, same body) and doubles the ways a delivery can be rejected.

The Standard Webhooks headers are sent "when the secret has that format (`whsec_...`), which every secret zumpo generates has". So they are present for every Zumpo-generated secret. If you set your own secret through `/v1/webhooks/settings` (the "Moving from Zernio" path, or a `PUT` that changes `secret`) and it is not in `whsec_` format, the `webhook-*` headers are not sent. Then verify the native `x-zumpo-signature` (Path A), or keep a `whsec_` secret if you verify through the Hookdeck `zumpo` source, which checks the Standard Webhooks headers.

## Path A: Native Signature

| Item | Value |
|------|-------|
| Signature header | `x-zumpo-signature`: lowercase hex, 64 chars |
| Timestamp header | `x-zumpo-timestamp`: Unix **seconds**, integer string |
| Event id header | `x-zumpo-event-id`: stable across retries and redeliveries |
| Algorithm | HMAC-SHA256 |
| Signed content | `{x-zumpo-timestamp}` + `.` + raw request body bytes |
| Key | The signing secret **string as issued, UTF-8, including `whsec_`** |
| Replay window | 300 seconds, checked in **both** directions: `abs(now - timestamp) > 300` rejects |

The key is the whole `whsec_...` string. Both official SDKs do this:

```ts
// @zumpo/sdk (dist/webhooks.js)
createHmac('sha256', input.secret)
  .update(`${input.timestampSeconds}.${input.rawBody}`, 'utf8')
  .digest('hex')
```

```python
# zumpo (zumpo/_webhooks.py)
hmac.new(secret.encode("utf-8"), str(timestamp_seconds).encode("ascii") + b"." + body, hashlib.sha256).hexdigest()
```

Do not strip the prefix or base64-decode the secret on this path. That rule belongs to Standard Webhooks (Path B).

### SDK Verification (preferred)

**Node.js / TypeScript** ([`@zumpo/sdk`](https://www.npmjs.com/package/@zumpo/sdk), Node 22+):

```javascript
const { constructWebhookEvent, ZumpoSignatureError } = require('@zumpo/sdk');

try {
  const event = constructWebhookEvent({
    rawBody,                 // string, exactly as received
    headers: req.headers,    // case-insensitive lookup of x-zumpo-signature / x-zumpo-timestamp
    secret: process.env.ZUMPO_WEBHOOK_SECRET,
    // toleranceSeconds: 300 (default)
  });
} catch (err) {
  if (err instanceof ZumpoSignatureError) return res.status(400).end();
  throw err;
}
```

`constructWebhookEvent` throws `ZumpoSignatureError` for a missing header, a malformed timestamp, a timestamp outside the window, a signature mismatch, or a body that is not JSON. `verifyWebhookSignature({ secret, timestampSeconds, rawBody, signature })` is the lower-level boolean check (signature and shape only, no window).

Zumpo's docs also mention a `constructTypedWebhookEvent` that returns a union narrowed by `event.type`. `@zumpo/sdk@0.4.0` on npm does not export it, so the examples use `constructWebhookEvent`.

**Python** ([`zumpo`](https://pypi.org/project/zumpo/), Python 3.9+):

```python
from zumpo import ZumpoSignatureError, construct_webhook_event

try:
    event = construct_webhook_event(raw_body=raw_body, headers=request.headers, secret=secret)
except ZumpoSignatureError:
    return Response(status_code=400)
```

`verify_webhook_signature(secret=..., timestamp_seconds=..., raw_body=..., signature=...)` is the boolean check.

**Other languages:** these SDKs implement the same check and the same two-sided five-minute window:

- Go ([`zumpo-go`](https://github.com/Zumpo/zumpo-go)): `zumpo.ConstructWebhookEvent`, and `zumpo.ConstructWebhookEventAny` (several secrets, for rotation)
- Rust ([`zumpo-rs`](https://github.com/Zumpo/zumpo-rs)): `construct_webhook_event`, and `construct_webhook_event_with_secrets` (rotation)
- PHP 8.2+ / Laravel ([`zumpo-php`](https://github.com/Zumpo/zumpo-php)): `Zumpo\Webhooks\WebhookSignature::constructEvent`

### Manual Verification

Node.js:

```javascript
const crypto = require('crypto');

function verifyZumpo(rawBody, signature, timestamp, secret, toleranceSeconds = 300) {
  // Shape first: timingSafeEqual throws on unequal lengths, which would be a DoS surface
  if (!/^[0-9a-f]{64}$/.test(signature || '')) return false;
  const ts = Number(timestamp);
  if (!Number.isInteger(ts)) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - ts) > toleranceSeconds) return false; // both directions

  const expected = crypto.createHmac('sha256', secret)  // whole whsec_ string, UTF-8
    // Sign the parsed integer, as both official SDKs do. Zumpo only emits canonical
    // integer strings, so this is the same bytes as the header either way.
    .update(`${ts}.${rawBody}`, 'utf8')
    .digest();
  return crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}
```

Python:

```python
import hashlib, hmac, re, time

def verify_zumpo(raw_body: bytes, signature: str, timestamp: str, secret: str, tolerance: int = 300) -> bool:
    if not re.fullmatch(r"[0-9a-f]{64}", signature or ""):
        return False
    # [0-9], not \d: reject non-ASCII digits outright rather than normalising them
    if not re.fullmatch(r"-?[0-9]+", timestamp or ""):
        return False
    ts = int(timestamp)
    if abs(int(time.time()) - ts) > tolerance:  # both directions
        return False
    # Sign str(int(...)) as the official SDK does
    expected = hmac.new(secret.encode("utf-8"), str(ts).encode("ascii") + b"." + raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)
```

Standalone receivers maintained by Zumpo (Next.js App Router, Express, Cloudflare Workers with WebCrypto, FastAPI, Go `net/http`) are in [Zumpo/webhook-samples](https://github.com/Zumpo/webhook-samples).

## Path B: Standard Webhooks

Zumpo's docs describe these headers as "the same delivery signed the Standard Webhooks way, so a ready-made library can verify it". They do not restate the algorithm, so use a Standard Webhooks library rather than writing it yourself:

```javascript
// npm install standardwebhooks
const { Webhook } = require('standardwebhooks');

const wh = new Webhook(process.env.ZUMPO_WEBHOOK_SECRET); // the whsec_ secret
const event = wh.verify(rawBody, {
  'webhook-id': req.headers['webhook-id'],
  'webhook-timestamp': req.headers['webhook-timestamp'],
  'webhook-signature': req.headers['webhook-signature'],
}); // throws on failure
```

```python
# pip install standardwebhooks
from standardwebhooks.webhooks import Webhook

event = Webhook(secret).verify(raw_body, dict(request.headers))  # raises on failure
```

For reference, the [Standard Webhooks spec](https://www.standardwebhooks.com) (not Zumpo's docs) defines the construction:

- signed content = `{webhook-id}.{webhook-timestamp}.` + raw body
- key = base64-decode of the secret after stripping `whsec_`
- digest = base64(HMAC-SHA256(key, signed content))
- `webhook-signature` = space-separated list of `v1,<base64>` entries; any one match passes

Note the two differences from Path A: base64 instead of hex, and a decoded key instead of the raw string. Mixing the two rules is the classic bug.

## Secret Rotation

Recreating an endpoint (the only way to change its URL or events on `/v1/webhooks`) issues a new secret, so expect a window where deliveries arrive signed with either secret. The Go and Rust SDKs accept several secrets. The TS and Python SDKs take one, so try each candidate yourself:

```javascript
function constructWithAnySecret(rawBody, headers, secrets) {
  let lastError;
  for (const secret of secrets.filter(Boolean)) {
    try {
      return constructWebhookEvent({ rawBody, headers, secret });
    } catch (err) {
      if (!(err instanceof ZumpoSignatureError)) throw err;
      lastError = err;
    }
  }
  throw lastError ?? new ZumpoSignatureError('No webhook secret configured.');
}
// constructWithAnySecret(rawBody, req.headers, [process.env.ZUMPO_WEBHOOK_SECRET, process.env.ZUMPO_WEBHOOK_SECRET_PREVIOUS])
```

Drop the old secret once the old endpoint is deleted and its retries have drained.

## Common Gotchas

1. **Raw body.** A body that was parsed and re-serialised can change key order or whitespace, and the signature no longer matches. Zumpo calls this "the most common reason a correctly-signed request gets rejected". Express: `express.raw()` (or the docs' `express.json({ verify: (req, _res, buf) => { req.rawBody = buf.toString(); } })`). Next.js: `await request.text()`. FastAPI: `await request.body()`.
2. **Verify, then parse.** Parsing first exposes your JSON parser to anyone who can reach the endpoint.
3. **The key keeps `whsec_` on Path A.** Stripping it or base64-decoding it is the Standard Webhooks rule (Path B) and produces a mismatch here.
4. **Seconds, not milliseconds.** `x-zumpo-timestamp` is Unix seconds. Compare it with `Math.floor(Date.now() / 1000)`.
5. **Two-sided window.** Use `abs(now - ts) > 300`. A one-sided `now - ts > 300` accepts any timestamp in the future, which "would let a sender with a fast clock keep a signature valid indefinitely".
6. **Shape-check before comparing.** `crypto.timingSafeEqual` throws on unequal lengths. Reject anything that is not 64 lowercase hex chars first.
7. **`x-zumpo-event-id` is not signed.** Only the timestamp and body are. Dedupe on the body's `id` (same value) after verification, or on the header only after the signature passed.
8. **`User-Agent: zumpo-webhooks/0` is not authentication.** The docs say receivers verify the signature, not the user agent.
9. **Wrong format.** If you see `X-Zernio-Signature` and an `event` field instead of `type`, the endpoint is in the `zernio` format. Switching an endpoint with `PUT /v1/webhooks/settings` re-sends the verification request in the new format, so deploy a receiver that accepts the new format **before** you switch.
10. **Reject with 400.** Zumpo's sample answers 400 because "a retry would fail in the same way". Any 4xx other than 408 and 429 is final, so Zumpo stops retrying.

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails, even the `webhook.test` probe | Wrong secret (a recreated endpoint has a new one; a team owner or admin in a panel session can re-read the current one with `GET /v1/webhooks/{webhookId}/credentials`), key stripped of `whsec_`, or a parsed body |
| Fails only in production behind a proxy or framework | Body was decoded or re-encoded before your handler, or a body parser ran first |
| Fails after the server has been running a while | Server clock drift beyond five minutes in either direction |
| Header missing | Endpoint is in the `zernio` format, or a proxy dropped `x-zumpo-*` headers |
| Redelivered event rejected | Redeliveries get a **new** signature timestamp. Verify the new headers, not cached ones |

Tools:

- [Webhook signature debugger](https://zumpo.io/tools/webhook-signature-debugger): paste the secret, timestamp, body and signature
- `POST /v1/webhooks/test` with `{"event": "<name>"}`: a sample with `test: true` and "the same headers and signature as a real delivery"
- `GET /v1/webhooks/logs`: each row has the event name and the exact `requestPayload` that was sent
