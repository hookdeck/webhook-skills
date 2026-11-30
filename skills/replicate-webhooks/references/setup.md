# Setting Up Replicate Webhooks

## Prerequisites

- Replicate account with API access
- Your application's webhook endpoint URL
- API token from Replicate dashboard

## Get Your Webhook Signing Secret

Replicate has one signing secret per user or organization. Fetch it from the API with
your API token:

```bash
curl -s -H "Authorization: Bearer $REPLICATE_API_TOKEN" \
  https://api.replicate.com/v1/webhooks/default/secret
```

The response is a JSON object with a single `key` field that starts with `whsec_`.
Store it in your environment variables; Replicate suggests caching it rather than
fetching it for every webhook.

## Register Your Webhook Endpoint

Webhooks are configured per prediction (or training) when you create it via the API.
There is no endpoint list in the dashboard:

```javascript
const replicate = new Replicate({
  auth: process.env.REPLICATE_API_TOKEN,
});

const prediction = await replicate.predictions.create({
  version: "d55b9f2d...",
  input: { prompt: "a painting of a sunset" },
  webhook: "https://your-app.com/webhooks/replicate",
  webhook_events_filter: ["start", "output", "logs", "completed"]
});
```

## Webhook Configuration Options

- **webhook**: Your endpoint URL, an HTTPS URL that doesn't redirect (Replicate doesn't follow redirects)
- **webhook_events_filter**: Array of events to receive (default: `output` and `completed`)
  - `start` - When prediction begins
  - `output` - When output is generated
  - `logs` - When logs are produced
  - `completed` - When prediction finishes (success/fail/cancel)

## Adding Custom Metadata

Replicate suggests query parameters to pass along your own IDs:

```javascript
webhook: "https://your-app.com/webhooks/replicate?userId=123&jobId=456"
```

## Local Development with Hookdeck CLI

For local testing, use the Hookdeck CLI instead of ngrok:

```bash
# Create a tunnel to your local server
npx hookdeck-cli listen 3000 replicate --path /webhooks/replicate
```

This provides:
- A public URL for your webhook endpoint
- Request inspection in the web UI
- Automatic retries and error handling
- No account required for basic usage

Example with a custom source name:
```bash
npx hookdeck-cli listen 3000 replicate-webhooks --path /webhooks/replicate
```

## Test Your Webhook

Create a test prediction with your webhook URL:

```javascript
const testPrediction = await replicate.predictions.create({
  version: "d55b9f2d...",
  input: { prompt: "test image" },
  webhook: "https://your-hookdeck-url.hookdeck.com",
  webhook_events_filter: ["completed"]
});
```

You should receive a webhook notification when the prediction completes. Replicate has
no test event or resend button, so each test needs a real prediction.

## Production Considerations

1. **Use HTTPS**: Required for production webhooks
2. **Verify signatures**: Always verify the webhook signature
3. **Handle retries**: Replicate retries only the terminal webhook, after a connection failure or a 4xx or 5xx, with the last retry about 1 minute after completion. Deduplicate on the `webhook-id` header
4. **Process async**: Handle webhooks quickly and process heavy work asynchronously
5. **Monitor failures**: Log and monitor webhook processing errors