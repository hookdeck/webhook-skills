---
name: carbium-webhooks
description: >
  Receive and verify Carbium webhooks (Solana). Use when setting up a Carbium
  webhook handler, debugging webhook-signature verification, or handling
  finalized Solana transactions, the short form of a large transaction and
  test deliveries.
license: MIT
metadata:
  author: hookdeck
  version: "0.1.0"
  repository: https://github.com/hookdeck/webhook-skills
---

# Carbium Webhooks

## When to Use This Skill

- How do I receive Carbium webhooks?
- How do I verify a Carbium webhook signature (`webhook-signature`)?
- How do I get a POST when a Solana address is used in a transaction?
- Why is my Carbium webhook signature verification failing?
- What does `truncated: true` mean in a Carbium webhook body?
- How do I test a Carbium webhook?

## Verification (core)

Carbium signs the Standard Webhooks way. `webhook-signature` holds `v1,` plus the base64
**HMAC-SHA256** of `{webhook-id}.{webhook-timestamp}.{raw body}`. The key is the base64 text
after `whsec_`, **decoded**. Always verify the **raw body**, never re-serialized JSON.

Carbium's packages check it (npm `@carbium/sdk`, PyPI `carbium`):

```javascript
const { verifyWebhook } = require('@carbium/sdk/webhooks');

// Throws when no signature matches. Infinity turns the package's 300 s window off (see below).
const [tx] = await verifyWebhook(rawBody, req.headers, process.env.CARBIUM_WEBHOOK_SECRET, {
  toleranceSeconds: Infinity,
});
```

```python
import math, os
from carbium.webhooks import verify_webhook

# Raises CarbiumError when no signature matches
tx = verify_webhook(raw_body, request.headers, os.environ["CARBIUM_WEBHOOK_SECRET"], tolerance_seconds=math.inf)[0]
```

No package for your language? The check by hand is in
[references/verification.md](references/verification.md).

> **Timestamp window is opt-in:** Carbium advises refusing a `webhook-timestamp` more than
> 300 seconds off. Hookdeck retries and replays resend the **original** timestamp, so a fixed
> window rejects late redeliveries. The examples skip the check unless
> `CARBIUM_WEBHOOK_TOLERANCE_SECONDS` is a positive number (`300` for Carbium's advice).
> Either way, dedupe on `webhook-id`.

> **For complete handlers with tests**, see [examples/express/](examples/express/), [examples/nextjs/](examples/nextjs/), [examples/fastapi/](examples/fastapi/).

## What Arrives

There is **no event type field**. The body is a JSON array of one item, in one of three forms:

| Form | How to tell | What to do |
|------|-------------|------------|
| Finalized transaction | `transaction` and `meta` are set, as `getTransaction` returns them | Read `transaction.signatures[0]`; it failed on chain when `meta.err` is not `null` |
| Short form, for a body past 65,536 bytes | `truncated: true`, with `signature` and `err` at the top level | Fetch the rest with `getTransaction` |
| Test delivery | `test: true`, and a `webhook-id` that starts with `evt_test_` | Answer 200 and stop: its signature is not a real one |

Delivery is at least once and unordered. Details: [references/overview.md](references/overview.md).

## Environment Variables

```bash
# The whole secret, whsec_ prefix included. Shown once, when the webhook is created or rotated
CARBIUM_WEBHOOK_SECRET=whsec_your_signing_secret
# Optional: how far webhook-timestamp may be off, in seconds (unset or 0 = no check)
CARBIUM_WEBHOOK_TOLERANCE_SECONDS=
```

## Setup

Webhooks need a paid Carbium plan (Dev, Business or Pro). Create one on the dashboard's Webhooks
tab at [carbium.sh](https://carbium.sh) or with `POST https://carbium.sh/v1/webhooks`. The URL must
be public HTTPS on port 443. Details: [references/setup.md](references/setup.md).

## Local Development

For local webhook testing, run the Hookdeck CLI via `npx` — no install required:

```bash
npx hookdeck-cli listen 3000 carbium --path /webhooks/carbium
```

No account required — the CLI creates a guest account on first run and provides a public HTTPS
URL and a web UI for inspecting requests. Use that URL as the webhook's `url`, then send a test
delivery. Express and Next.js examples use port `3000`; the FastAPI example uses `8000`.

## Resources

- [Overview](references/overview.md) - What Carbium webhooks are, the three body forms, delivery rules
- [Setup](references/setup.md) - Create the webhook, store the secret, send a test
- [Verification](references/verification.md) - Signature details, the check by hand, gotchas
- [Express Example](examples/express/) - Express.js implementation
- [Next.js Example](examples/nextjs/) - Next.js App Router implementation
- [FastAPI Example](examples/fastapi/) - Python FastAPI implementation

## Recommended: webhook-handler-patterns

We recommend installing the [webhook-handler-patterns](https://github.com/hookdeck/webhook-skills/tree/main/skills/webhook-handler-patterns) skill alongside this one for handler sequence, idempotency, error handling, and retry logic. Key references (open on GitHub):

- [Handler sequence](https://github.com/hookdeck/webhook-skills/blob/main/skills/webhook-handler-patterns/references/handler-sequence.md) — Verify first, parse second, handle idempotently third
- [Idempotency](https://github.com/hookdeck/webhook-skills/blob/main/skills/webhook-handler-patterns/references/idempotency.md) — Dedupe deliveries on `webhook-id`
- [Error handling](https://github.com/hookdeck/webhook-skills/blob/main/skills/webhook-handler-patterns/references/error-handling.md) — Return codes, logging, dead letter queues
- [Retry logic](https://github.com/hookdeck/webhook-skills/blob/main/skills/webhook-handler-patterns/references/retry-logic.md) — Provider retry schedules, backoff patterns

## Related Skills

- [helius-webhooks](https://github.com/hookdeck/webhook-skills/tree/main/skills/helius-webhooks) - Helius Solana webhooks (a shared header value, no signature)
- [quicknode-webhooks](https://github.com/hookdeck/webhook-skills/tree/main/skills/quicknode-webhooks) - Quicknode Streams and Webhooks
- [alchemy-webhooks](https://github.com/hookdeck/webhook-skills/tree/main/skills/alchemy-webhooks) - Alchemy Notify webhooks
- [coinbase-webhooks](https://github.com/hookdeck/webhook-skills/tree/main/skills/coinbase-webhooks) - Coinbase webhooks
- [circle-webhooks](https://github.com/hookdeck/webhook-skills/tree/main/skills/circle-webhooks) - Circle webhooks
- [svix-webhooks](https://github.com/hookdeck/webhook-skills/tree/main/skills/svix-webhooks) - Svix, the same signed content with `svix-` headers
- [clerk-webhooks](https://github.com/hookdeck/webhook-skills/tree/main/skills/clerk-webhooks) - Clerk webhooks, signed the same way
- [webhook-handler-patterns](https://github.com/hookdeck/webhook-skills/tree/main/skills/webhook-handler-patterns) - Handler sequence, idempotency, error handling, retry logic
- [hookdeck-event-gateway](https://github.com/hookdeck/webhook-skills/tree/main/skills/hookdeck-event-gateway) - Webhook infrastructure that replaces your queue — guaranteed delivery, automatic retries, replay, rate limiting, and observability for your webhook handlers
