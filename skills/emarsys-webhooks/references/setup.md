# Setting Up SAP Emarsys Webhooks

## Prerequisites

- A SAP Emarsys account with Automation and the Webhook Node Presets Editor permission
- A public **HTTPS** endpoint (the preset accepts HTTPS URLs only). For local work use
  `npx hookdeck-cli listen 3000 emarsys --path /webhooks/emarsys` and paste the printed URL.

## Create the Webhook Node Preset

1. In Emarsys, go to **Automation > Webhook Node Presets > Create preset**.
2. Enter your HTTPS URL.
3. Pick the authentication method.

   Choose HTTP basic authentication in the Webhook node preset. Hookdeck never answers with a 401 challenge, so the credentials have to arrive with each request; if deliveries show as failed verification, they are not.

   The preset also offers JWT authentication (secret key) and OAuth2. Hookdeck's SAP Emarsys
   source (type `EMARSYS`) and these examples cover HTTP basic only; JWT and OAuth2 are not
   covered.
4. Enter a username and password. Store them as `EMARSYS_WEBHOOK_USERNAME` and
   `EMARSYS_WEBHOOK_PASSWORD`.
5. Define the body: contact field values, Additional data (static key-values), optional
   `event_data`, and the operational fields `deduplication_id`, `ems_program_id` and
   `event_time` (renamable).
6. Click **Start Testing**, enter a contact's email address, click **Preview Data**, then
   **Test Connection** to send the preview to your endpoint and see the status and response.
7. Add a Webhook node that uses the preset to an Automation program.

If your firewall allowlists senders, SAP's Webhook Node page lists the three IP addresses the
node connects from.

## Preemptive Credentials

The docs don't say whether Basic credentials are sent preemptively. Your endpoint must not rely
on a `401` + `WWW-Authenticate` round trip, so the credentials must arrive with each request.

## Test

Use **Test Connection** in the preset (in a preview, `event_data` is empty and
`deduplication_id`, `ems_program_id` and additional data get random values), or send a request
by hand:

```bash
curl -X POST "$ENDPOINT_URL" \
  -H "Authorization: Basic $(printf '%s' "$EMARSYS_WEBHOOK_USERNAME:$EMARSYS_WEBHOOK_PASSWORD" | base64)" \
  -H "Content-Type: application/json" \
  -d '{"email":"jane@example.com","deduplication_id":"dd-1"}'
```

## Responses

Return `200` when handled, `401` for bad credentials, and `406` for a body you will never be
able to process (the contact is discarded and the program keeps running). Other failures are
retried and eventually put the program in Fail-safe mode; see [overview.md](overview.md).
