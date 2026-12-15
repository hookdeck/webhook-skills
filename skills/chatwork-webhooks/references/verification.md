# How to Verify Chatwork Webhook Signatures

## How Does Chatwork Sign Webhooks?

Chatwork's docs require you to verify the signature **on every request**. The steps they give:

1. Base64-decode the webhook **token** (shown on the webhook's edit page). The decoded bytes are the secret key.
2. Take the HTTPS request body exactly as received.
3. Compute HMAC-SHA256 over the body with that key.
4. Base64-encode the digest and check that it equals the signature in the `X-ChatWorkWebhookSignature` header (or the `chatwork_webhook_signature` query parameter, which carries the same value).

```
signature = base64( HMAC-SHA256( key = base64_decode(token), msg = raw body ) )
```

| Where | Value |
|-------|-------|
| `X-ChatWorkWebhookSignature` header | Standard padded base64, 44 characters, no prefix (e.g. `G7Gt...yLQk=`) |
| `chatwork_webhook_signature` query parameter | The same value, URL-encoded (e.g. `G7Gt...yLQk%3d`) |

- The key is the **decoded** token bytes, not the token string.
- Only the body is signed. There is no timestamp, no URL and no prefix.
- Compare the whole value as one digest.

## Implementation

Chatwork does not ship an SDK function for webhook verification, so verify manually in every framework.

### Node.js

```javascript
const crypto = require('crypto');
const SIG_RE = /^[A-Za-z0-9+/]{43}=$/;
const TOKEN_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function decodeChatworkToken(token) {
  if (!token) return null;
  const t = token.trim(); // a pasted trailing newline is harmless to remove from the env value
  // Node's base64 decoder silently skips invalid characters, so validate first
  if (!TOKEN_RE.test(t) || t.length % 4 !== 0) return null;
  const key = Buffer.from(t, 'base64');
  return key.length > 0 ? key : null;
}

function verifyChatworkSignature(rawBody, signature, token) {
  if (!signature || !SIG_RE.test(signature)) return false;
  const key = decodeChatworkToken(token);
  if (!key) return false;
  const expected = crypto.createHmac('sha256', key).update(rawBody).digest('base64');
  // Both are 44 ASCII characters, so the lengths match
  return crypto.timingSafeEqual(Buffer.from(signature, 'latin1'), Buffer.from(expected, 'latin1'));
}
```

### Python

```python
import base64, binascii, hashlib, hmac, re
SIG_RE = re.compile(r"[A-Za-z0-9+/]{43}=")

def decode_chatwork_token(token):
    if not token:
        return None
    try:
        key = base64.b64decode(token.strip(), validate=True)
    except (binascii.Error, ValueError):
        return None
    return key or None

def verify_chatwork_signature(raw_body: bytes, signature, token) -> bool:
    if not signature or not SIG_RE.fullmatch(signature):
        return False
    key = decode_chatwork_token(token)
    if key is None:
        return False
    expected = base64.b64encode(hmac.new(key, raw_body, hashlib.sha256).digest())
    return hmac.compare_digest(expected, signature.encode("ascii"))
```

### Known-answer test

The examples' tests include this vector (computed with `openssl dgst -sha256 -mac HMAC`, not published by Chatwork). The body is the compact JSON of Chatwork's `mention_to_me` doc example, UTF-8 encoded.

| | |
|-|-|
| Token | `Y2hhdHdvcmstdGVzdC13ZWJob29rLXRva2VuLTAwMDE=` (base64 of `chatwork-test-webhook-token-0001`) |
| Body | `{"webhook_setting_id":"12345","webhook_event_type":"mention_to_me","webhook_event_time":1498028130,"webhook_event":{"from_account_id":123456,"to_account_id":1484814,"room_id":567890123,"message_id":"789012345","body":"[To:1484814]おかずはなんですか？","send_time":1498028125,"update_time":0}}` |
| Signature | `oCrvCvDGeT6RyS2dRN4puorw4kFFTdiFHbYlYwVhxxw=` |
| Wrong (token string used as key) | `RcAJA70FSS9E9esT9d5jm4gia6IX0y7tNcHQFB+HDpI=` |

## Header or Query Parameter?

Prefer the header. The examples fall back to the `chatwork_webhook_signature` query parameter only when the header is absent (for example, behind a proxy that drops custom headers). Frameworks URL-decode query values for you; don't decode twice. A `+` that arrives as a space means it wasn't percent-encoded on the way, and verification will fail.

## Replay Protection

No timestamp is signed, so there is no replay window to enforce. `webhook_event_time` is inside the signed body, but Hookdeck retries and replays resend the original body, so don't reject on its age. Deduplicate instead, on `webhook_setting_id` + `webhook_event_type` + `message_id` + `update_time`.

## Response Codes

- Missing, empty, malformed or mismatched signature: `401`.
- Token not configured (or not valid base64): `500`. This is a server misconfiguration, not a bad request.
- Chatwork's docs ask you to always return `200`. Only requests that fail verification get `401`; but if your configured token is wrong, every genuine delivery fails and Chatwork will soon disable the webhook, so check the logs after setup.
- Valid signature: `200` quickly (within 10 seconds, body ≤ 2,048 bytes), including for event types you don't handle. Chatwork never retries, and a high error rate makes it disable the webhook.

## Common Gotchas

- **Token not decoded.** Using the token string as the HMAC key is the classic failure: every request fails.
- **Raw body.** Express: `express.raw({ type: '*/*' })`. Next.js: `Buffer.from(await request.arrayBuffer())`. FastAPI: `await request.body()`. Parse JSON only after verification.
- **Re-serialized JSON.** Message bodies are usually Japanese; `JSON.stringify(JSON.parse(body))` or Python's `json.dumps` (which escapes non-ASCII by default) changes the bytes.
- **Global JSON middleware.** `app.use(express.json())` before the route consumes the body; mount the raw parser on the webhook route.
- **Header name.** Chatwork sends `x-chatworkwebhooksignature` (one word, no dashes between "ChatWork", "Webhook" and "Signature"). Node and Starlette lowercase header names; Next.js `headers.get()` is case-insensitive.
- **Validate before decoding.** Node's `Buffer.from(value, 'base64')` ignores invalid characters, so check the format first.
- **One token per webhook.** If several Chatwork webhooks post to one endpoint, each has its own token.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Token used as a string instead of its decoded bytes, wrong webhook's token, or body parsed before verifying |
| Fails only for some messages | Body re-serialized or decoded/re-encoded (non-ASCII text changes) |
| Fails only behind a proxy | Proxy changed the body or dropped the header (the query parameter may still be there) |
| Header missing entirely | Request didn't come from Chatwork, or a proxy stripped it |
| Webhook shows as disabled in Chatwork | Too many failed deliveries; fix the endpoint and re-enable it on the edit page |
