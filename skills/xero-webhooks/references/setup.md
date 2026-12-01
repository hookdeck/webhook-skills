# Setting Up Xero Webhooks

## Prerequisites

- A Xero account with access to the [developer portal](https://developer.xero.com/app/manage)
- A registered Xero app (OAuth2). Webhooks are configured **per app**.
- A publicly reachable HTTPS endpoint (use the [Hookdeck CLI](#local-testing) or ngrok for local development)

## Get Your Webhook Signing Key

1. Go to [developer.xero.com/app/manage](https://developer.xero.com/app/manage) and open your app.
2. Select the **Webhooks** tab.
3. Choose the event categories your app should receive (**Contacts**, **Invoices**, etc.).
4. Enter your **Delivery URL** (your endpoint, e.g. `https://your-domain.com/webhooks/xero`).
5. Save. Xero displays the **Webhook Key**: copy it and store it as `XERO_WEBHOOK_KEY`. Webhooks are configured per app, and the app receives events for every organisation connected to it (at least one must be connected).

## Register Your Endpoint & Pass Intent to Receive (ITR)

A new webhook starts at **'Intent to receive' required** and gets no events until it passes an **Intent to Receive (ITR)** validation, which you start from the portal:

1. Xero sends a series of POSTs to your URL with an empty `events` array (`"events": []`, `lastEventSequence` and `firstEventSequence` 0, and an `entropy` string).
2. Some are correctly signed and some are not. Your endpoint must, within 5 seconds:
   - Return a **2xx** when the `x-xero-signature` matches your computed HMAC.
   - Return **HTTP 401** when the signature does **not** match.
3. Returning `200` for everything, or `400` for a bad signature, fails ITR.

Validation can take up to 30 seconds. If it passes, the status becomes **OK**. If it fails, the status goes back to **'Intent to receive' required** and the console shows the last attempt and the reason; fix your endpoint and start the validation again. Changing the delivery URL or re-enabling a disabled webhook also needs a new ITR.

### ITR checklist

- [ ] Endpoint is publicly reachable over HTTPS
- [ ] Returns `200` for a valid signature
- [ ] Returns `401` (not `400`, not `500`) for an invalid signature
- [ ] Responds within 5 seconds (do heavy work asynchronously)
- [ ] Uses HTTPS on port 443 and sets no cookies in the response
- [ ] Reads the **raw** request body for HMAC (no JSON body parser mutating the bytes first)

## Local Testing

ITR needs a 401 for incorrectly signed requests, so a tunnel URL that answers 200 to everything fails it. With Hookdeck, create a source of type **Xero** in the dashboard, paste the Webhook Key into it, then forward that source to your local server:

```bash
hookdeck listen 3000 <your-xero-source-name> --path /webhooks/xero
```

Put the source's URL in the app's delivery URL field, then start ITR from the portal. For real events, make a change in a connected organisation (e.g. create a contact).

## Selecting Events

In the **Webhooks** tab you enable whole **categories** (Contacts, Invoices, Credit Notes, Payments, Prepayments, Overpayments, Subscriptions). Xero then sends every `CREATE`/`UPDATE` within those categories. Filter to the specific `eventCategory`/`eventType` combinations you care about inside your handler.

## Recommended Events to Start With

| Category | Why |
|----------|-----|
| `CONTACT` | Keep customer/supplier records in sync |
| `INVOICE` | React to new invoices and payment status changes |
| `CREDITNOTE` | Track refunds and adjustments |

## Troubleshooting Setup

- **Webhook stuck at 'Intent to receive' required / ITR fails:** Your endpoint isn't returning a 2xx for valid and `401` for invalid signatures within 5 seconds. See [verification.md](verification.md).
- **Signature never matches:** You're almost certainly hashing a re-serialized body. Capture the **raw** bytes before any JSON parsing.
- **Works locally but not in production:** Confirm the production `XERO_WEBHOOK_KEY` matches the key shown in the portal for that app, and that a proxy/load balancer isn't altering the body.
