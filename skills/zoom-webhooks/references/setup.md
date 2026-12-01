# Setting Up Zoom Webhooks

## Prerequisites

- A Zoom account with permission to create/manage apps in the
  [Zoom App Marketplace](https://marketplace.zoom.us/)
- Your application's public webhook endpoint URL (e.g.
  `https://your-app.com/webhooks/zoom`). For local development, use the
  Hookdeck CLI tunnel (see below).

## Create an App and Enable Event Subscriptions

1. Go to the [Zoom App Marketplace](https://marketplace.zoom.us/) and sign in.
2. Click **Develop → Build App** and create (or open) a **General App** (or a
   Server-to-Server OAuth app, depending on your use case).
3. In the app configuration, open **Features** > **Access** and enable
   **Event Subscriptions**.
4. Add a new event subscription and set the **Event notification endpoint URL**
   to your endpoint (e.g. `https://your-app.com/webhooks/zoom`).
5. Click **Add Events** and select the events you want to receive, for example:
   - `Meeting → Start Meeting` (`meeting.started`)
   - `Meeting → End Meeting` (`meeting.ended`)
   - `Meeting → Participant/Host joined meeting` (`meeting.participant_joined`)
   - `Meeting → Participant/Host left meeting` (`meeting.participant_left`)
   - `Recording → All Recordings have completed` (`recording.completed`)
6. Save the subscription.

## Get Your Secret Token

1. On the app's **Features** > **Access** page, find the
   **Secret Token**.
2. Copy it into your environment as `ZOOM_WEBHOOK_SECRET_TOKEN`.

The Secret Token is the HMAC key used both to verify the `x-zm-signature`
header and to compute the `encryptedToken` in the URL validation handshake.
Keep it secret and rotate it if it leaks.

## Validate Your Endpoint

When you click **Validate** under the endpoint URL, and every 72 hours after that, Zoom sends an
`endpoint.url_validation` event. Your endpoint must respond within **3 seconds**
with:

```json
{
  "plainToken": "<plainToken from the request>",
  "encryptedToken": "<HMAC-SHA256(plainToken, secretToken) hex>"
}
```

The example handlers in this skill implement this handshake automatically. If
validation fails, Zoom won't save the subscription, and six failed revalidations
in a row disable it. Check that the route is public and that
`ZOOM_WEBHOOK_SECRET_TOKEN` matches the app's Secret Token.

## Local Development

Zoom only saves an endpoint URL that answers its validation check, and a plain
tunnel URL returns its own response rather than your handler's. In the Hookdeck
dashboard, create a source named `zoom` with the **Zoom** source type and your
Secret Token, so Hookdeck answers the check, then forward its events to your
machine:

```bash
npx hookdeck-cli listen 3000 zoom --path /webhooks/zoom
```

Use the source's URL as the **Event notification endpoint URL** in the Zoom App
Marketplace. Hookdeck verifies each delivery and forwards it to your local server.

## Testing Events

- Start or end a Zoom meeting to fire `meeting.started` / `meeting.ended`.
- Join/leave a meeting to fire `meeting.participant_joined` /
  `meeting.participant_left`.
- Record a meeting to the cloud to fire `recording.completed`.
- Clicking **Validate** again re-sends the `endpoint.url_validation` check.
