# Setting Up Mixmax Webhooks

## Prerequisites

- A Mixmax account on a plan with webhooks (all plans except Free)
- A public HTTPS endpoint that accepts `POST` (Mixmax refuses URLs that resolve to a private network)
- For the API route: a Mixmax API token (`X-API-Token`)
- For `call:recording-available`: workspace admin access and a workspace in the Calls API limited beta

## Get Your Signing Secret

Paste the signing secret (it starts with whsec_) that Mixmax showed when you saved the webhook. Webhook actions saved before Mixmax began signing have no secret until you rotate one; leave verification off for those.

Mixmax shows the full secret only once:

- **Rule webhook created with the API:** the `signingSecret` field of the `POST /v1/rules/{id}/actions` response.
- **Rotated secret:** the response to `PATCH /v1/rules/{id}/actions/{actionId}` with `{"rotateSigningSecret": true}`. Rotation switches immediately, so update your receiver right away.
- **Call recording webhook:** shown under **Admin center > API keys > Webhooks** when you save the URL. Regenerate it there if you lose it.

Later reads only return `signingSecretLastFour` and `signingSecretCreatedAt`.

Store it as `MIXMAX_WEBHOOK_SECRET` (and, if you use Hookdeck, paste it into the Mixmax source's signing secret). The examples in this skill reject unsigned deliveries, so give older actions a secret by rotating before you point them at these handlers.

## Register Your Endpoint

### Rule webhooks (most events)

In the app: **Rules** > create a rule with a trigger (for example **I finish a call** or an email event) > add a **Post to webhook** action with your URL.

With the API:

1. Create the rule paused:
   ```bash
   curl -X POST https://api.mixmax.com/v1/rules \
     --header "X-API-Token: <your token>" \
     --header "Content-Type: application/json" \
     --data '{"name": "Calls to my app", "trigger": {"type": "event", "eventName": "call:completed"}, "isPaused": true}'
   ```
2. Add the webhook action and store the returned `signingSecret`:
   ```bash
   curl -X POST 'https://api.mixmax.com/v1/rules/<rule_id>/actions' \
     --header "X-API-Token: <your token>" \
     --header "Content-Type: application/json" \
     --data '{"type": "postToWebhook", "webhookUrl": "https://example.com/webhooks/mixmax"}'
   ```
3. Turn the rule on: `PATCH /v1/rules/<rule_id>` with `{"isPaused": false}`.

Optional `httpHeaders` (`[name, value]` pairs) add your own headers. Keep `X-Mixmax-Webhook-Id`, `X-Mixmax-Timestamp` and `X-Mixmax-Signature` out of them.

### Call recording webhook

1. Open **Admin center > API keys** and find the **Webhooks** section.
2. Enter your URL and select **Call recording available** under **Events**.
3. Copy the signing secret.
4. Click **Save**, then **Send test event**. The test delivery is signed like a real one and has `"test": true`.

Each workspace has one URL for this event. It does not appear among your rules.

## Delivery Behavior

- Respond `2xx` within 30 seconds.
- A `404` pauses the rule (or webhook) at once, with no retries.
- Other failures are retried about every 5 minutes, up to 12 attempts in total; after the last failure Mixmax pauses the rule and emails the owner or workspace admins.
- Delivery is at least once and in no particular order.

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 mixmax --path /webhooks/mixmax

# FastAPI
npx hookdeck-cli listen 8000 mixmax --path /webhooks/mixmax
```

Use the printed Hookdeck URL as the webhook URL.
