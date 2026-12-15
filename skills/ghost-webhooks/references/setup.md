# Setting Up Ghost Webhooks

## Prerequisites

- A Ghost site (Ghost(Pro) or self-hosted) and an Administrator or Owner account
- A publicly reachable endpoint (for local development: `npx hookdeck-cli listen 3000 ghost --path /webhooks/ghost`)

## Create a Custom Integration and Webhook

1. In Ghost Admin go to **Settings > Advanced > Integrations**
2. Click **Add custom integration** and name it (for example "My app")
3. In the integration, click **Add webhook** and fill in:
   - **Name**: a label for you
   - **Event**: one event, e.g. *Post published*
   - **Target URL**: your endpoint. Add the event name for versions of Ghost before 6.45, e.g. `https://example.com/webhooks/ghost?event=post.published`
   - **Secret**: a long random value (for example `openssl rand -hex 32`). Store the same value as `GHOST_WEBHOOK_SECRET`
4. Save, then add one webhook per additional event (they can share the endpoint)

Some Ghost(Pro) plans limit custom integrations; when the limit applies, Ghost skips the webhooks of custom integrations.

## Why the Secret Matters

The secret field is optional, but without it Ghost sends no `X-Ghost-Signature` header and anyone who finds your URL can post fake events. The examples reject unsigned requests with 401. The secret is used as plain UTF-8 text.

## Which Ghost Version Am I On?

Every delivery has a `Content-Version: v6.x` header, and Ghost Admin shows the version in its About dialog. From 6.45.0 the body has a top-level `event` field; before that, use the `?event=` query parameter.

## Test Your Endpoint

Ghost has no "send test" button. Trigger the event: publish a draft post for `post.published`, add a member in Ghost Admin for `member.added`. The integration's webhook list shows when each webhook last fired and its last status.
