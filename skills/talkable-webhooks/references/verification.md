# How to Verify Talkable Webhook Signatures

## How Does Talkable Sign Webhooks?

Every Custom App request has an `x-talkable-signature` header:

```
x-talkable-signature: YmM0MmUyNjhjODVjNGEwNjcxZjk5NzUzNWU2NWYyZmU4NDJhOGM3MGU2YzI5ZDc5YmY0Y2I2YTY3NGVkZmE3OA==
```

- Algorithm: HMAC-SHA256
- Key: the Custom App's **webhook key**, as UTF-8 bytes
- Message: the **raw request body**; with **Add timestamp to signature** on, `<x-talkable-timestamp>.<raw body>`
- Encoding: the digest as **lowercase hex text** (64 characters), then **standard base64 of that text**: always 88 characters, `^[A-Za-z0-9+/]{86}==$`. Talkable's docs: "Talkable encodes the 64-character hex string, not the raw 32 digest bytes"

### Known Answers

Computed with the algorithm above, using the key and body from Talkable's own examples (`my_webhook_secret`, `{"email":"person@example.com","site_id":"1"}`). Talkable doesn't publish expected signatures; the examples in this skill test these values.

| Mode | Message | `x-talkable-signature` |
|------|---------|------------------------|
| Default | `{"email":"person@example.com","site_id":"1"}` | `YmM0MmUyNjhjODVjNGEwNjcxZjk5NzUzNWU2NWYyZmU4NDJhOGM3MGU2YzI5ZDc5YmY0Y2I2YTY3NGVkZmE3OA==` |
| Timestamp (`x-talkable-timestamp: 1762070400`) | `1762070400.{"email":"person@example.com","site_id":"1"}` | `ZGQ3YzkyMTgyMWJlZjAxOTdlZGYzMzBlOWU0NzVhZjczZTlhYjg2Nzc0MzdmN2E3N2Y4OWFkMmYzMDFhYzc4Nw==` |

## The Timestamp Option

With **Add timestamp to signature** on:

- Each request carries `x-talkable-timestamp`, the send time in Unix seconds (e.g. `1762070400`)
- The signed message is the timestamp, a dot, and the raw body
- Each delivery attempt, including a retry, gets a new timestamp
- Talkable recommends rejecting a timestamp more than **300 seconds** from your current time. The examples make that window opt-in: set `TALKABLE_WEBHOOK_TOLERANCE_SECONDS` to a positive number of seconds (for example `300`) to enable it; unset or `0` (the default) means no window. Behind Hookdeck, retries and replays resend the original timestamp, so leave the window off (or wide) there

Talkable's examples treat any `x-talkable-timestamp` header as signed, and accept requests without one until you set `REQUIRE_TIMESTAMP`. The examples in this skill do the same, driven by `TALKABLE_REQUIRE_TIMESTAMP=true`. Until you require it, a captured request without a timestamp can still be replayed. Check that the timestamp is digits only before using it.

A custom request header named `x-talkable-timestamp` (`headers[x-talkable-timestamp]`) is dropped while the option is on; with the option off it is sent unsigned and breaks verification here, so give custom headers other names.

## The Canonical JSON Option

**Canonical JSON body (RFC 8785)** makes Talkable send sorted, whitespace-free JSON and sign that string. The body is still exactly what was signed, so raw-body verification is unchanged. It exists for receivers that only see parsed JSON (Segment functions, Zapier, Make), which must rebuild the string with an RFC 8785 canonicalizer; JavaScript `JSON.parse` loses precision on large integers, and Python's `json.dumps` formats floats differently, so verify over the raw body whenever you can.

## Implementation

Talkable has no verification SDK; its docs show Ruby, Node and Python. The examples here follow them, plus format validation.

### Node.js (Express, Next.js)

```javascript
const crypto = require('crypto');

// toleranceSeconds: 0 = no timestamp window (the default); Talkable recommends 300
function verifyTalkableSignature(rawBody, header, timestamp, key, requireTimestamp = false, toleranceSeconds = 0) {
  if (typeof header !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(header)) return false;
  if (requireTimestamp && (timestamp === undefined || timestamp === null)) return false;
  let message = rawBody;
  if (timestamp !== undefined && timestamp !== null) {
    if (!/^\d+$/.test(timestamp)) return false;
    message = Buffer.concat([Buffer.from(`${timestamp}.`), rawBody]);
  }
  const hex = crypto.createHmac('sha256', key).update(message).digest('hex');
  const expected = Buffer.from(Buffer.from(hex).toString('base64'));
  const received = Buffer.from(header);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) return false;
  // Optional window, checked once the (signed) timestamp is verified
  return timestamp == null || toleranceSeconds <= 0 || Math.abs(Date.now() / 1000 - Number(timestamp)) <= toleranceSeconds;
}
```

### Python (FastAPI)

```python
import base64, hashlib, hmac, re, time

# tolerance_seconds: 0 = no timestamp window (the default); Talkable recommends 300
def verify_talkable_signature(raw_body, header, timestamp, key, require_timestamp=False, tolerance_seconds=0):
    if not header or not re.fullmatch(r"[A-Za-z0-9+/]{86}==", header, re.ASCII):
        return False
    if require_timestamp and timestamp is None:
        return False
    message = raw_body
    if timestamp is not None:
        if not re.fullmatch(r"\d+", timestamp, re.ASCII):
            return False
        message = timestamp.encode("ascii") + b"." + raw_body
    hex_digest = hmac.new(key.encode("utf-8"), message, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(header.encode("ascii"), base64.b64encode(hex_digest.encode("ascii"))):
        return False
    # Optional window, checked once the (signed) timestamp is verified
    return timestamp is None or tolerance_seconds <= 0 or abs(time.time() - int(timestamp)) <= tolerance_seconds
```

## Common Gotchas

- **Base64 of the hex text, not of the digest.** `digest('base64')` gives 44 characters and never matches
- **Use the raw bytes.** Talkable's docs: don't parse and re-serialise the JSON; key order, spaces and escaping change
- **The "Send sample payload" view is pretty-printed.** Verify against the body your endpoint received, not the displayed one
- **Turn the timestamp option on only after your receiver handles it**: a receiver that doesn't expect it rejects every request
- **Hookdeck and the timestamp option don't mix**: Hookdeck's Talkable source verifies only the default mode
- **Respond 401** for a missing, malformed or mismatched signature (or a stale timestamp, if you enable a window); **2xx** on success (failures can be retried)

## How Does Hookdeck Verify Talkable Webhooks?

Hookdeck's **Talkable** source type (`TALKABLE`) checks `x-talkable-signature` over the raw body with the webhook key you paste into the source. It does **not** verify the "Add timestamp to signature" mode, so leave that option off. Verification on the source is optional, and Hookdeck applies no timestamp window. If you verify the timestamp mode in your own endpoint behind Hookdeck instead, leave `TALKABLE_WEBHOOK_TOLERANCE_SECONDS` unset (or wide): Hookdeck retries and replays resend the original timestamp, so they would fall outside a 300-second window.

## How to Debug Verification Failures

| Symptom | Likely cause |
|---------|--------------|
| Every request fails | Wrong webhook key (another installation's, or copied before a reset) |
| Your value is 44 characters | You base64-encoded the raw digest; encode the hex string |
| Fails after enabling the timestamp option | Receiver ignores `x-talkable-timestamp`, or you set `TALKABLE_WEBHOOK_TOLERANCE_SECONDS` and the server clock is off by more than that |
| Fails only through Hookdeck | Timestamp option is on |
| Fails only for some payloads | Body parsed and re-serialised before verifying |
