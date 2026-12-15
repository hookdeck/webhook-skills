# Rootly Webhooks Overview

## What Are Rootly Webhooks?

Rootly is an incident management platform. Its **outgoing webhooks** push events to any HTTPS endpoint as incidents, alerts, pulses, retrospectives and workflow runs change. You create an endpoint under **Settings → Webhooks**, choose the event types it receives (an empty list means **all** events), and Rootly sends one signed `POST` with a JSON body per event.

Every delivery carries an `X-Rootly-Signature` header (`t=<unix seconds>,v1=<hex HMAC-SHA256>`) alongside `Content-Type: application/json`. See [verification.md](verification.md).

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `incident.created` | A new incident is opened | Page a team, open a ticket, post to chat |
| `incident.updated` | Any field on the incident changes | Sync status, severity or title to other tools |
| `incident.in_triage` | Incident moves to In Triage status | Start triage tracking |
| `incident.mitigated` | Incident is marked as mitigated | Update status pages, notify stakeholders |
| `incident.resolved` | Incident is resolved | Close tickets, compute time to resolve |
| `incident.cancelled` | Incident is cancelled | Roll back automation started on create |
| `alert.created` | An alert is created in Rootly | Mirror alerts into another system |
| `alert.updated` | An alert changes or a timeline event is added | Track acknowledgements, paging, reassignment |
| `pulse.created` | A pulse is created | Record deploys or changes next to incidents |
| `incident_post_mortem.published` | A retrospective is published | Share learnings, archive documents |
| `genius_workflow_run.failed` | A workflow run fails | Alert on broken automation |

The examples handle `incident.created`, `incident.updated`, `incident.mitigated`, `incident.resolved` and `alert.created`, and log everything else.

### Other event families

- Incidents: `incident.deleted`
- Scheduled incidents: `incident.scheduled.created`, `.updated`, `.in_progress`, `.completed`, `.deleted`
- Retrospectives: `incident_post_mortem.created`, `.updated`, `.published`, `.deleted`
- Status page events: `incident_status_page_event.created`, `.updated`, `.deleted`
- Timeline events: `incident_event.created`, `.updated`, `.deleted`
- Workflows: `genius_workflow_run.queued`, `.started`, `.completed`, `.failed`, `.canceled` (note the single `l` in `canceled` here, unlike `incident.cancelled`)
- On-call: `shift.started`, `shift.ended`
- Audit log: `audit_log.created`

## Event Payload Structure

Every payload has the same envelope. Dispatch on `event.type`; the resource is under `data`:

```json
{
  "event": {
    "id": "9839c4ca-5e7b-416d-ad95-d09ae0c8eead",
    "type": "incident.created",
    "issued_at": "2022-11-27T19:44:33.633-08:00"
  },
  "data": {
    "id": "b7eed587-50e6-44fe-b010-7a2bb05d737a",
    "sequential_id": 19,
    "title": "Sparkling Frost",
    "slug": "sparkling-frost",
    "status": "started",
    "url": "https://rootly.com/account/incidents/19-sparkling-frost",
    "severity": null,
    "started_by": { "id": 7, "name": "John Doe", "email": "demo@rootly.com" },
    "mitigated_at": null,
    "resolved_at": null,
    "created_at": "2022-11-27T19:36:49.779-08:00"
  }
}
```

- `event.id` is unique per delivery event. Use it to deduplicate retries.
- For `alert.*`, `data` is the alert (`id`, `source`, `status`, `summary`, `alert_urgency`, and a cumulative `events` timeline). Two deliveries with different `event.id` values are distinct snapshots even if the timeline looks the same.
- For `genius_workflow_run.*`, `data` is the run (`status`, `genius_workflow_name`, `incident_id`, ...).

## Delivery and Retries

- Rootly expects a `2xx` within **5 seconds**. Anything else, a connection error or a timeout is a failure.
- Failed deliveries are retried up to three times: after 15 seconds, 1 minute and 5 minutes, **with the same payload**.
- After 10+ consecutive failures over 5+ minutes Rootly pauses retries; after 100+ over 10+ minutes it disables the endpoint and emails team owners and admins.

Return `200` fast and process asynchronously. Make handlers idempotent on `event.id`.

## Full Event Reference

- [Outgoing Webhooks](https://docs.rootly.com/configuration/webhooks) - event types, retries, signature verification
- [Event Payloads](https://docs.rootly.com/configuration/event-payloads) - payload examples per event family
