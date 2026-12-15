# Setting Up Talkable Webhooks (Custom App)

## Prerequisites

- A Talkable site with access to Site Settings → App Store (showing the webhook key requires write and PII access)
- A public **HTTPS** endpoint with a valid certificate. Talkable rejects `localhost` and private IPs, so use a tunnel such as `npx hookdeck-cli listen 3000 talkable --path /webhooks/talkable` for local development

## Install Custom App

1. Open **Site Settings → App Store**, find **Custom app** under *Apps available*, and click **Install**
2. Enter your **Endpoint URL** (and optionally an App name), then **Show next step**
3. Turn on the actions you need, add payload attributes and trigger criteria, then **Complete installation**
4. Keep the app **disabled** while testing; enable it when you're ready for automatic sending (enabling an action alone doesn't start sending)

Add a fixed-text attribute such as `action` = `referral_status_change` to each enabled action so your endpoint can tell them apart, and an id such as `event_id` = `{{ origin.id }}` for deduplication.

## Get the Webhook Key

1. Open the app in the App Store. In the **Settings** card, expand **Signature options** (after App name)
2. Click **Show**, then **Copy**: this is the webhook key. Store it as `TALKABLE_WEBHOOK_KEY`
3. Choose the signature options (both are off by default, and existing apps keep their current format):
   - **Canonical JSON body (RFC 8785)**: Talkable sends sorted, whitespace-free JSON. Raw-body verification works the same; it only matters for receivers that can't see the raw body
   - **Add timestamp to signature**: Talkable adds `x-talkable-timestamp` and signs `<timestamp>.<body>`. Update your receiver first; then set `TALKABLE_REQUIRE_TIMESTAMP=true`. **Leave this off if Talkable sends to Hookdeck**, whose Talkable source verifies only the default mode
4. Click **Save changes**

## Test Your Endpoint

Click **Send sample payload** next to an action. The result shows the request headers (`x-talkable-signature`, plus `x-talkable-timestamp` when that option is on) and the payload. The displayed payload is formatted for reading, so verify against the body your endpoint actually receives.

A sample is a real request, even while the app is disabled, but it skips trigger criteria; test those with real test events.

## Firewalls

If your endpoint is behind a firewall, allow Talkable's IP addresses (listed at the end of the [Custom App docs](https://docs.talkable.com/email_marketing_and_automation/custom_app.html)).
