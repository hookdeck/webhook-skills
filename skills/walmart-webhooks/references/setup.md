# Setting Up Walmart Webhooks

## Prerequisites

- A Walmart Marketplace seller or approved Solution Provider account with API credentials (Client ID and Client Secret), used to get a `WM_SEC.ACCESS_TOKEN` for the Notifications API
- `view_only` or `full_access` delegated scope on the resource whose events you want (`no_access` can't subscribe)
- A public HTTP or HTTPS endpoint that answers within 3 seconds

## 1. Discover event types

Call [Get event types](https://developer.walmart.com/us-marketplace/reference/geteventtypes) (`GET /v3/webhooks/eventTypes`). Each entry has the `eventType`, `eventVersion` and `resourceName` you must subscribe with. Availability varies by account and program, so use exactly what it returns.

## 2. Choose credentials for your endpoint

Walmart issues no webhook secret. You choose a credential and put it in the subscription's `authDetails`:

```json
"authDetails": {
  "authMethod": "BASIC_AUTH",
  "authHeaderName": "Authorization",
  "userName": "choose_a_username",
  "password": "choose_a_long_random_password"
}
```

- `BASIC_AUTH`: Walmart sends the Base64 of `userName:password` in `authHeaderName`.
- `OAUTH`: give `authUrl`, `clientId` and `clientSecret`. Walmart posts `grant_type=client_credentials` to your `authUrl` (which must return 200 with `access_token` and `expires_in`) and sends `Bearer <access_token>` in `authHeaderName`. Walmart calls OAuth the recommended method.
- `HMAC`: `clientSecret` is the key for an HMAC-SHA256 of the body. Walmart doesn't publish the encoding.

You can also add static `headers`, which Walmart includes on every delivery.

## 3. Test the URL

Call [Test notification](https://developer.walmart.com/us-marketplace/reference/testnotification) (`POST /v3/webhooks/test`) with `eventType`, `eventVersion`, `resourceName`, `eventUrl` and the same `authDetails`. Walmart posts a sample event and reports success when your endpoint returns 200.

For local testing:

```bash
npx hookdeck-cli listen 3000 walmart --path /webhooks/walmart
```

Use the printed URL as `eventUrl`.

## 4. Create the subscription

```bash
curl --request POST \
     --url https://marketplace.walmartapis.com/v3/webhooks/subscriptions \
     --header 'WM_SEC.ACCESS_TOKEN: <access_token>' \
     --header 'WM_QOS.CORRELATION_ID: <uuid>' \
     --header 'WM_SVC.NAME: Walmart Marketplace' \
     --header 'content-type: application/json' \
     --data '{
  "events": [
    {
      "eventType": "ORDER_UPDATES",
      "eventVersion": "V1",
      "resourceName": "ORDER",
      "eventUrl": "https://example.com/webhooks/walmart",
      "authDetails": {
        "authMethod": "BASIC_AUTH",
        "authHeaderName": "Authorization",
        "userName": "choose_a_username",
        "password": "choose_a_long_random_password"
      },
      "status": "ACTIVE"
    }
  ]
}'
```

Notifications are sent only while `status` is `ACTIVE`. Use Update subscription (`PATCH /v3/webhooks/subscriptions/{subscriptionId}`) to change the URL, credentials or status, and Get all subscriptions to audit them.

## Migrating off the legacy order events

`PO_CREATED`, `PO_LINE_AUTOCANCELLED` and `INTENT_TO_CANCEL` are removed on **December 15, 2026**. Subscribe to `ORDER_UPDATES` (resource `ORDER`) and route on its sub-event, then delete the legacy subscriptions.

## Monitoring

Walmart emails account administrators when a subscription keeps failing ("Webhook Delivery Failure - Action Required"). Add the people who run the integration as administrators, and alert on your own 2xx rate.

## Full Documentation

- [Subscribe to an event notification](https://developer.walmart.com/us-marketplace/docs/subscribe-to-an-event-notification)
- [Create subscription](https://developer.walmart.com/us-marketplace/reference/createsubscription)
- [Troubleshooting and delivery health](https://developer.walmart.com/us-marketplace/docs/troubleshooting-and-delivery-health)
