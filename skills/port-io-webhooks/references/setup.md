# Setting Up Port (port.io) Webhooks

## Prerequisites

- A Port organization, with permission to create self-service actions or automations
- Your webhook endpoint URL (or a Hookdeck URL in front of it)

## Get Your Signing Secret

Paste your Port organization's client secret. Port signs webhook action and automation requests with it; there is no separate webhook secret.

1. In the Port app, open the **Credentials** modal (`https://app.port.io/organization/home?openModal=credentials`; US region: `app.us.port.io`).
2. Copy `CLIENT_SECRET`.
3. Set it as `PORT_IO_WEBHOOK_SECRET` in your app (and as the source's secret in Hookdeck).

The client secret is also an API credential (client ID + secret mint Port API tokens), so store it like one. If you rotate it, update every receiver.

## Configure the Webhook Backend

For a **self-service action** or an **automation**:

1. Open the action/automation and go to the **Backend** tab.
2. Set **Invocation type** to **Trigger Webhook URL** (`invocationMethod.type: "WEBHOOK"` in JSON).
3. **Use self-hosted agent:** No (the execution agent is for private endpoints; a public Hookdeck URL doesn't need it).
4. **Request type:** Async (default; report status via the API) or Sync (`synchronized: true`; Port reads your status code and response body).
5. **Method:** keep `POST` (the default). Port also allows `PUT`, `PATCH`, `GET` and `DELETE`, but the examples and Hookdeck's Port source accept `POST`.
6. **Endpoint URL:** your URL, e.g. the Hookdeck URL printed by `npx hookdeck-cli listen 3000 port-io --path /webhooks/port-io`.
7. **Body:** the payload mapping. The examples expect:

   Self-service action (Port's default body plus the action identifier):

   ```json
   {
     "{{ spreadValue() }}": "{{ .inputs }}",
     "port_context": {
       "runId": "{{ .run.id }}",
       "action": "{{ .action.identifier }}"
     }
   }
   ```

   Automation:

   ```json
   {
     "port_context": { "runId": "{{ .run.id }}" },
     "event": "{{ .event }}"
   }
   ```

   Use **Test JQ** with `{{ . }}` to see the full trigger data before choosing fields. Reference Port secrets with `{{ .secrets.<name> }}`; don't put the client secret in the body.

For automations, the **Trigger** tab sets the event type (`ENTITY_CREATED`, `ENTITY_UPDATED`, `ENTITY_DELETED`, `ANY_ENTITY_CHANGE`, `TIMER_PROPERTY_EXPIRED`, `RUN_CREATED`, `RUN_UPDATED`, `ANY_RUN_CHANGE`) plus the blueprint or action, and an optional JQ condition.

Automation JSON example:

```json
{
  "identifier": "notify_on_service_created",
  "title": "Notify on service created",
  "trigger": {
    "type": "automation",
    "event": { "type": "ENTITY_CREATED", "blueprintIdentifier": "service" }
  },
  "invocationMethod": {
    "type": "WEBHOOK",
    "url": "https://hkdk.events/your-source-id",
    "method": "POST",
    "synchronized": false,
    "body": {
      "port_context": { "runId": "{{ .run.id }}" },
      "event": "{{ .event }}"
    }
  },
  "publish": true
}
```

## Using Hookdeck in Front of Your Endpoint

Create a Hookdeck source of type **Port (port.io)** and paste the client secret into it. Hookdeck verifies `x-port-signature` on ingest and forwards the original headers, so your handler can verify again. Because retries and replays resend the original `x-port-timestamp`, keep `PORT_IO_WEBHOOK_TOLERANCE_SECONDS` unset (or large) when Hookdeck sits in front.

## Testing

- Run the action from the self-service page (or update an entity for an automation) and inspect the request in the Hookdeck CLI's web UI.
- Port's IP addresses for allow lists: US `44.221.30.248`, `44.193.148.179`, `34.197.132.205`; EU `3.251.12.205`, `34.252.219.131`, `54.75.236.107` ([Security](https://docs.port.io/workflows/actions-and-automations/setup-backend/security/)).
- Run the example test suites, which sign requests with the same algorithm.
