# DocuSeal Webhooks Overview

## What Are DocuSeal Webhooks?

[DocuSeal](https://www.docuseal.com) is an open-source document signing platform (cloud or self-hosted). Its webhooks notify your application as signers view, start, complete or decline forms, as submissions are created, completed, expire or are archived, and as templates change. Zapier, Make.com and n8n consume the same webhooks.

## Request Format

```http
POST /webhooks/docuseal HTTP/1.1
Content-Type: application/json
User-Agent: DocuSeal.com Webhook
X-Docuseal-Signature: 1727185716.5b0c7f...e41a

{"event_type":"form.completed","timestamp":"2023-09-24T13:48:36Z","data":{ ... }}
```

Every body has the same envelope:

| Field | Meaning |
|-------|---------|
| `event_type` | The event name, e.g. `form.completed` |
| `timestamp` | When the event happened (ISO 8601) |
| `data` | The submitter, submission or template the event is about |

## Event Types

### Form events (`data` is the submitter)

| Event | Triggered when |
|-------|----------------|
| `form.viewed` | The submitter opens the form (every time) |
| `form.started` | The submitter starts filling in the form |
| `form.completed` | The form is completed and signed by one of the parties |
| `form.declined` | A signer declines the submission |

Submitter fields include `id`, `submission_id`, `email`, `phone`, `name`, `role`, `status` (`completed`, `declined`, `opened`, `sent`, `awaiting`), `completed_at`, `declined_at`, `decline_reason`, `external_id`, `metadata`, `values` (field/value pairs), `documents` (name/url), `audit_log_url`, `submission_url`, `template` and `submission` (id, status, `combined_document_url`, ...).

### Submission events (`data` is the submission)

| Event | Triggered when |
|-------|----------------|
| `submission.created` | The submission is created |
| `submission.completed` | All signing parties completed the submission |
| `submission.expired` | The submission expires |
| `submission.archived` | The submission is archived |

Submission fields include `id`, `name`, `slug`, `source`, `status` (`completed`, `declined`, `expired`, `pending`), `submitters`, `documents`, `audit_log_url`, `combined_document_url`, `submission_events`, `template`, `created_by_user`, `expire_at`, `completed_at`.

### Template events (`data` is the template)

| Event | Triggered when |
|-------|----------------|
| `template.created` | A template is created |
| `template.updated` | A template is updated |
| `template.archived` | A template is archived |

Each event carries the data available when it was dispatched, so some fields can be missing or incomplete.

## Common Use Cases

| Event | Use case |
|-------|----------|
| `form.completed` | Download one signer's documents (`documents[].url`) and audit log |
| `submission.completed` | Everyone signed: store the `combined_document_url`, advance your workflow |
| `form.declined` | Notify the sender with `decline_reason` |
| `submission.expired` | Re-send or close the request |

## Delivery and Retries

- Failed webhook requests (4xx, 5xx) are retried multiple times within **48 hours**, or up to **6 days** for `form.completed`, every 2^attempt minutes
- There is no event id in the body; `event_type` + `data.id` + `timestamp` identifies an event
- Respond 2xx quickly and process asynchronously

## Full Event Reference

See DocuSeal's API reference, [Webhooks section](https://www.docuseal.com/docs/api#form-webhook) (form, submission and template webhooks).
