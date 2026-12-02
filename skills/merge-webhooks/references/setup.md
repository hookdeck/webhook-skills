# Setting Up Merge Webhooks

## Prerequisites

- A Merge account with access to the Webhooks configuration page
- A public HTTPS endpoint (use the Hookdeck CLI locally)

## 1. Create the Webhook

1. Open [Webhooks](https://app.merge.dev/configuration/webhooks) in the Merge dashboard and click **+Webhook**.
2. Enter your URL, such as `https://your-app.example.com/webhooks/merge`.
3. Pick the events: Linked Account linked, synced, deleted or issues, Common Model synced, changed data, deleted data, or the async operations.

Webhooks are shared across your Merge organization.

## 2. Copy the Signature Key

The **Security** module on the same Webhooks page shows your signature key. It's unique to your organization and covers every webhook. Set it as `MERGE_WEBHOOK_SIGNATURE_KEY`.

You can regenerate it if it leaks. Every receiver (and Hookdeck source) then needs the new key.

## 3. Send a Test Request

Click **Send test POST request** next to your URL. Merge's docs say it sends a sample payload, but Merge's own agent skill ([references/webhooks.md](https://github.com/merge-api/merge-unified-skills/blob/a88643cb6983171438adf769a1a6cd0d59c96dd2/skills/onboarding/references/webhooks.md)) says it sends a connectivity ping, `{"response": "Success! This URL will be notified."}`, with no `hook`. Make sure your handler returns `2xx` for it, and link a test account through Merge Link to see real `LinkedAccount.linked` and `LinkedAccount.sync_completed` events.

### Local testing with the Hookdeck CLI

```bash
npx hookdeck-cli listen 3000 merge --path /webhooks/merge
```

Use the printed URL for the webhook, then send a test request.

## Using Hookdeck

Create a source with the **Merge** source type and paste the signature key from the Security section. Hookdeck verifies the signature. Update the source as soon as you regenerate the key.
