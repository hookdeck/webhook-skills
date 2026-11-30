# Setting Up Twitter / X Webhooks

## Prerequisites

- An approved X developer account and an App in a Project in the
  [X Developer Console](https://developer.x.com/).
- The app's **OAuth 2.0 Client Secret** (recommended) for the CRC and
  signatures. An app that only has an OAuth 1.0 consumer secret (API Secret Key)
  can use that instead.
- The app's **OAuth 2.0 App Only Bearer Token**, to call `/2/webhooks`.
- A public **HTTPS** URL with **no port**, responding within **10 seconds**.

```bash
TWITTER_CLIENT_SECRET=your_client_secret
```

> The bearer token and user access tokens never sign anything.

## Register Your Webhook

```bash
curl -X POST "https://api.x.com/2/webhooks" \
  -H "Authorization: Bearer $BEARER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://your-domain.com/webhooks/twitter"}'
```

X sends a CRC to the URL straight away. If it fails, the request fails with
`CrcValidationFailed`. The response's `data.id` is the `webhook_id` you
subscribe with.

## Pass the CRC (Challenge-Response Check)

X sends `GET https://your-domain.com/webhooks/twitter?crc_token=<token>` when
the webhook is created, when you call `PUT /2/webhooks/:webhook_id`, and
periodically (X's quickstart says every hour; its introduction says every 30
minutes for a webhook that hasn't validated in the past 24 hours). Respond with:

```json
{ "response_token": "sha256=<base64 HMAC-SHA256(client_secret, crc_token)>" }
```

- A `2xx` with a wrong token, a `3xx` or an SSL error marks the webhook
  **invalid** at once.
- A `4xx`, `5xx` or timeout is transient; the webhook is marked invalid after 28
  hours without a pass.
- An invalid webhook gets no events. `PUT /2/webhooks/:webhook_id` re-checks it
  and re-enables it if the check passes. `GET /2/webhooks` shows `valid`.

## Subscribe to Events (X Activity API)

One subscription per event type and filter:

```bash
curl -X POST "https://api.x.com/2/activity/subscriptions" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "event_type": "profile.update.bio",
    "filter": { "user_id": "2244994945" },
    "webhook_id": "<WEBHOOK_ID>",
    "tag": "bio updates"
  }'
```

Public events (profile updates, `post.create`, `post.delete`,
`broadcast.start`, `broadcast.end`) can use the app's bearer token. Private
events need the user's access token with the matching scope. Subscriptions can
take `expires_at` and filter `qualifiers` such as `direction` and `post_id`.

| Tier | Maximum XAA subscriptions |
|------|---------------------------|
| Self-serve | 1,500 |
| Enterprise | 75,000 |
| Partner | 150,000 |

## Account Activity API (until February 28, 2027)

Existing AAA integrations subscribe each user to all activity with
`POST /2/account_activity/webhooks/:webhook_id/subscriptions/all`, using the
user's credentials. AAA allows 1 webhook and 3 subscriptions on Pay Per Use,
and 5+ webhooks and 5,000+ subscriptions on Enterprise. To migrate, create XAA
subscriptions on the same `webhook_id`, accept both payload shapes, then delete
the AAA subscriptions. See X's
[migration guide](https://docs.x.com/x-api/account-activity/migrate/aaa-to-xaa-migration).

## Recovering Missed Events

`POST /2/webhooks/replay` creates a job that re-sends events delivered or
attempted to the webhook in the past 24 hours.

## Testing Locally

`xurl webhook start` (from [xurl](https://github.com/xdevplatform/xurl)) opens a
temporary URL that answers the CRC and logs events.

To forward events to your own handler, create an **X** source named `twitter`
in your Hookdeck project with your app's client secret, and register its URL
with `POST /2/webhooks`. A Hookdeck X source answers the CRC itself. Then:

```bash
npx hookdeck-cli listen 3000 twitter --path /webhooks/twitter
```

Register one URL per X app: each app answers the CRC with its own secret.
