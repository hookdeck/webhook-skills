# Tally Webhooks Overview

## What Are Tally Webhooks?

[Tally](https://tally.so) is a form builder. A Tally **webhook** sends an HTTP POST to your
endpoint every time a respondent submits one of your forms. Webhooks are configured per form in
the form's **Integrations** tab and are **free on all plans**.

Use webhooks to react to submissions in real time — sync responses to a database or CRM, send a
notification, kick off a workflow, or trigger downstream automation.

## Common Event Types

Tally has a single webhook event type. Every delivery is a form submission.

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `FORM_RESPONSE` | A respondent submits a form | Sync submissions to a CRM/DB, email/Slack notifications, trigger workflows, create records |

The event name is in the top-level `eventType` field. Always check it before processing so your
handler stays forward-compatible if Tally adds event types later.

## Event Payload Structure

Tally posts a JSON body like this, trimmed from the example event on [Tally's webhooks page](https://tally.so/help/webhooks) (the full example also has `submissionPdfUrl`, `submissionPreviewUrl` and one entry for every field type):

```json
{
  "eventId": "a4cb511e-d513-4fa5-baee-b815d718dfd1",
  "eventType": "FORM_RESPONSE",
  "createdAt": "2023-06-28T15:00:21.889Z",
  "data": {
    "responseId": "2wgx4n",
    "submissionId": "2wgx4n",
    "respondentId": "dwQKYm",
    "formId": "VwbNEw",
    "formName": "Webhook payload",
    "createdAt": "2023-06-28T15:00:21.000Z",
    "fields": [
      {
        "key": "question_3EKz4n",
        "label": "Text",
        "type": "INPUT_TEXT",
        "value": "Hello"
      },
      {
        "key": "question_w4Q4Xn",
        "label": "Email",
        "type": "INPUT_EMAIL",
        "value": "alice@example.com"
      }
    ]
  }
}
```

### Key fields

| Field | Description |
|-------|-------------|
| `eventId` | ID of the event; a retry resends the same payload, so use it for **idempotency** |
| `eventType` | Always `FORM_RESPONSE` (today) |
| `createdAt` | When the event was created |
| `data.responseId` | ID of the response |
| `data.submissionId` | ID of the submission |
| `data.respondentId` | ID of the respondent |
| `data.formId` | ID of the form that was submitted |
| `data.formName` | Human-readable form name |
| `data.fields` | Array of answers — see below |

### Reading answers

Answers live in `data.fields`. Each entry has:

- `key` — stable field identifier
- `label` — the question label shown to the respondent
- `type` — field type (`INPUT_TEXT`, `INPUT_EMAIL`, `MULTIPLE_CHOICE`, `CHECKBOXES`,
  `FILE_UPLOAD`, `RATING`, `PAYMENT`, etc.)
- `value` — the answer (string, number, array, or object depending on `type`)

Because field order can change, look answers up by `label` or `key` rather than by array index:

```javascript
function getAnswer(fields, label) {
  return fields.find((f) => f.label === label)?.value;
}
```

## Full Event Reference

For the complete, up-to-date webhook documentation, see
[Tally's webhook docs](https://tally.so/help/webhooks).
