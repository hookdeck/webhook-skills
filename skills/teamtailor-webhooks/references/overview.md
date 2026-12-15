# Teamtailor Webhooks Overview

## What Are Teamtailor Webhooks?

[Teamtailor](https://www.teamtailor.com) is an applicant tracking system and career-site platform. **Company webhooks** notify your endpoint when candidates, jobs, job applications or audit-log entries change, so you can sync candidates to a CRM, update an HRIS when an application moves stage, or kick off workflows when a job is published.

Teamtailor has two webhook systems:

- **Company webhooks** (this skill): created by a company admin in Teamtailor settings, signed with `TT-Signature`
- **Partner webhook setups**: activated with a partner integration and sent to the partner's endpoint, with JWT `Authorization` and a `Teamtailor-Signature: t=...,v1=...,v0=...` header. They use a different scheme and aren't covered here

## Request Format

- Method: `POST`, JSON body, HTTPS endpoints only
- `TT-Signature`: the signature (base64; v2 recommended)
- Optional `Authorization: Bearer ...` and `teamtailor-api-token` headers on some integrations

```json
{
  "payload": {
    "event_name": "job.update",
    "data": {
      "id": "2",
      "type": "jobs",
      "attributes": {
        "title": "IT Designer 1",
        "status": "archived",
        "company-name": "Teamtailor",
        "created-at": "2023-02-08T10:10:13.611+01:00",
        "updated-at": "2023-02-22T22:10:48.705+01:00"
      }
    }
  },
  "signature": "..."
}
```

- `payload.event_name`: the event
- `payload.data`: `id`, `type` (`candidates`, `jobs`, ...) and `attributes` (kebab-case keys); destroy events send a simpler `data`
- `signature`: Teamtailor's docs say the body also carries the signature. Verify the `TT-Signature` header against the raw body instead of reading this field

Audit events put their fields directly in `payload`, with snake_case keys:

```json
{
  "payload": {
    "event_name": "audit_event.create",
    "id": 143,
    "action": "update",
    "actor_type": "user",
    "actor_label": "Jane Doe",
    "changes": [{ "field": "title", "from": "Developer", "to": "Senior developer" }],
    "source_type": "job",
    "source_id": 42,
    "entry_client": "web_app",
    "timestamp": "2026-11-21T15:47:46.573+01:00"
  }
}
```

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `candidate.create` | A candidate is created | CRM sync, sourcing analytics |
| `candidate.update` | Email, name, phone, pitch, LinkedIn URL, picture, referrer, internal flag, restriction, custom fields or locations change | Keep candidate records in sync |
| `candidate.destroy` | A candidate is deleted | GDPR deletion downstream |
| `job.create` | A job is created | Publish to job boards, notify teams |
| `job.update` | Title, body, status, employment details, salary, dates, recruiter, department, role, tags, custom fields, locations or team change | Sync job data |
| `job.destroy` | A job is deleted | Unpublish elsewhere |
| `job_application.create` | An application is submitted | Notify hiring managers |
| `job_application.update` | Stage, rejection, cover letter, job title or promotion changes | Stage-based automations |
| `job_application.destroy` | An application is deleted | Clean up |
| `audit_event.create` | An audit-log entry is recorded | Security monitoring, compliance |

### Transparent recruiting

Job application payloads include `transparent_recruiting_visible_at`. If your system tells candidates they were rejected, don't notify them before that date.

## Delivery and Retries

- **No retry mechanism**: any non-2xx response is logged as a failed delivery and not resent
- Events can arrive in a different order than they happened; sort audit events by `timestamp` or `id`
- For audit events, Teamtailor recommends also polling `GET /v1/audit-events` and skipping ids you already have
- Respond with 200 quickly and process asynchronously; design for duplicates

## Full Event Reference

See [Teamtailor's company webhooks documentation](https://partner.teamtailor.com/company_webhooks/).
