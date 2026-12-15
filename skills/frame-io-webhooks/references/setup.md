# Setting Up Frame.io Webhooks

## Prerequisites

- A Frame.io V4 account and the `account_id` and `workspace_id` to watch
- An OAuth 2.0 access token from the Adobe Developer Console (legacy developer tokens and JWTs are not accepted by the V4 webhook endpoints)
- A public HTTPS endpoint that accepts `POST`

## Create the Webhook

Webhooks are created through the V4 API, one per workspace:

```bash
curl -X POST "https://api.frame.io/v4/accounts/$ACCOUNT_ID/workspaces/$WORKSPACE_ID/webhooks" \
  -H "Authorization: Bearer $FRAME_IO_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "data": {
      "name": "My integration",
      "url": "https://your-app.example.com/webhooks/frame-io",
      "events": ["file.ready", "file.upload.completed", "comment.created"]
    }
  }'
```

Subscribe only to the events you need: the per-account event limits apply to everything you subscribe to, and events over the limit are dropped.

Other operations: `GET /v4/accounts/{account_id}/workspaces/{workspace_id}/webhooks` (list), `GET /v4/webhooks/{webhook_id}` (show), `PATCH /v4/webhooks/{webhook_id}` (change `url`, `events` or `is_active`), `DELETE /v4/webhooks/{webhook_id}`.

## Get Your Signing Secret

Paste the signing secret Frame.io showed when you created the webhook.

The `secret` field is returned **only in the create response** (`data.secret`) and cannot be shown again or changed. Store it as `FRAME_IO_WEBHOOK_SECRET`, and if you use Hookdeck, paste it into the Frame.io source's signing secret field. If you lose it, delete the webhook and create a new one.

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 frame-io --path /webhooks/frame-io

# FastAPI
npx hookdeck-cli listen 8000 frame-io --path /webhooks/frame-io
```

No account required. Use the printed Hookdeck URL as the webhook `url` (create the webhook, or `PATCH` an existing one).

## Testing

Trigger a real event: with a `file.created` or `file.ready` subscription, upload a file to any project in the workspace. Frame.io's docs describe no test mode or test-event endpoint, so the example tests generate real signatures locally (and check Frame.io's published test vector).

## Migrated Legacy Webhooks

When an account migrates from legacy Frame.io to V4, its existing webhooks are disabled. Update the handler for the V4 payload (`account.id` added, `team` removed, `asset.*` split into `file.*` / `folder.*`), then set `is_active` back to true. You can review webhook status with the API or on the [webhook settings page](https://next.frame.io/settings/webhooks).
