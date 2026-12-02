# Employment Hero Webhooks Overview

## What Employment Hero Sends

Employment Hero is an HR, payroll and employee-management platform. Its webhooks notify your endpoint when something you subscribed to changes in the organisation. You register them in the Developer Portal under **My Webhooks**.

**Plan:** "Webhooks access is currently available on a Platinum subscription and above."

These are the HR platform's webhooks. Employment Hero Payroll registers its own web hooks through the Payroll API (`/api/v2/business/{businessId}/webhookregistrations`), which this skill doesn't cover.

## What's Documented

| Topic | Documented? |
|---|---|
| Signature scheme | Yes: `X-EmploymentHero-Signature`, base64 HMAC-SHA256 of `<timestamp>.<body>`, base64-decoded secret key |
| Timestamp header | `X-EmploymentHero-Timestamp`; its format isn't stated |
| Success response | HTTP `200` |
| Retries | "it will be retried for a maximum of 3 times"; no timing |
| HTTP method | Not stated ("trigger an HTTP request to the URL") |
| Payload | Yes: `event` and `data`, with a schema and one example per resource on the [Webhook reference](https://developer.employmenthero.com/api-references/webhook) |
| Event names | 40 display names on [Webhook Events](https://developer.employmenthero.com/api-references/webhook/webhook-events.md); wire values in each resource's Data section |
| Event or delivery ID | None in the body |
| Timestamp tolerance | None |
| Test vector | None |

The resource Data sections only appear on the rendered Webhook page. The `.md` versions of the pages leave them out.

## Payload

```json
{
  "event": "pay_detail_updated",
  "data": {
    "id": "d4e5f6a7-b8c9-0123-defa-bc4567890123",
    "employee_id": "e826e79d-20d4-4b04-add2-8fa3c16cb7d8",
    "salary": 80000,
    "currency": "AUD",
    "salary_type": "Annum",
    "effective_from": "2026-01-01",
    "hours_per_week": 38,
    "change_reason": "Annual review",
    "comments": null,
    "updated_at": "2026-01-01T00:00:00.000+00:00",
    "superannuation_percentage": 11.5,
    "esct_rate": null,
    "employee_paid_irregularly": null,
    "apply_rolled_up_holiday_pay": null,
    "rolled_up_holiday_pay_percentage": null,
    "nwm_nlw_eligibility": null,
    "apprentice": null,
    "vacation_pay_percentage": null
  }
}
```

`data` is the resource the event is about. Some resources include their own `updated_at` (goals, key results, pay details, timesheet entries) or `occurred_at` (custom form responses); the envelope has no timestamp of its own.

## Events

| Data section | `event` values | Listed as |
|---|---|---|
| Employee | `employee_created`, `employee_onboarded`, `employee_updated`, `employee_offboarding` | Employee Created, Onboarded, Updated, Offboarding |
| Leave Request | `leave_request_created`, `_updated`, `_approved`, `_declined`, `_deleted` | Leave Request ... |
| Bank Account | `bank_account_created`, `_updated`, `_deleted` | Employee Bank Account ... |
| Employment History | `employment_history_created`, `_updated`, `_deleted` | Employment History ... |
| Timesheet Entry | `timesheet_entry_created`, `_updated`, `_deleted` | Timesheet Entry ... |
| Certification | `certification_created`, `_updated`, `_deleted`, `_archived` | Certification ... |
| Member Certification | `member_certification_created`, `_updated`, `_approved`, `_declined`, `_expired`, `_archived`, `_deleted` | Member Certification ... |
| Custom Form Response | `custom_form_response_submitted`, `_approved`, `_declined`, `custom_form_response_step_approved` | Custom Form Response ...; the last is "Partially Approved" |
| Goal | `goal_created`, `_updated`, `_deleted` | Goal ... |
| Key Result | `key_result_created`, `_updated`, `_deleted` | Key Result ... |
| Pay Detail | `pay_detail_updated` | Pay Detail Updated |
| Custom Field | `custom_field_created`, `_updated`, `_deleted` | Not on the Webhook Events list |
| Employee Custom Field | `employee_custom_field_created`, `_updated`, `_deleted` | Not on the Webhook Events list |

Archiving or unarchiving a goal or key result arrives as `goal_updated` or `key_result_updated` with `data.archived` showing the current state; there's no separate archive event for them.

## Idempotency

Retries (up to 3) can deliver the same body more than once. There's no event or delivery ID, and `data.id` is shared by every event about the same resource, so don't dedupe on it alone. The examples hash the raw body and ignore a repeat, and handlers should be safe to run twice.
