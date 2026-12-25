# How to Verify Refgrow Webhook Signatures

## How Does Refgrow Sign Webhooks?

```
X-Refgrow-Signature: sha256=4f2c8a1b9d3e7f0a6c5b8d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a
```

- Algorithm: HMAC-SHA256, lowercase hex, with a `sha256=` prefix
- Signed message: the raw request body bytes, nothing else
- Key: the webhook's signing secret as a UTF-8 string, `whsec_` prefix included
- `X-Webhook-Signature` carries the same digest without the prefix, for older integrations

There is no Refgrow SDK for verification, so the examples verify manually.

## Implementation

```javascript
const match = /^sha256=([0-9a-fA-F]{64})$/.exec(signatureHeader ?? '');
const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
const ok = match !== null && crypto.timingSafeEqual(Buffer.from(match[1], 'hex'), expected);
```

```python
match = re.fullmatch(r"sha256=([0-9a-fA-F]{64})", signature_header or "")
expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).digest()
ok = match is not None and hmac.compare_digest(bytes.fromhex(match.group(1)), expected)
```

Steps in the examples:

1. Return 500 if the secret isn't configured, so a missing variable never accepts requests.
2. Require `sha256=` and exactly 64 hex characters **before** decoding. `Buffer.from(sig, 'hex')` silently drops bad characters.
3. Compare in constant time.
4. Parse the JSON only after the check passes.

## Replay Protection

Refgrow signs only the body and sends no signed timestamp header. The body's `timestamp` is Unix seconds and is covered by the signature, so you can check its age if you need to. Hookdeck retries and replays resend the original body, so a fixed window would reject late redeliveries. Deduplicating on `X-Refgrow-Delivery` covers normal duplicates. That header isn't signed, so also make handlers idempotent on the resource id (`conversion.id`, `payout.id`).

## Common Gotchas

- **`whsec_` looks like Svix, but isn't:** don't strip the prefix or base64-decode the rest, and don't use the `svix` or `standardwebhooks` libraries.
- **Raw body:** don't parse JSON before verifying. Use `express.raw({ type: '*/*' })`, `await request.arrayBuffer()` or `await request.body()`.
- **Prefix:** `X-Refgrow-Signature` includes `sha256=`. Compare the digest after it.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Secret of another webhook, prefix stripped, secret decoded, or body parsed before verifying |
| Only some requests fail | A proxy or middleware changes the body |
| No signature header | The webhook has no secret, a proxy strips the header, or the request isn't from Refgrow |
