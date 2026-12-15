# Setting Up Teamtailor Webhooks

## Prerequisites

- The Webhooks feature enabled for your Teamtailor company
- Administrator permissions in Teamtailor
- An **HTTPS** endpoint (for local development: `npx hookdeck-cli listen 3000 teamtailor --path /webhooks/teamtailor`, which gives an HTTPS URL)

## Add a Company Webhook

1. In Teamtailor go to **Settings > Integrations > Webhooks**
2. Click **Add webhook** and fill in:
   - **Label**: e.g. "CRM integration"
   - **Webhook URL**: `https://example.com/webhooks/teamtailor`
   - **Events**: only the ones you need (e.g. `candidate.create`, `job_application.update`)
3. Set the **signature version to v2**
4. Save the automatically generated **signature key** and store it as `TEAMTAILOR_WEBHOOK_SECRET` (used as UTF-8 text)
5. Test the connection to check your endpoint receives events

You can add several webhooks with different event filters.

## Migrating from v1

v1 signatures are deprecated and will be removed. They sign only the resource id (`payload.data.id`), so they don't protect the rest of the body, and audit events have no `data.id` at all. Switch the webhook's signature version to v2 in its settings and verify as shown in `verification.md`. During a migration, don't fall back to v1 when v2 fails: a request that fails v2 should get a 401.

## Partner Integrations

If you are a Teamtailor partner receiving webhooks through a partner webhook setup, the requests use JWT `Authorization` and a `Teamtailor-Signature` header rather than `TT-Signature`. This skill doesn't cover that scheme; contact Teamtailor's integrations team for it.
