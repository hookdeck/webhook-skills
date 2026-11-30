# Setting Up Polar Webhooks

## Prerequisites

- A [Polar](https://polar.sh) organization (use [sandbox.polar.sh](https://sandbox.polar.sh) for testing)
- Your application's webhook endpoint URL (publicly reachable, or a tunnel — see Local Development)

## Register Your Endpoint

Webhook endpoints are configured per organization:

1. Go to your Polar **Organization Settings → Webhooks**.
2. Click **Add Endpoint**.
3. **URL** — enter your handler's URL, e.g. `https://your-app.com/webhooks/polar`.
4. **Format** — choose **Raw**. Only the Raw format sends the JSON payload with signature
   headers for verification. (Discord/Slack formats send channel messages, not verifiable
   payloads — if you paste a Discord or Slack webhook URL the format is auto-selected.)
5. **API Version** — the payload shape (defaults to `2026-10`). Match your SDK import.
6. **Events** — subscribe to the specific event types you want to receive (e.g. `order.paid`,
   `subscription.created`, `subscription.revoked`).
7. Click **Create webhook**.

## Get Your Signing Secret

Polar generates the secret when it creates the endpoint; you can't set your own. Open the
endpoint in **Settings → Webhooks** and click **Copy Secret**. It starts with `whsec_`, and the
endpoint page shows whether it signs with Standard Webhooks (secrets generated on or after
8 September 2026) or Polar's original scheme. **Reset Secret** generates a new one and stops the
old one working immediately. Store it as an environment variable:

```bash
POLAR_WEBHOOK_SECRET=your_webhook_signing_secret
```

This single secret is all you need to verify signatures — webhook verification does **not**
require a Polar API access token.

## Sandbox vs Production

Polar provides a separate **sandbox** environment at `sandbox.polar.sh` with its own
organizations, products, and webhook endpoints. Use it to test purchases, subscriptions, and
refunds without real charges. Sandbox and production have independent webhook secrets — make sure
`POLAR_WEBHOOK_SECRET` matches the environment you're testing against.

## Local Development

To receive webhooks on your machine, expose your local handler with a tunnel.

**Hookdeck CLI** (no account required, includes a request inspector):

```bash
npx hookdeck-cli listen 3000 polar --path /webhooks/polar
```

Use the URL it prints as your endpoint URL in the Polar dashboard.

**Polar CLI** (first-party):

```bash
polar webhook listen http://localhost:3000/webhooks/polar
```

It prints the secret it signs with; use that as `POLAR_WEBHOOK_SECRET` while you develop.
`polar webhook trigger order.created` sends a sample event through it.

## Test Your Endpoint

After saving an endpoint, trigger a real event (e.g. complete a sandbox checkout) or use the
endpoint's delivery logs in the dashboard to inspect attempts, responses, and retries.
