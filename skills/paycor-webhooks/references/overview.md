# Paycor Event Notifications Overview

## What Are Paycor Event Notifications?

[Paycor](https://www.paycor.com) is an HR and payroll platform. Apps built with **AppCreator** (Paycor's developer portal) can subscribe to Event Notifications for the Data Access items they've been granted: if your app can *View Employee Information*, it can subscribe to employee events. Paycor then sends an HTTP `POST` with a JSON body to your **Event Notification URL** whenever a subscribed event happens for a client that activated your app.

Subscribe to events **before** clients activate the app: events added after a client's activation need the client to re-activate.

## Request Format

Headers:

| Header | Meaning |
|--------|---------|
| `paycor-signature` | Base64 HMAC-SHA256 of `<Event Notification URL><raw body><Date header>`, keyed with your Event Secret |
| `Date` | When Paycor sent the request; part of the signed content |

Body:

```json
{
  "EventType": "Employee.Created",
  "EventId": "e8cc9552-0a79-4c44-8358-fcdd8cf9c741",
  "TenantId": 851966,
  "LegalEntityId": 770137,
  "ItemId": "5441d21d-4ef7-4530-b77f-99ac0a281065",
  "ExtendedProperties": {},
  "ChangedFields": [],
  "Resource": {
    "Id": "5441d21d-4ef7-4530-b77f-99ac0a281065",
    "Url": "/v2/employees/5441d21d-4ef7-4530-b77f-99ac0a281065"
  }
}
```

| Field | Meaning |
|-------|---------|
| `EventType` | The event name (see below) |
| `EventId` | Unique event ID: use it for deduplication |
| `TenantId` / `LegalEntityId` | The Paycor client the event belongs to |
| `ItemId` | ID of the changed item (employee, pay rate, payrun planner...) |
| `ExtendedProperties` | Event-specific details, e.g. `Status` for onboarding, `PayrollId` / `CheckDate` for payruns |
| `Resource.Url` | The Paycor API path to fetch the current data from |

The notification tells you what changed; call the Paycor API (`Resource.Url`) for the data.

## Common Event Types

| Event | Triggered When |
|-------|----------------|
| `LegalEntity.Onboarding` / `LegalEntity.Activation` | A client starts onboarding / activates your app |
| `LegalEntity.Offboarding` / `LegalEntity.Deactivation` | A client offboards / revokes access |
| `Employee.Activation` / `Employee.Deactivation` | Employee-level app activation changes (employee application type) |
| `Employee.Created` / `Employee.Modified` / `Employee.Deleted` | Employee records change |
| `Person.Created` / `Person.Modified` | Person records change |
| `Employee.PayRate.Created` / `.Modified` / `.Deleted` | Pay rates change |
| `Employee.DirectDeposit.Created` / `.Modified` | Direct deposits change |
| `Employee.Earning.Created` / `.Modified`, `Employee.Deduction.Created` / `.Modified` | Earnings and deductions change |
| `Payroll.Payrun.Distributed` | A payrun's pay data is distributed (`Resource.Url` points to the paydata) |
| `Employee.TimeOffRequest.Created` / `.Modified` | Time-off requests change |

## All Documented Event Types

- **App activation:** `LegalEntity.Onboarding`, `LegalEntity.Activation`, `LegalEntity.Offboarding`, `LegalEntity.Deactivation`, `Employee.Activation`, `Employee.Deactivation`, `Tenant.LegalEntity.Lost`
- **Person / employee:** `Person.Created`, `Person.Modified`, `Employee.Created`, `Employee.Modified`, `Employee.Deleted`, `Employee.Transferred`, `Employee.Distributed.Update`, `Employee.CustomField.Modified`, `Employee.Certification.Modified`
- **Pay:** `Employee.PayRate.Created`, `Employee.PayRate.Modified`, `Employee.PayRate.Deleted`, `Employee.Unpaid.PayRate.Created`, `Employee.Unpaid.PayRate.Modified`, `Employee.Unpaid.PayRate.Deleted`, `Employee.Earning.Created`, `Employee.Earning.Modified`, `Employee.Deduction.Created`, `Employee.Deduction.Modified`, `Employee.DirectDeposit.Created`, `Employee.DirectDeposit.Modified`, `Employee.HSAAccount.Created`, `Employee.HSAAccount.Modified`
- **Benefits and compliance:** `Employee.BenefitClassification.Created`, `Employee.BenefitClassification.Modified`, `Employee.WorkersCompensation.Created`, `Employee.WorkersCompensation.Modified`
- **Onboarding:** `Employee.Onboarding.Created`, `Employee.Onboarding.Modified`, `Employee.Onboarding.Deleted`, `Employee.Onboarding.Hired`
- **Scheduling and time:** `Employee.Schedule.Created`, `Employee.Schedule.Modified`, `Employee.TimeOffRequest.Created`, `Employee.TimeOffRequest.Modified`, `Time.Punch.Data`, `Time.SimplePunch.Data`
- **Legal entity:** `LegalEntity.Created`, `LegalEntity.Modified`, `LegalEntity.Deduction.Created`, `LegalEntity.Deduction.Modified`, `LegalEntity.Paygroup.Created`, `LegalEntity.Paygroup.Modified`, `LegalEntity.WorkLocation.Created`, `LegalEntity.WorkLocation.Modified`, `LegalEntity.WorkLocation.Deactivated`, `LegalEntity.WorkCompensation.AdjustmentReady`, `Department.Created`, `Department.Modified`
- **Payroll and GL:** `Payroll.Payrun.Distributed`, `Payroll.LegalEntity.Suspension.Modified`, `GeneralLedger.Published`, `GeneralLedgerJobCosting.Published`

## Delivery and Retries

Paycor's Event Notification page doesn't document a retry policy or timeout. Respond with a 2xx quickly, do the API calls in a background job, and dedupe on `EventId` in case a notification is delivered more than once.

## Full Event Reference

See the Event Triggers section of [Paycor's Event Notification documentation](https://developers.paycor.com/event-notification).
