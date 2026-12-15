# Greenhouse Webhooks Overview

## What Are Greenhouse Webhooks?

Greenhouse Recruiting (the ATS) calls them **web hooks**. When an event happens in Greenhouse, it sends a JSON payload by `POST` over HTTPS to the endpoint URL of each web hook you created under **Configure > Dev Center > Web Hooks**. Each request carries:

| Header | Value |
|--------|-------|
| `Signature` | `sha256 <hex>`: hex HMAC-SHA256 of the raw body, keyed with the web hook's Secret key |
| `Greenhouse-Event-ID` | Unique id for this delivery (use it for idempotency) |
| `Authorization` | Only if you set Basic authentication credentials in the web hook's advanced settings |

## Common Event Types

Every body has an `action` field naming the event. Dispatch on it.

| `action` | Greenhouse event | Common Use Cases |
|----------|------------------|------------------|
| `new_candidate_application` | Application created | Sync new applicants to an HRIS, CRM or Slack |
| `candidate_stage_change` | Candidate stage change | Trigger assessments or notifications per stage |
| `hire_candidate` | Candidate hired | Start onboarding, create accounts (includes `offer.starts_at`) |
| `reject_candidate` | Candidate/Prospect rejected | Send follow-ups, update reporting |
| `offer_created` | Offer created | Kick off approvals or document generation |
| `interview_scheduled` | Interview scheduled or updated | Sync interview calendars, prep interviewers |
| `job_created` | Job created | Publish jobs to other systems |

The examples handle `new_candidate_application`, `candidate_stage_change` and `hire_candidate`, and log every other action.

### All documented actions

| Group | `action` values |
|-------|-----------------|
| Application | `new_candidate_application`, `delete_application`, `application_updated`, `offer_created`, `offer_approved`, `offer_updated`, `offer_deleted`, `new_prospect_application` |
| Candidate | `delete_candidate`, `hire_candidate`, `merge_candidate`, `candidate_stage_change`, `unhire_candidate`, `reject_candidate`, `unreject_candidate`, `update_candidate`, `candidate_anonymized` |
| Interview | `interview_deleted`, `interview_scheduled`, `scorecard_deleted` |
| Job | `job_created`, `job_deleted`, `job_updated`, `job_approved`, `job_post_created`, `job_post_updated`, `job_post_deleted`, `job_interview_stage_deleted` |
| Organization | `department_deleted`, `office_deleted` |

## Event Payload Structure

```json
{
  "action": "candidate_stage_change",
  "payload": {
    "application": {
      "id": 265277,
      "status": "active",
      "current_stage": { "id": 71416, "name": "Assessment" },
      "candidate": { "id": 265772, "first_name": "Giuseppe", "last_name": "Hurley" },
      "jobs": [{ "id": 3485, "name": "Designer" }]
    }
  }
}
```

| Field | Description |
|-------|-------------|
| `action` | The event name (see tables above) |
| `payload` | Event data. Most application and candidate events carry `payload.application` with nested `candidate`, `jobs` and `current_stage` (`hire_candidate` adds `application.offer`). Offer events carry `payload.offer`, job events `payload.job`, interview events `payload.interview`; `job_post_created`/`job_post_updated` put the job post's fields directly in `payload` |
| `payload.application.status` | `active`, `rejected` or `hired` |

Attachment URLs in payloads expire after 7 days. Fetch anything else you need from the Harvest API.

## The Ping

When a web hook is saved or updated, Greenhouse pings the endpoint URL with a payload containing some configuration settings for the web hook. If the ping fails, the web hook is created **disabled** and you are notified; re-enable it by hand once your endpoint works. The examples answer any verified request with an unknown `action` with `200`, so the ping succeeds.

## Delivery and Retries

- A delivery fails on a timeout, network error or **any response other than HTTP 200**. Return exactly `200`, not `201`/`202`/`204`.
- Greenhouse makes up to 7 attempts over about 15 hours (next attempt after about 1m, 15m, 60m, 120m, 240m, 480m).
- Retries can deliver the same event more than once: deduplicate on `Greenhouse-Event-ID`.
- Respond quickly and do heavy work asynchronously.

## Full Event Reference

See [Greenhouse's Recruiting Webhooks documentation](https://developers.greenhouse.io/webhooks.html).
