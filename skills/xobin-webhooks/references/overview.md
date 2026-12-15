# Xobin Webhooks Overview

## What Are Xobin Webhooks?

Xobin is a skills assessment and hiring platform. Its **track applicant webhook** sends a signed `POST` to your URL when a candidate applies to a track (a hiring pipeline) and is added to the **Applied** stage with `invite_status` set to `Completed`. It fires for every application path: the public apply form, invited candidates completing the form, direct API creation, bulk CSV/Naukri uploads and resume ingestion.

Xobin's assessment and AI interview **workflows** (configured per assessment or interview in the dashboard) send webhooks signed the same way. Only some of those payloads carry an `event` field.

## Common Event Types

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `tracks.applicant.completed` | A candidate lands in a track's Applied stage with `invite_status` `Completed` | Create the candidate in your ATS, start screening, notify recruiters |
| `assessments.create` | A recruiter creates an assessment (assessment "updates" workflow) | Sync the assessment catalog |
| `assessments.updates` | An assessment is edited, archived or deleted | Update or remove the synced assessment |

The event name is in the body's `event` field. For track applicants it is also in the `x-xobin-event` header. Assessment start/submission and AI interview start/submission workflow payloads have **no** `event` field; the examples acknowledge and log them as unhandled.

## Request Headers

| Header | Value |
|--------|-------|
| `x-xobin-signature` | Unpadded base64url HMAC-SHA256 of the raw body |
| `x-xobin-event` | `tracks.applicant.completed` |
| `x-company-id` | Your Xobin company identifier |

## Event Payload Structure

```json
{
  "event": "tracks.applicant.completed",
  "event_id": "550e8400-e29b-41d4-a716-446655440000",
  "occurred_at": "2026-07-06T10:30:00+00:00",
  "company_id": 123,
  "track": { "id": 456, "title": "Backend Engineer", "job_details": {} },
  "stage": {
    "stage_id": "65a1b2c3d4e5f6789abcdef0",
    "name": "Applied",
    "type": "job",
    "color": "#4CAF50",
    "source_id": null
  },
  "applicant": {
    "application_id": 789,
    "candidate_id": 101,
    "name": "Jane Candidate",
    "email": "jane@example.com",
    "invite_status": "Completed",
    "fit_score": 82,
    "fit_reason": "Strong match for Python, API design, and backend experience.",
    "parsed_resume": { "skills": ["Python", "Flask", "MySQL"], "fitment_score": 82 },
    "fields": [
      { "id": "field-id-1", "label": "Phone", "type": "text", "value": "+1 555 0100" }
    ]
  },
  "source": "public_apply"
}
```

| Field | Description |
|-------|-------------|
| `event_id` | Unique ID for the delivery; use it for idempotency |
| `occurred_at` | ISO 8601 time of the event |
| `track` | The track (job) the candidate applied to |
| `stage` | The stage the candidate is in (Applied) |
| `applicant` | Application and candidate IDs, contact details, `fit_score` / `fit_reason` / `parsed_resume` when available, and form `fields` |
| `source` | `api_v2`, `public_apply`, `invite_completion`, `bulk_upload` or `resume_ingestion` |

Fields of type `media`, `video`, `snapshot` or `file` carry a **signed URL** when stored in Google Cloud Storage. Download them promptly; signed URLs expire.

`assessments.create` / `assessments.updates` use an envelope of `{ "event", "timestamp", "data": { "assessment_id", "assessment_name", "status", "created_by", "updated_by", ... } }`.

## Delivery

- Method: `POST`, JSON body.
- Xobin documents delivery as **best-effort**: failed deliveries are logged on Xobin's side and applicant creation succeeds regardless. No retry schedule is documented, so put a durable queue such as Hookdeck in front of your handler if you can't afford to miss events.
- No timestamp is signed, so there is no replay window. Deduplicate on `event_id`.

## Full Event Reference

- [Track Applicant Webhooks](https://app.xobin.com/api/docs/track-applicant-webhooks.html)
- [Assessment workflows](https://app.xobin.com/api/docs/webhook-authentication.html)
- [AI Interview workflows](https://app.xobin.com/api/docs/ai-interview-webhook-authentication.html)
