# Setting Up Checkbook Webhooks

## Prerequisites

- A Checkbook account (sandbox or live) with access to the dashboard's developer settings
- A publicly reachable **HTTPS** endpoint (use `npx hookdeck-cli listen 3000 checkbook --path /webhooks/checkbook` for local development)

## Register Your Endpoint

1. Sign in to the Checkbook dashboard and open the **developer settings** page
2. Enter your **Webhook URL**: the public HTTPS URL that should receive events, e.g. `https://example.com/webhooks/checkbook`
3. Save. Checkbook sends every supported webhook type to that URL

## Get Your Webhook Key

The **webhook key** is shown on the same developer settings page. It is a string of letters and numbers, like `335b5728e25b582e88995fce207bff380`.

- It is tied to your account and **does not change** when API keys are generated or revoked
- If you can't see it, generate a new API key to temporarily view the webhook key again
- Store it as `CHECKBOOK_WEBHOOK_KEY` and use it as UTF-8 text (don't hex-decode it)
- Sandbox and production are separate environments with their own dashboards: use the key from the environment that sends the webhook

## Allowlist Checkbook's IPs (optional)

Webhooks are sent from `52.10.180.255` and `54.70.79.20`. An IP allowlist can complement, not replace, signature verification.

## Test Your Endpoint

Use the sandbox environment: create a payment or invoice there and watch for the `CHECK` or `INVOICE` webhook as its status changes. With the Hookdeck CLI running you can inspect each request and replay it while you develop.
