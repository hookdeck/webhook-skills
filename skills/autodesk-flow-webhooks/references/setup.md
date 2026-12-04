# Setting Up Autodesk Flow Production Tracking Webhooks

## Prerequisites

- A Flow Production Tracking (ShotGrid) site, e.g. `https://yoursite.shotgunstudio.com/`
- Access to the **Webhooks** page. This is gated by **Show Webhooks** under Advanced Permissions, which is on by default for the Admin and Manager roles.
- A public HTTPS endpoint (or a Hookdeck source URL; see below)

## How Do I Create a Webhook?

1. In Flow Production Tracking, open the **Webhooks** page.
2. Click **Create Webhook**. Or, on an **Event Log Entries** page, right-click a row and choose **Create Webhook from event** to pre-fill the form from a real event.
3. Fill in:
   - **URL**: your endpoint, e.g. `https://example.com/webhooks/autodesk-flow`, or the Hookdeck source URL.
   - **Secret Token**: a long random string. Store the same value as `AUTODESK_FLOW_WEBHOOK_SECRET`.
   - **Validate SSL certificate**: leave on.
   - **Events**: an entity lifecycle event (entity type + Created / Updated / Deleted / Revived, optionally filtered to fields) or a custom event.
4. Optionally narrow by project, entity or field. Autodesk recommends this for performance. Choosing a project limits you to single-project entities.
5. Optional settings:
   - **Deliver in Batched Format** sends up to 50 deliveries per request as `data.deliveries`. It changes the body shape, so the handler must normalise (the examples do).
   - **Notify when unstable** names a person or group to alert when deliveries start failing.

Set a Secret Token on the webhook in Flow Production Tracking (formerly ShotGrid) and paste it here. Without one, deliveries are unsigned and fail verification.

The Secret Token is a value you type into the webhook record (the REST API exposes it as the webhook's optional `token` field). It is **not** the site's API key, a script key or a personal access token, and it is used as the HMAC key exactly as typed.

## What Must My Endpoint Do?

- Return a status below 400 within **6 seconds** (batched: the larger of 6 s or 1 s per event). Return `200` straight away and process in the background.
- Throttling is per site: "Each site is allowed 1 minute of response time per minute." If every endpoint takes the full 6 s, the whole site drops to 10 deliveries a minute.
- Webhook health states: **Active** (no failures in 24 h), **Unstable** (some failures), **Failed** (100 failed deliveries in 24 h; deliveries stop), **Disabled**. A Failed webhook has to be re-enabled by hand once the endpoint is fixed.
- Keep response bodies short and harmless. Flow keeps the first 100 characters in the delivery log for 7 days. Autodesk: "Do not include any secure data in your webhook's response, and do not return details of system errors in the response."

### Acknowledgements (optional)

After returning `200`, you can attach an acknowledgement of up to 4 KB to the delivery record through the REST API, using the `x-sg-delivery-id` header value. Use it to report processing success or failure out of band. A delivery counts as successful without one.

## Where Do Deliveries Come From?

Autodesk publishes **no source-IP allowlist**. The docs only say the delivery infrastructure is hosted in AWS `us-east-1` (N. Virginia) and that hosting your endpoint nearby may cut delivery time. That is a latency hint, not a list of egress IPs. Authenticate with the signature.

## How Do I Test?

There is no handshake, challenge or test-ping button. To see real deliveries:

- Point the webhook at a request inspector (Autodesk's docs suggest webhook.site), or
- Run the Hookdeck CLI tunnel and trigger an event (edit a Shot description, create a Note):

```bash
npx hookdeck-cli listen 3000 autodesk-flow --path /webhooks/autodesk-flow
```

Use port `8000` for the FastAPI example. Each webhook's page in Flow lists its deliveries with status and response.

## Using Hookdeck in Front

1. Create a Hookdeck source of type **Autodesk Flow Production Tracking** (`AUTODESK_FLOW`).
2. Paste the same Secret Token into the source's verification settings.
3. Use the source URL as the webhook URL in Flow.

Hookdeck verifies `x-sg-signature` (`sha1=<hex>`, HMAC-SHA1 of the body) and responds to Flow quickly, which keeps you clear of the 6-second limit and site throttling. Keep verifying in your own handler as well.
