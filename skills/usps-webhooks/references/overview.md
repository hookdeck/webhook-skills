# USPS Webhooks Overview

## What Are USPS Webhooks?

USPS delivers webhooks through the **Subscriptions - Tracking API (v3.2)**, part
of the USPS APIs that replaced the Web Tools APIs (retired January 25, 2026).
Instead of polling the Tracking API for every package, you create a
**subscription** that tells USPS where to send updates. When there is new scan
activity for the mailer ID or tracking number, USPS POSTs a **notification** to
your `listenerURL`.

The flow:

1. Get an OAuth2 access token (scope `subscriptions-tracking`) to call the
   management API.
2. `POST /subscriptions` with a `listenerURL`, a 32-char `secret`,
   `adminNotification` emails and `filterProperties` (a Mailer ID or a tracking
   number, plus `trackingEventTypes`).
3. USPS POSTs a notification envelope to your listener for each matching update.
4. You verify the `X-HMAC` signature, parse the payload, and process the update.

The OAuth token is used **only** to manage subscriptions. It is **not** sent
with delivered notifications. Per-message authenticity comes from the `X-HMAC`
signature and/or IP allowlisting.

Subscriptions - Tracking 3.0 (Legacy, `/subscriptions-tracking/v3`) uses the
same listener format and retires on **July 31, 2027**. The Subscriptions -
Adjustments API (USPS Ship postage adjustments, by CRID) also uses the same
envelope and signature.

## The Notification Envelope

USPS's Tracking Subscription Event example, with `payload` shortened here:

```json
{
  "subscriptionId": "123456789",
  "subscriptionType": "TRACKING",
  "timestamp": "2024-12-27T19:05:42.747Z",
  "payload": "{\"trackingNumber\":\"12345678\",\"status\":\"Delivered, Front Door/Porch\",\"trackingEvents\":[{\"eventCode\":\"01\",\"eventType\":\"Delivered, Front Door/Porch\",\"GMTTimestamp\":\"2025-02-07T17:55:12Z\"}]}"
}
```

| Field | Description |
|-------|-------------|
| `subscriptionId` | The subscription that produced this notification (required) |
| `subscriptionType` | The topic. `TRACKING` in both documented tracking examples (required) |
| `timestamp` | ISO-8601 time USPS generated the message. **Part of the signed content** (required) |
| `payload` | **Stringified JSON** with the tracking details. `JSON.parse()` after verifying. **Part of the signed content** (required) |
| `links` | Optional hypermedia links |

> **Thin payloads:** USPS suggests parsing the notification or calling back to
> the [Tracking API](https://developers.usps.com/trackingv3r2) for the full
> detailed set of events.

## Filters and Payload Shapes

USPS has no event-name enum. You choose what arrives with
`filterProperties.trackingEventTypes` when you create the subscription:

| Filter | Sends |
|--------|-------|
| `ALL_UPDATES` (default) | A message for any new tracking update. Does not include Package Delayed updates |
| `DELIVERY_ACTIVITY` | A message when the package is delivered, delayed, or action is needed (e.g. Schedule Redelivery or Pickup) |
| `PACKAGE_DELAYED` | A message when the package is delayed |
| `SCAN_EVENT_EXTRACT` | MID subscriptions only. All package updates in the Detailed Scan Subscription format |

There are two documented payload shapes, and **both carry
`subscriptionType: "TRACKING"`**:

| Shape | What the `payload` string contains |
|-------|------------------------------------|
| **Tracking Subscription Event** | Tracking summary for one item: `trackingNumber`, `status`, `statusCategory`, `statusSummary`, delivery-date expectations and a `trackingEvents` array |
| **Detailed Scan Subscription Event** | The same fields plus mailer and shipping detail such as `mailerID`, `mailerName`, `deliveryAddress`, `electronicFileNumber` and `productWeight` |

The filter is not sent on the notification and can't be edited after creation.
If your code needs to tell the shapes apart, record each subscription's filter
against its `subscriptionId`.

## Reading a Tracking Payload

- `status` is free text such as `Delivered, Front Door/Porch`. Don't switch on
  exact status strings.
- Each `trackingEvents[]` entry is a scan. `eventCode` values are listed in USPS
  Publication 199, Appendix G. `eventType` is the text description.
- `eventTimestamp` is local time (with `GMTOffset`); `GMTTimestamp` is UTC. USPS
  doesn't document delivery order, so compare `GMTTimestamp` before overwriting
  an item's status.
- There is no delivery ID. Store scans keyed on tracking number, `eventCode` and
  `GMTTimestamp` so a retried notification is a no-op.

## Retry, Suspension & Expiry Behavior

- **Only HTTP 200 counts.** If USPS does not receive an HTTP 200, it retries the
  notification for **24 hours**, emailing an alert after 2 hours and a final one
  after 24 hours. No timeout or retry spacing is documented.
- **Suspension.** After 24 hours without a 200, **all subscriptions to that
  listener URL** are suspended and pending notifications are discarded.
  Re-enable each with `PUT /subscriptions/{subscriptionId}` and status
  `ENABLED`. A listener URL that can't be reached or is invalid also sets the
  status to `SUSPENDED`.
- **Planned downtime.** USPS recommends setting the status to `DISABLED` if you
  know the endpoint will be down.
- **Inactivity.** After 30 days with no traffic USPS may delete a subscription,
  with a warning email at 25 days and a confirmation once deleted.
- **Listener limit.** At most **10 unique listener URLs** per Home CRID across
  all subscriptions; further subscription requests are rejected.

Respond `200` quickly, do heavy work asynchronously, and backfill from the
Tracking API after an outage. A gateway like Hookdeck can accept deliveries while
your service is down and retry to you.

## Full Event Reference

For the complete subscription and notification reference, see the
[USPS Subscriptions - Tracking 3.2 API documentation](https://developers.usps.com/subscriptions-trackingv3r2).
For the tracking payload fields, see the
[USPS Tracking 3.2 API documentation](https://developers.usps.com/trackingv3r2).
