# Zocdoc Webhooks Overview

## What Are Zocdoc Webhooks?

Zocdoc's healthcare booking API sends webhooks as signed HTTPS `POST` requests to a URL you give the Zocdoc API team. There are two kinds of notification:

- **Appointment status changes** for appointments booked via `/v1/appointments/`, such as a cancellation or a reschedule.
- **Insurance reference-data changes** to plans and carriers.

There is no self-serve dashboard for webhook subscriptions: the URL and the shared signing key are arranged with the Zocdoc API team.

## Common Event Types

Dispatch on the body's `event_type` field.

| Event | Triggered When | Common Use Cases |
|-------|----------------|------------------|
| `appointment_updated` | A provider-initiated change to an appointment (`appointment_update_type`: `updated`, `cancelled`, or `created`) | Sync the appointment, notify the patient, react to `changed_attributes` |
| `insurance_plans_updated` | A plan field exposed by the API changes | Re-fetch the plan (Get Insurance Plan) if a field you use changed |
| `insurance_carriers_updated` | A field on the carrier itself (such as its name) changes | Re-fetch any plan you hold with that carrier to read the new value |

Notes from Zocdoc's docs:

- For the patient booking use case, appointment webhooks are sent **only for provider-initiated changes**. For actions you (or the patient) take through the API, update your systems from the API response; don't wait for a webhook.
- `appointment_update_type` `created` is only sent in the provider scheduling use case.
- An `insurance_carriers_updated` notification does not mean the carrier's plans changed.
- A change to a Zocdoc-internal field sends nothing.

## Event Payload Structure

### `appointment_updated`

```json
{
  "data": {
    "appointment_data": {
      "appointment_id": "62g4ar44-1yv9-0931-dl3t-e9c2174kks09",
      "appointment_updated_timestamp": "2023-06-14T17:06:54.9430804Z",
      "appointment_update_type": "updated",
      "changed_attributes": [
        { "attribute_path": "appointment.start_time" },
        { "attribute_path": "patient.uploaded_attachments", "attachment_type": "id_card" }
      ]
    },
    "data_type": "appointment_data"
  },
  "event_type": "appointment_updated",
  "webhook_timestamp": "2023-06-14T17:08:54.9430839Z"
}
```

| Field | Description |
|-------|-------------|
| `event_type` | `appointment_updated` (currently the only appointment event) |
| `data.data_type` | `appointment_data` (currently the only value) |
| `data.appointment_data.appointment_id` | The Zocdoc appointment ID |
| `data.appointment_data.appointment_update_type` | `updated`, `cancelled`, or `created` |
| `data.appointment_data.changed_attributes` | Present when attributes changed; each entry has `attribute_path`, plus `attachment_type` for `patient.uploaded_attachments` |
| `webhook_timestamp` | When the notification was produced (ISO 8601) |

The Sandbox mock always includes a `practice_id`; real webhooks include it only for Partner Connect apps.

### `insurance_plans_updated` / `insurance_carriers_updated`

```json
{
  "event_id": "evt_4f2c8a91d0b34e6f8a1c7d5e9b0f2a63",
  "event_type": "insurance_plans_updated",
  "event_time_utc": "2026-01-15T14:30:00Z",
  "changed_entities": [
    {
      "insurance_plan_id": "ip_5432",
      "changed_attributes": [{ "attribute_path": "insurance_plan.name" }]
    }
  ]
}
```

| Field | Description |
|-------|-------------|
| `event_id` | For support requests. **Not** a dedup key |
| `changed_entities` | 1 to 100 entries. Each has `insurance_plan_id` (plans) or `insurance_carrier_id` (carriers), never both. A larger change arrives as several notifications |
| `changed_attributes[].attribute_path` | The field that changed, such as `insurance_plan.status` or `insurance_carrier.name` |

To process: skip entries whose `changed_attributes` list no field you use, then fetch the rest from Get Insurance Plan. Dedup on `insurance_plan_id` or `insurance_carrier_id`.

## Delivery and Retries

- Zocdoc times out after **5 seconds**. Return `2xx` quickly and process asynchronously.
- Zocdoc retries only when it cannot connect, gets no response within 5 seconds, or the connection drops. It does **not** retry based on the status code you return.
- Up to **15 attempts**: retries start after 5 minutes and double each time, capped just under 12 hours apart, so the last attempt comes about 4 days after the first.
- A retry can deliver a notification you already processed, so make processing idempotent.

## Full Event Reference

See [Zocdoc's webhook documentation](https://api-docs.zocdoc.com/guides/webhooks).
