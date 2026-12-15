# Setting Up Infisical Webhooks

## Prerequisites

- An Infisical project (Infisical Cloud or self-hosted) and permission to manage its webhooks
- A publicly reachable HTTPS endpoint (for local development: `npx hookdeck-cli listen 3000 infisical --path /webhooks/infisical`)

## Create the Webhook

1. Open the project and go to **Project Settings > Webhooks**
2. Click to add a webhook and choose the **General** type
3. Pick the **environment** and, optionally, a **secret path** (folder) to scope it
4. Enter your endpoint URL, e.g. `https://example.com/webhooks/infisical`
5. Enter a **secret key**. Choose a long random value (for example `openssl rand -hex 32`) and store the same value as `INFISICAL_WEBHOOK_SECRET`
6. Optionally, under **Advanced Settings**, select only the events you want (default: all supported events)
7. Save

## Why the Secret Key Matters

The secret key is optional in Infisical, but without it Infisical sends no `x-infisical-signature` header and anyone who knows your URL could post fake notifications. The examples in this skill reject unsigned requests with 401. The key is used as plain UTF-8 text; it is never hex- or base64-decoded.

## Test Your Endpoint

Click **Test** on the webhook. Infisical sends `{"event": "test", "project": {...}, "timestamp": ...}`, signed like any other event, and records whether your endpoint answered with success.

## Keep It Healthy

The webhooks list shows each webhook's last status and error. Infisical doesn't retry a failed delivery, so fix failing endpoints quickly and resync from the Infisical API if you might have missed changes.
