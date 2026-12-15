# Setting Up Appwrite Webhooks

## Prerequisites

- An Appwrite project on Appwrite Cloud, or self-hosted Appwrite **2.8 or later** for the `X-Appwrite-Webhook-Signature-256` header
- A publicly reachable HTTPS endpoint (use `npx hookdeck-cli listen 3000 appwrite --path /webhooks/appwrite` for local development)

## Create a Webhook in the Console

1. Open your project's **Settings** page and select the **Webhooks** tab
2. Click **Create webhook**
3. Enter a **Name** and the **POST URL** of your endpoint
4. Click **Add an event** and choose events, for example `users.*.create` and `tablesdb.*.tables.*.rows.*.create`
5. Optionally enable **Certificate verification (SSL/TLS)** and set HTTP basic authentication credentials
6. Click **Create webhook**

## Get the Signature Key

The webhook's **signature key** is shown in the webhook's properties in the Console. Store it as `APPWRITE_WEBHOOK_SECRET` and use it as-is (UTF-8 text). Each webhook has its own key.

## Create a Webhook with a Server SDK

An API key with the `webhooks.read` and `webhooks.write` scopes can manage webhooks:

```javascript
import { Client, Webhooks, ID } from 'node-appwrite';

const client = new Client()
  .setEndpoint('https://<REGION>.cloud.appwrite.io/v1')
  .setProject('<PROJECT_ID>')
  .setKey('<YOUR_API_KEY>');

const webhooks = new Webhooks(client);
const result = await webhooks.create({
  webhookId: ID.unique(),
  url: 'https://example.com/webhooks/appwrite',
  name: 'My Webhook',
  events: ['users.*.create'],
  tls: true,
});
console.log(result.secret); // the signing key: returned only now, store it
```

## Rotate the Signature Key

`webhooks.updateSecret({ webhookId })` generates a new random key; pass `secret` (8-256 characters) to set your own, which lets you deploy the new key to your endpoint first for a zero-downtime rotation.

## Older Self-Hosted Versions

Self-hosted versions before 2.8 send only the deprecated `X-Appwrite-Webhook-Signature` (base64 HMAC-SHA1 of the webhook URL + body). Upgrade to get `X-Appwrite-Webhook-Signature-256`; the examples in this skill verify only the SHA-256 header.

## Test Your Endpoint

Trigger a subscribed event from the Console (create a user, add a row) and watch the request in the Hookdeck CLI's web UI. A failing webhook is paused after repeated failures: check the webhook's logs in the Console and re-enable it once fixed.
