# Setting Up Paycor Event Notifications

## Prerequisites

- A Paycor developer account and an app in **AppCreator** ([developers.paycor.com](https://developers.paycor.com))
- The Data Access items for the events you want (e.g. *View Employee Information* for employee events)
- A publicly reachable endpoint that accepts unauthenticated `POST` requests (for local development: `npx hookdeck-cli listen 3000 paycor --path /webhooks/paycor`)

## Configure the Event Subscription

In AppCreator, open your app's **Event Subscriptions** tab:

1. **Event Notification URL**: the URL Paycor should send events to. It must accept `POST` without authentication (the signature is the authentication)
2. **Event Secret**: a random string **you generate** (e.g. `openssl rand -base64 48`). Paycor uses it as the HMAC key for `paycor-signature`
3. Turn on the events you need. Only events for enabled Data Access items are available

Subscribe to events before clients activate the app. If you add events after a client activated it, the client must re-activate.

## Store the Values Exactly

- `PAYCOR_EVENT_SECRET`: the Event Secret, used as UTF-8 text
- `PAYCOR_NOTIFICATION_URL`: the Event Notification URL **exactly** as entered in AppCreator (scheme, host, path, trailing slash, any query string). Behind Hookdeck, that is the Hookdeck source URL, because that is the URL Paycor signed

Paycor signs the URL as part of each notification. Paycor's C# sample reads it from the incoming request (`UriHelper.GetDisplayUrl(Request)`) and notes that it must match the Event Notification URL. Behind a load balancer, reverse proxy or tunnel, the URL your server sees is different (`http` instead of `https`, an internal host, a rewritten path), so the examples read it from configuration instead.

## Test With a Mock Event

Paycor's API has a **Mock Event Notification** endpoint that sends a sample event to a `NotificationURL` signed with a `NotificationSecret` you pass. Point it at your tunnel URL, with the same values as `PAYCOR_NOTIFICATION_URL` and `PAYCOR_EVENT_SECRET`. See the API reference on the developer portal.

## Changing the URL or Secret

When you change the Event Notification URL or Event Secret in AppCreator, update the environment variables at the same time: notifications signed with the old values will fail verification on the new configuration and vice versa.
