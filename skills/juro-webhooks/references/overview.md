# Juro Webhooks Overview

## What Are Juro Webhooks?

Juro is a contract automation (CLM) platform. Its webhooks push contract lifecycle events to your endpoint as they happen in your Juro account, so you can sync contract data into other systems (for example, attach the fully signed PDF to a CRM opportunity). Each webhook is configured on the [Webhooks page](https://app.juro.com/settings/integrations/webhooks) with a name, URL, Security option and the events to send. Juro delivers each event as a JSON `POST`.

## Common Event Types

Juro's documented events (exact names):

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `contract.created` | A contract instance has been generated | Create a matching record in your CRM or database |
| `contract.deleted` | A contract instance has been deleted | Remove or archive the stored record |
| `contract.edit` | An edit has been made to the body text of a contract instance | Track redlines, notify the owner |
| `contract.commented` | A contract instance was commented on | Forward comments to Slack or email |
| `contract.viewed` | A contract instance was viewed | Engagement tracking |
| `contract.pdf_generated` | A PDF of a contract instance has been created from HTML | Fetch and store the PDF |
| `contract.sent_link_to_counterparty` | A signing link to a contract was sent out by email | Update deal stage to "out for signature" |
| `contract.signed` | A contract instance was signed | Update deal status, store the signed contract |
| `contract.approval_requested` | An approval request to a contract was sent out by email | Notify approvers in other tools |
| `contract.approval_in_progress` | An approval process is pending | Track approval progress |
| `contract.approval_process_finished` | Everyone has approved the contract | Move the contract on to signing |
| `contract.approval_denied` | One of the approvers has rejected the contract | Alert the contract owner |
| `contract.approval_request_cancelled` | Approval process has been cancelled and all approvers were removed from the contract | Reset approval state |

The examples handle `contract.created`, `contract.signed`, `contract.approval_requested` and `contract.approval_process_finished`, and log every other type. Juro says it will roll out more events over time, so always acknowledge unknown types with `2xx`.

## Event Payload Structure

Juro's documented example (`contract.commented`), trimmed:

```json
{
  "event": {
    "type": "contract.commented",
    "by": { "email": "user@juro.com", "name": "Name Surname", "side": "internal" },
    "message": "@john.snow can you take a look?",
    "thread": "internal comments"
  },
  "contract": {
    "id": "5de92ae0bb0bf42c5ce2fe7c",
    "name": "Infinity industries",
    "status": "draft",
    "createdDate": "2019-12-05T16:05:52.659Z",
    "updatedDate": "2019-12-05T16:05:53.399Z",
    "internalUrl": "https://app.juro.com/sign/5de92ae0bb0bf42c5ce2fe7c",
    "sharingUrl": "https://app.juro.com/s1tEGduYQ",
    "owner": { "name": "Name Surname", "username": "user@juro.com" },
    "template": { "id": "5de9227402e24204247757c4", "name": "Infinity template" },
    "fields": [
      { "title": "address type", "type": "choice", "uid": "076fafa9-ff61-4eeb-b8a5-a8dfe0e2ae58", "value": "private" }
    ],
    "signingSides": [
      { "name": "Infinity industries", "uid": "fcfedf27-2b20-49ef-b408-3544c16dc064", "signatures": [ { "uid": "7b17e670-6c74-4d00-aa1c-54ead6666044", "signingUrl": "https://app.juro.com/counterparty/sign/Mbl9vNYIk" } ] }
    ]
  }
}
```

| Field | Description |
|-------|-------------|
| `event.type` | The event name (one of the types above). Dispatch on this. |
| `event.by` | Who triggered the event (`email`, `name`, `side`), where applicable |
| `event.*` | Event-specific details, such as `message` and `thread` for comments |
| `contract` | The contract object: `id`, `name`, `status`, `fields` (smartfields), `signingSides`, `owner`, `template`, URLs and dates |

`event` is an **object**, not a string: read `payload.event.type`.

## Delivery

- Method: `POST` with a JSON body.
- Juro's API docs don't document a retry schedule or delivery guarantees. Respond `2xx` quickly, process asynchronously, and make handlers idempotent.
- For a durable queue with retries and replay in front of your handler, use the [Hookdeck Event Gateway](https://github.com/hookdeck/webhook-skills/tree/main/skills/hookdeck-event-gateway).

## Full Event Reference

See the Webhooks section of [Juro's API documentation](https://api-docs.juro.com/#webhooks).
