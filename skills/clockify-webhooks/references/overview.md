# Clockify Webhooks Overview

## What Clockify Sends

A JSON `POST` to the webhook's URL each time its event happens in the workspace, with:

- `Clockify-Signature`: the webhook's token
- `clockify-webhook-event-type`: the event name (documented for add-on webhooks)

Clockify's docs show no request body for any event and document no event ID. Read a real payload in the webhook's **Details** (each attempt shows its status and payload) before relying on any field.

## Event Types

Each webhook watches one `webhookEvent`. Values in the API reference include:

- **Time entries:** `NEW_TIME_ENTRY`, `NEW_TIMER_STARTED`, `TIMER_STOPPED`, `TIME_ENTRY_UPDATED`, `TIME_ENTRY_DELETED`, `TIME_ENTRY_SPLIT`, `TIME_ENTRY_RESTORED`
- **Projects, tasks, clients, tags:** `NEW_PROJECT`, `PROJECT_UPDATED`, `PROJECT_DELETED`, `NEW_TASK`, `TASK_UPDATED`, `TASK_DELETED`, `NEW_CLIENT`, `CLIENT_UPDATED`, `CLIENT_DELETED`, `NEW_TAG`, `TAG_UPDATED`, `TAG_DELETED`
- **Users and groups:** `USER_JOINED_WORKSPACE`, `USER_DELETED_FROM_WORKSPACE`, `USER_DEACTIVATED_ON_WORKSPACE`, `USER_ACTIVATED_ON_WORKSPACE`, `USER_EMAIL_CHANGED`, `USER_UPDATED`, `USERS_INVITED_TO_WORKSPACE`, `USER_GROUP_CREATED`, `USER_GROUP_UPDATED`, `USER_GROUP_DELETED`
- **Invoices, approvals, time off, expenses, scheduling:** `NEW_INVOICE`, `INVOICE_UPDATED`, `NEW_APPROVAL_REQUEST`, `APPROVAL_REQUEST_STATUS_UPDATED`, `TIME_OFF_REQUESTED`, `TIME_OFF_REQUEST_APPROVED`, `TIME_OFF_REQUEST_REJECTED`, `EXPENSE_CREATED`, `EXPENSE_UPDATED`, `ASSIGNMENT_CREATED`, `ASSIGNMENT_PUBLISHED`, and others

The full list is the 51 values of `webhookEvent` in the API reference. Some events need a paid plan. A webhook for an unsupported event can be created disabled.

## Retries

From Clockify's [help center](https://clockify.me/help/administration/api-webhook-settings): if your endpoint is unavailable, Clockify retries up to 4 times over 72 hours: 12 seconds after the failure, then 10 minutes later, 30 minutes later, and 72 hours later. Only 2xx responses count as succeeded. Each webhook's **Details** page lists attempts, and **Resend** redelivers any of them.

Timed-out or non-2xx responses are marked Failed or Retrying; the timeout length isn't documented. The API's webhook object lists `DELIVERY_FAILURES` among `disabledReasons`: a webhook can be disabled after too many failed deliveries.

There's no documented event ID, and a retry or manual **Resend** delivers the same event again, so make handlers idempotent (write state rather than appending). Clockify doesn't document delivery order; when it matters, fetch the current object from the API.
