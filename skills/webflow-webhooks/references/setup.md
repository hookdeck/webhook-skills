# Setting Up Webflow Webhooks

## Prerequisites

- A Webflow account with an active site
- For signature verification: OAuth app or API access
- Your application's webhook endpoint URL (must be HTTPS in production)

## Two Ways to Create Webhooks

### 1. Via Webflow Dashboard (No Signature Verification)

⚠️ **Note**: Webhooks created through the dashboard do NOT include signature headers for verification.

You can add a webhook for a site in the Webflow dashboard without the API; see
[Webflow's help article](https://help.webflow.com/hc/en-us/articles/33961356296723)
for the steps. Use this only where you don't need to verify deliveries.

### 2. Via API (Recommended - Includes Signatures)

This method provides signature headers for secure verification.

#### Get Your API Credentials

**For OAuth Apps:**
1. Register a Webflow App with a Data Client and note its **Client ID** and **Client Secret**
2. The Client Secret is the signing key for every webhook the app creates

**For Site API Tokens:**
1. In the site's settings, open **Apps & integrations** and scroll to **API access**
2. Click **Generate API token** and choose the scopes you need (`sites:write` to create webhooks, plus the read scope for each trigger type)
3. Webhooks you create with the token after April 14, 2025 each get their own secret key

#### Create Webhook via API

```bash
curl -X POST https://api.webflow.com/v2/sites/{site_id}/webhooks \
  -H "Authorization: Bearer YOUR_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "triggerType": "form_submission",
    "url": "https://your-app.com/webhooks/webflow",
    "filter": {
      "name": "contact-form"
    }
  }'
```

`filter` is only supported for `form_submission`, and names the form to send.
Each trigger type allows up to 75 registrations per site.

Response (Webflow's example; `secretKey` is only present when you use a site token):
```json
{
  "id": "582266e0cd48de0f0e3c6d8b",
  "triggerType": "form_submission",
  "siteId": "562ac0395358780a1f5e6fbd",
  "workspaceId": "4f4e46fd476ea8c507000001",
  "createdOn": "2022-11-08T23:59:28.572Z",
  "lastTriggered": "2023-02-08T23:59:28.572Z",
  "filter": null,
  "url": "https://webhook.site/7f7f7f7f-7f7f-7f7f-7f7f-7f7f7f7f7f7f",
  "secretKey": "2b4acfd1c5518bf03c73a4889d197d77251353857c22694bf150b9e3402ba15f"
}
```

Save the `secretKey` field - this is your webhook signing secret.

## Required Scopes

Different webhook types require different API scopes:

Creating a webhook needs `sites:write`. Each trigger type also needs its read scope:

| Webhook Type | Required Scope |
|--------------|----------------|
| `form_submission` | `forms:read` |
| `ecomm_*` events | `ecommerce:read` |
| `collection_item_*` | `cms:read` |
| `page_*` events | `pages:read` |
| `site_publish` | `sites:read` |
| `comment_created` | `comments:read` |

The `user_account_*` webhooks were removed on January 29, 2026, so there is no
scope to request for them. See [overview.md](./overview.md#removed-event-types).

## Managing Webhooks

### List Existing Webhooks

```bash
curl -X GET https://api.webflow.com/v2/sites/{site_id}/webhooks \
  -H "Authorization: Bearer YOUR_ACCESS_TOKEN"
```

### Delete a Webhook

```bash
curl -X DELETE https://api.webflow.com/v2/webhooks/{webhook_id} \
  -H "Authorization: Bearer YOUR_ACCESS_TOKEN"
```

The Data API has no endpoint to update a webhook. To change its URL, delete it
and create a new one (a site-token webhook then gets a new `secretKey`).

## Testing Your Webhook

### 1. Local Development with Hookdeck

```bash
# Create a tunnel to your local server
npx hookdeck-cli listen 3000 webflow --path /webhooks/webflow
```

### 2. Test Events

**Form Submission Test:**
1. Add a form to your Webflow site and publish the site
2. Submit the form
3. Check your webhook endpoint logs

**CMS Event Test:**
1. Create or update a CMS item
2. Verify webhook delivery

## Environment Setup

Create a `.env` file for your application:

```bash
# For OAuth App webhooks
WEBFLOW_WEBHOOK_SECRET=your_oauth_client_secret

# For webhooks created via the API with a site token (after April 14, 2025)
WEBFLOW_WEBHOOK_SECRET=your_webhook_secret_key

# Optional: For making API calls
WEBFLOW_API_TOKEN=your_api_token
WEBFLOW_SITE_ID=your_site_id
```

## Troubleshooting

### Webhook Not Firing
- Check the webhook still exists: Webflow deactivates a webhook that keeps failing and emails you
- Verify your endpoint returns a 200 status without redirecting; any other response is a failure

### Signature Verification Failing
- Confirm you're using the raw request body (not parsed JSON)
- Check you're using the correct secret (OAuth client secret vs the webhook's `secretKey`)
- Verify headers are lowercase in your framework (some normalize to lowercase)
- Ensure timestamp is within 5-minute window

### Missing Headers
- Dashboard-created webhooks don't include signature headers
- Only webhooks created by an OAuth app, or with the API using a site token after April 14, 2025, have `x-webflow-signature` and `x-webflow-timestamp`

## Best Practices

1. **Always verify signatures** for webhooks that include them
2. **Validate timestamps** to prevent replay attacks
3. **Return 200 quickly** to avoid timeouts (process async if needed)
4. **Log raw payloads** during development for debugging
5. **Use HTTPS** for production endpoints
6. **Handle retries** - Webflow retries failed webhooks up to 3 times, 10 minutes apart