# Setting Up Scalr Webhooks

## Prerequisites

- A Scalr account with permission to manage integrations at the account scope
- A public HTTPS endpoint that accepts `POST` (use the Hookdeck CLI below for local development)

## Where Is the Scalr Signing Secret?

Paste the secret key you set on the webhook in Scalr.

There is no generated secret to copy: you choose the **secret key** when you create the webhook, and Scalr uses it to sign every delivery. Store the same value as `SCALR_WEBHOOK_SECRET` (and, if you use Hookdeck, paste it into the Scalr source's secret field).

## How Do I Create a Webhook in Scalr?

1. Go to the **account scope** and open **Integrations**, then **Webhooks**.
2. Create a webhook and set:
   - **URL**: your endpoint, e.g. `https://example.com/webhooks/scalr` (or the Hookdeck URL)
   - **Events**: `run:completed`, `run:errored`, `run:needs_attention` (any subset)
   - **Secret key**: a long random value; this is your signing secret
   - Optionally the **timeout** and **max attempts**
3. Optionally add static headers in the webhook's **Headers** tab.
4. **Assign the webhook to environments.** Only workspaces in assigned environments trigger it.

The same settings are available through the [Create Webhook integration](https://docs.scalr.io/reference/create_webhook_integration) API (`secret-key`, `events`, `url`, `timeout`, `max-attempts`) and the Terraform provider:

```hcl
resource "scalr_webhook" "example" {
  name         = "my-webhook"
  enabled      = true
  url          = "https://example.com/webhooks/scalr"
  secret_key   = var.scalr_webhook_secret
  timeout      = 15
  max_attempts = 3
  events       = ["run:completed", "run:errored", "run:needs_attention"]
  environments = ["env-xxxxxxxxxx"]
}
```

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 scalr --path /webhooks/scalr

# FastAPI
npx hookdeck-cli listen 8000 scalr --path /webhooks/scalr
```

Use the printed Hookdeck URL as the webhook URL in Scalr.

## How Do I Test a Scalr Webhook?

Trigger a run in a workspace of an assigned environment:

- A successful apply sends `run:completed`.
- A failing plan, a cancelled run or a policy failure sends `run:errored`.
- A run in a workspace without auto-apply (waiting for approval) sends `run:needs_attention`.

Then open the webhook's **Deliveries** tab to see the request and response, and resend a delivery if needed.
