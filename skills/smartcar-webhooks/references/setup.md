# Setting Up Smartcar Webhooks

## Prerequisites

- A [Smartcar Dashboard](https://dashboard.smartcar.com) account with an
  application
- Your application's publicly reachable, HTTPS webhook endpoint URL (e.g.
  `https://your-app.com/webhooks/smartcar`)

## Get Your Application Management Token

The **Application Management Token** (AMT) is the single secret used to verify
webhook signatures **and** to answer the VERIFY challenge. It keys every HMAC.
It isn't your OAuth client secret or an API access token.

1. Go to the [Smartcar Dashboard](https://dashboard.smartcar.com).
2. Select your application and open **Configuration**.
3. Copy the Application Management Token and store it as
   `SMARTCAR_MANAGEMENT_TOKEN` in your environment. Treat it like a password:
   anyone with it can forge valid signatures.

## Register Your Webhook

1. In the Dashboard, open [Integrations](https://dashboard.smartcar.com/integrations)
   and create a new integration of type webhook.
2. Choose the trigger signals (e.g. battery state of charge, plug state,
   odometer) and the signals to include in every payload.
3. Enter your **Callback URI**, the public HTTPS URL of your receiver (e.g.
   `https://your-app.com/webhooks/smartcar`). You can optionally set a separate
   callback URI for `VEHICLE_ERROR` events.
4. Save. Smartcar sends a **`VERIFY`** event to your Callback URI.

### The VERIFY Handshake (Activation)

Your endpoint **must** answer the `VERIFY` event within **15 seconds** or the
webhook stays inactive:

- Check the request's `SC-Signature` (VERIFY requests are signed like every
  webhook).
- Read `data.challenge` from the request body.
- Compute `HMAC-SHA256(challenge)` keyed with your Application Management Token,
  hex-encoded (use `smartcar.hashChallenge` / `smartcar.hash_challenge`).
- Respond `200 OK`, `Content-Type: application/json`, body
  `{"challenge": "<hex>"}`.

If activation fails, you can re-trigger verification any time from the Dashboard.
See [verification.md](verification.md) for code.

## Subscribe Vehicles

A webhook only delivers `VEHICLE_STATE` / `VEHICLE_ERROR` events for vehicles
that are subscribed to it. Smartcar offers three ways:

- **Auto-enrollment:** tick "Automatically subscribe all vehicles" when you
  create the webhook. Every connected vehicle, and every new one, is subscribed
  straight away.
- **Dashboard:** subscribe or unsubscribe one vehicle from its page under
  [Vehicles](https://dashboard.smartcar.com/vehicles).
- **API:** the Management API's subscription endpoints. See
  [Subscribing vehicles](https://smartcar.com/docs/integrations/webhooks/subscribing-vehicles).

A newly subscribed vehicle gets a `VEHICLE_STATE` event whose `triggers[].code`
is `FIRST_DELIVERY`, carrying its current values.

## Testing

Subscribe a simulated vehicle from the Dashboard's Vehicle Simulator to your
webhook and change its state to trigger deliveries, or send test
`VEHICLE_STATE` and `VEHICLE_ERROR` events from the Dashboard. The Dashboard's
**Logs** tab shows each delivery attempt with its status code and response
time.

## Local Development

Smartcar waits for the `VERIFY` answer from the URL you register, so that URL
must return the hashed challenge. Two options:

- Create a source with the **Smartcar** source type in Hookdeck Event Gateway,
  with your AMT as its webhook signing secret. The source answers `VERIFY`.
  Register its URL in the Dashboard and forward its events to your machine:

  ```bash
  hookdeck listen 3000 <your-smartcar-source-name> --path /webhooks/smartcar
  ```

- Or expose your server with a tunnel that passes its response back (Smartcar's
  docs use ngrok), so your own handler answers `VERIFY`.
