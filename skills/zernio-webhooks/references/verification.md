# How to Verify Zernio Webhook Signatures

## Which Format Is It?

Look at the headers. A delivery with `webhook-signature` is v2. A delivery with `X-Zernio-Signature` is v1. No delivery has both.

| | v2 | v1 |
|---|---|---|
| Algorithm | HMAC-SHA256 | HMAC-SHA256 |
| Signed content | `{webhook-id}.{webhook-timestamp}.{raw body}` | The raw body |
| Key, secret `whsec_` + base64 | The decoded bytes after `whsec_` | The whole secret as text |
| Key, any other secret | The whole secret as text | The whole secret as text |
| Header | `webhook-signature: v1,<base64>` (one or more, separated by spaces) | `X-Zernio-Signature: <lowercase hex>` (alias `X-Late-Signature`) |
| Signed | Always | Only when the webhook has a secret |

v2 follows [Standard Webhooks](https://www.standardwebhooks.com), so its libraries can verify a v2 delivery with a `whsec_` secret. They always reject old timestamps, and they do not read v1 deliveries. The examples verify manually to cover both.

## Implementation

See the `verify` functions in [SKILL.md](../SKILL.md#verification-core), and the complete handlers:

- [Express](../examples/express/src/index.js)
- [Next.js](../examples/nextjs/lib/verify.ts)
- [FastAPI](../examples/fastapi/main.py)

## Known Answers for v2

Use these to test your own function. Both use:

- `webhook-id`: `evt_3f0c1c2e6c4a4d3e9b1f2a7d8e9f0a1b`
- `webhook-timestamp`: `1798822800`
- Body: `{"id":"evt_3f0c1c2e6c4a4d3e9b1f2a7d8e9f0a1b","type":"post.published","apiVersion":2}`

| Secret | `webhook-signature` |
|--------|---------------------|
| `whsec_MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=` | `v1,ZF4st4gH/Xp0bxf5kBGRx8dfYzkhp+pKm24r5i/ou3M=` |
| `my-own-secret` | `v1,y2aDP7pZWV88rkUoaM5/OO/CvhLTd4VG7s0/knzE7aI=` |

## Common Gotchas

- **Use the raw body.** Parsing and re-serializing JSON changes bytes. In Express use `express.raw({ type: '*/*', limit: '1mb' })`, because events can be larger than the default limit of 100 KB; in Next.js use `await request.text()`; in FastAPI use `await request.body()`.
- **`v1,` is not the Zernio API version.** It is the version of the Standard Webhooks signature, and v2 deliveries carry it.
- **Decode the v2 secret.** The key is not the `whsec_...` text. In v1 it is, even for a secret that starts with `whsec_`.
- **Unsigned v1 deliveries.** A v1 webhook without a secret sends no signature. The examples answer `401`, and Zernio does not retry it.
- **A failed verification loses the event.** Zernio retries `408`, `429` and `5xx`, but no other `4xx`. After you fix the secret, redeliver the failed events.
- **Replays.** Deduplicate on the event id: retries and redeliveries keep it. v2 also signs `webhook-timestamp`, which is new on each attempt. Set `ZERNIO_WEBHOOK_TOLERANCE_SECONDS=300` to reject old ones. It is off by default because Hookdeck retries and replays resend the original timestamp. v1 signs no timestamp.
- **Timing-safe compare.** Use `crypto.timingSafeEqual` / `hmac.compare_digest`; `timingSafeEqual` throws on different lengths, so compare the lengths first.

## Debugging Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Always invalid | Wrong secret, or the body was parsed before verifying |
| v1 works, v2 is always invalid | The `whsec_` secret was used as text, or only the body was signed |
| Missing signature header | A v1 webhook without a secret; set one, or move it to v2 |
| Invalid only for some events | A proxy or middleware is modifying the body |
| Test event works, real ones fail | A different webhook (and secret) is subscribed to the real events |
| Valid signature, but `400` after a replay | `ZERNIO_WEBHOOK_TOLERANCE_SECONDS` is set and the timestamp is old |

Check attempts and response bodies with `GET /v2/webhooks/{webhookId}/deliveries?include=payload`.
