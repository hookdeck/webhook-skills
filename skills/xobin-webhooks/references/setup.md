# Setting Up Xobin Webhooks

## Prerequisites

- A Xobin account with API access (your company API key, sent in request headers to the Xobin API)
- A public HTTPS endpoint that accepts `POST`

## Which Secret Signs Xobin Webhooks?

Paste the custom secret from your Xobin webhook settings, or your company API key if you didn't set one.

- If you set a `secret` when configuring the webhook, Xobin signs with that value.
- If you omitted it, Xobin signs with your **company API key**.
- The settings API never returns the raw secret, only `has_secret: true|false`. Keep your own copy.
- Assessment and AI interview workflow webhooks are signed with the company API key.

Store the value as `XOBIN_WEBHOOK_SECRET` (and, if you use Hookdeck, paste the same value into the Xobin source's signing secret field). It is used as UTF-8 bytes, never decoded.

## Register Your Endpoint (Track Applicants)

Track applicant webhooks are configured through the Xobin API.

1. Set the **company-wide default** for all tracks:

   ```http
   POST /tracks/settings/webhooks
   ```
   ```json
   {
     "webhook": {
       "status": true,
       "url": "https://your-app.example.com/webhooks/xobin",
       "secret": "optional-custom-signing-secret"
     }
   }
   ```

   `POST` replaces the whole config; `PATCH` updates only the fields you send (for example `{ "webhook": { "status": false } }` to disable it).

2. Optionally **override one track** with a different URL, secret or status:

   ```http
   PUT /tracks/<track_id>/webhook
   ```
   ```json
   {
     "webhook": {
       "status": true,
       "url": "https://your-app.example.com/webhooks/xobin",
       "secret": "track-specific-signing-secret",
       "inherit": false
     }
   }
   ```

   Send `{ "webhook": { "inherit": true } }` (or `DELETE` the override) to fall back to the company default.

3. Check the effective config with `GET /tracks/<track_id>/webhook`. Resolution order: the per-track override when present with `inherit: false`, otherwise the company default. Nothing is delivered when the effective config is disabled or has no URL.

If a track uses its own secret, verify that track's deliveries with that secret, not the company default.

## Assessment and AI Interview Workflows

In the Xobin dashboard, open an assessment's (or AI interview's) settings via the three-dots menu, then the **Workflows** tab. Enable the webhook types you want (start, submission, and for assessments, updates), paste your URL, and use **Send Sample Response** (AI interviews: **Send Response**) to test delivery.

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 xobin --path /webhooks/xobin

# FastAPI
npx hookdeck-cli listen 8000 xobin --path /webhooks/xobin
```

Use the printed Hookdeck URL as the webhook `url`.

## Testing

Add a test applicant to a track (for example with Xobin's "Add a Track Applicant" API, or by submitting the public apply form) to trigger `tracks.applicant.completed`. For workflows, use the sample-response button on the Workflows tab.
