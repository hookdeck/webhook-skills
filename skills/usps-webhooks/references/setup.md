# Setting Up USPS Webhooks

USPS webhooks are configured entirely through the **Subscriptions - Tracking
API** — there is no dashboard toggle. You create subscriptions programmatically
using an OAuth2 access token.

## Prerequisites

- A [USPS Developer Portal](https://developers.usps.com/) account and a
  registered application with the **Subscriptions - Tracking** and **Tracking**
  APIs enabled.
- Your app's **Consumer Key** and **Consumer Secret** (OAuth2 client
  credentials).
- A publicly reachable HTTPS **listener URL** for your webhook endpoint.
- A **Mailer ID (MID)** or the specific **tracking numbers** you want to watch.

## Step 1: Get an OAuth2 Access Token

Subscription management uses an OAuth2 token with the `subscriptions-tracking`
scope. The token endpoint is:

```
POST https://apis.usps.com/oauth2/v3/token
```

```bash
curl -X POST https://apis.usps.com/oauth2/v3/token \
  -H "Content-Type: application/json" \
  -d '{
    "grant_type": "client_credentials",
    "client_id": "YOUR_CONSUMER_KEY",
    "client_secret": "YOUR_CONSUMER_SECRET"
  }'
```

The response contains an `access_token`. This token is used **only** to create
and manage subscriptions. It is **not** sent with delivered notifications.

## Step 2: Create a Subscription

```
POST https://apis.usps.com/subscriptions-tracking/v3r2/subscriptions
```

USPS's MID example:

```bash
curl -X POST https://apis.usps.com/subscriptions-tracking/v3r2/subscriptions \
  -H "Authorization: Bearer ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "listenerURL": "https://myserver.com/listener",
    "secret": "MySecretKeyPhraseIs32BytesLength",
    "adminNotification": [{ "email": "user@example.com" }],
    "filterProperties": {
      "MID": "123456",
      "trackingEventTypes": ["ALL_UPDATES"]
    }
  }'
```

For a single item, use `"filterProperties": { "trackingNumber": "...", "trackingEventTypes": ["ALL_UPDATES"] }`.

Key fields:

| Field | Notes |
|-------|-------|
| `listenerURL` | Your HTTPS webhook endpoint (max 200 chars). At most **10 unique listener URLs** per Home CRID |
| `secret` | Exactly **32 characters**, used to compute the `X-HMAC` signature. Required by the 3.2 schema |
| `adminNotification` | One to three `{ "email": ... }` entries for status alerts (retry alerts, inactivity warnings) |
| `filterProperties.MID` or `.trackingNumber` | What to watch. A MID is 6 or 9 digits |
| `filterProperties.trackingEventTypes` | `ALL_UPDATES` (default, no package delays), `DELIVERY_ACTIVITY`, `PACKAGE_DELAYED`, and for MIDs `SCAN_EVENT_EXTRACT` |

`POST /subscriptions` checks for an existing identical subscription and doesn't
create a duplicate. Filter properties can't be edited later: create a new
subscription instead.

## Step 3: Choose Your Verification Strategy

Delivered notifications carry **no** OAuth token. USPS offers two **optional**
per-message verification mechanisms — use at least one:

1. **HMAC signature (recommended).** Provide a 32-char `secret` (the 3.2 schema
   requires one, though USPS's overview calls HMAC optional). USPS sends
   `Base64(HMAC-SHA256(secret, timestamp + payload))` in the `X-HMAC` header.
   See [verification.md](verification.md).
2. **IP allowlisting.** Restrict inbound traffic to the USPS source IP ranges at
   your firewall / load balancer. USPS does not publish those ranges in the
   Subscriptions API docs — obtain the current list from USPS directly and
   re-check it periodically.

> ⚠️ If you provide **neither** a `secret` **nor** an IP allowlist, there is
> **no** per-message verification at all — anyone who learns your listener URL
> can POST fake notifications. Always set a `secret`.

## Step 4: Store the Secret

Save the 32-char `secret` in your environment as `USPS_WEBHOOK_SECRET`. Your
handler needs it to verify every incoming notification.

```bash
USPS_WEBHOOK_SECRET=your_32_character_subscription_secret
```

## Managing Subscriptions

- **List / get / delete** subscriptions with `GET /subscriptions`,
  `GET /subscriptions/{subscriptionId}` and `DELETE /subscriptions/{subscriptionId}`.
- **Update** the listener URL, secret or status with
  `PUT /subscriptions/{subscriptionId}`. PUT and DELETE need the `ETag` from a GET
  in an `If-Match` header.
- If USPS gets no HTTP 200 for 24 hours, every subscription on that listener URL
  is `SUSPENDED` and pending notifications are discarded. Set `status` to
  `ENABLED` with PUT once your endpoint is healthy.
- Set `status` to `DISABLED` before planned downtime.
- A subscription with no traffic for **30 days** may be deleted (warning email at
  25 days). Recreate it as needed.

## Testing Locally

Use the Hookdeck CLI to receive notifications on your machine without deploying:

```bash
npx hookdeck-cli listen 3000 usps --path /webhooks/usps
```

Use the printed HTTPS URL as the `listenerURL` when you create the subscription.
Each new URL counts toward the 10-per-Home-CRID limit, so delete test
subscriptions when you're done. No account is required — the CLI creates a guest account and gives you a local
tunnel plus a web UI for inspecting requests.

## Full Reference

See the [USPS Subscriptions - Tracking API documentation](https://developers.usps.com/subscriptions-trackingv3r2)
for the complete subscription schema and management endpoints.
