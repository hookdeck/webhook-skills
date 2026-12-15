# Setting Up Chatwork Webhooks

## Prerequisites

- A Chatwork account (webhooks are set per account, up to 5)
- A public `https://` endpoint that accepts `POST` (or a Hookdeck URL, see below)
- For room events: the room ID (the number after `#!rid` in the room's URL)

## Create the Webhook

1. Open the [webhook management screen](https://www.chatwork.com/service/packages/chatwork/subpackages/webhook/list.php) (in Chatwork: account menu → Integrations → Webhook).
2. Click **Create New**.
3. Enter a webhook name and your **Webhook URL**. It must start with `https://`; internationalized domain names must already be converted to ASCII (punycode).
4. Choose the event:
   - **Room event**: enter the room ID and tick **Message created** (`message_created`) and/or **Message updated** (`message_updated`).
   - **Account event**: delivers `mention_to_me` when someone mentions you in any room you're in.
5. Save.

## Get Your Signing Secret

Paste the webhook token from the webhook's edit page in Chatwork, exactly as shown. Chatwork signs with the token's base64-decoded bytes.

1. Open the webhook you created (its edit page).
2. Copy the **token** exactly as shown. It is a base64 string; don't decode it yourself.
3. Store it as `CHATWORK_WEBHOOK_SECRET`. The examples base64-decode it and use the bytes as the HMAC key. If you use Hookdeck, paste the same token as the Chatwork source's webhook secret.

Each webhook has its own token. If you run several webhooks against one endpoint, verify against each token or give each its own endpoint.

## Re-enabling a Disabled Webhook

Chatwork does not retry, and if deliveries keep failing it switches the webhook to disabled. Fix the endpoint, then enable the webhook again on its edit page.

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 chatwork --path /webhooks/chatwork

# FastAPI
npx hookdeck-cli listen 8000 chatwork --path /webhooks/chatwork
```

Use the printed `https://` Hookdeck URL as the Webhook URL. Hookdeck acknowledges Chatwork quickly and can retry or replay deliveries to your endpoint, which Chatwork itself never does.

## Testing

Chatwork has no "send test event" button. Post or edit a message in the watched room (room event), or have someone mention you (account event).
