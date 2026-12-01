# Setting Up Vercel Log Drains

## Prerequisites

- A Vercel team on a **Pro or Enterprise** plan (Log Drains are usage-billed)
- Owner/admin access to the team's settings
- Your application's HTTPS webhook endpoint URL (must be publicly reachable)

## Option A: Dashboard

1. Go to the Vercel **Dashboard** and select your team in the team switcher.
2. Open **Settings** → **Drains**.
3. Click **Add Drain** and choose the **Logs** data type.
4. Enter your endpoint URL (e.g. `https://your-app.com/webhooks/vercel-log-drains`).
5. Under **Additional configuration for logs**, choose:
   - **Sources**: `static`, `lambda`, `edge`, `build`, `external`, `firewall`,
     `redirect`.
   - **Environments**: `production` and/or `preview`.
   - **Sampling rules** (optional): per-environment percentage and path prefix.
6. Choose a **Custom Endpoint** destination and the **format**: `JSON` (array)
   or `NDJSON`.
7. (Optional) Add **custom headers** for extra authentication (e.g. an
   `Authorization` header your endpoint also checks).
8. Click **Create Drain**. Vercel tests the endpoint automatically (see
   "Endpoint Test" below).

## Get Your Signature Secret

Vercel auto-generates a **signature secret** for each drain. To find or rotate it:

1. In **Settings** → **Drains**, click **Edit** on your drain.
2. Copy the **signature secret** and store it as `VERCEL_LOG_DRAIN_SECRET` in
   your environment.

This secret keys the HMAC-SHA1 signature sent in the `x-vercel-signature` header.
See [verification.md](verification.md).

## Endpoint Test

When you create a drain with a custom endpoint in the dashboard, Vercel tests it
automatically, and the **Test** button runs the test again. Vercel's docs say the
endpoint should respond with `200 OK`. `vercel drains create` doesn't send a test
delivery.

- The docs don't say whether the test request is signed, so the example handlers
  answer a request with no `x-vercel-signature` with `200` and skip it.
- Vercel's Terraform provider also documents an `x-vercel-verify` response header
  holding a team code from `GET /v1/verify-endpoint`. The Drains docs don't
  mention it. Set it as `VERCEL_VERIFY` only if your setup needs it; the example
  handlers return it when it's set.

## Option B: REST API

Create a drain with the REST API `POST /v1/drains`. This body follows the
request Vercel's own Terraform provider sends for a log drain:

```bash
curl -X POST "https://api.vercel.com/v1/drains?teamId=$VERCEL_TEAM_ID" \
  -H "Authorization: Bearer $VERCEL_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "my-log-drain",
    "projects": "all",
    "schemas": { "log": { "version": "v1" } },
    "filter": {
      "version": "v2",
      "filter": {
        "type": "basic",
        "log": { "sources": ["lambda", "edge", "build", "static", "external", "firewall", "redirect"] },
        "deployment": { "environments": ["production", "preview"] }
      }
    },
    "delivery": {
      "type": "http",
      "endpoint": "https://your-app.com/webhooks/vercel-log-drains",
      "encoding": "json",
      "secret": "your_drain_signature_secret",
      "headers": { "Authorization": "Bearer optional-custom-token" }
    },
    "source": { "kind": "self-served" }
  }'
```

- `schemas` with `log` at version `v1` makes it a log drain.
- `delivery.encoding` is `json` or `ndjson`.
- `delivery.secret` is the signature secret used for `x-vercel-signature`. It's
  optional in the API, so always set it.
- `delivery.headers` are custom headers added to each delivery (send `{}` for
  none).
- Use `"projects": "some"` with `"projectIds": [...]` to limit the drain to
  specific projects.
- `POST /v1/drains/test` validates the same `schemas` and `delivery` with sample
  events before you create the drain.
- The CLI equivalent is `vercel drains create --name my-log-drain --type logs
  --url https://your-app.com/webhooks/vercel-log-drains --secret -`.

> The legacy `/v1/log-drains` and `/v2/integrations/log-drains` endpoints are
> **deprecated** — use `/v1/drains` with `dataType: "logs"`.

## Testing

- Use the **Test** button on the drain in the dashboard to send a test.
- Trigger real logs by deploying and making requests to your app.
- Locally, tunnel deliveries to your machine with the Hookdeck CLI:

  ```bash
  npx hookdeck-cli listen 3000 vercel-log-drains --path /webhooks/vercel-log-drains
  ```

## Reliability Notes

Vercel emails you and marks the drain **errored** if more than 80% of deliveries
fail or there are more than 50 failures in an hour. No timeout, retry schedule
or resend is documented, so store each batch before you answer and make your
handler idempotent using the log entry `id`.
