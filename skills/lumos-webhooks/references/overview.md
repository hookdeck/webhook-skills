# Lumos Webhooks Overview

## What Are Lumos Webhooks?

Lumos (identity governance) calls an HTTPS endpoint you register, with an HTTP POST and a JSON
body. Plain HTTP endpoints and endpoints that resolve to private addresses are rejected,
redirects fail the delivery, and all outbound traffic comes from two fixed IP addresses listed
in Lumos's [IP addresses](https://docs.lumos.com/for-admins/platform-administration/lumos-ip-addresses) article.

## Webhook Types

| Type | Covered here | Sent when | Reply Lumos needs |
|------|--------------|-----------|-------------------|
| SIEM | Yes | Every new Activity Log entry | Any 2xx |
| Provisioning | Yes | A Run Webhook step runs for an approved request | `204`, or `{"response": "PROVISIONED_USER"}` (`NO_PROVISIONING_ACTION` on failure) |
| Deprovisioning | Yes | Time-based access expires, an access review rejects an account, or an inactivity workflow removes one | `204`, or `{"response": "SUCCESS", "msg": "..."}` (`FAILURE` on failure) |
| Pre-Approval | No | A pre-approval rule that uses it is evaluated | A decision (`response: true`) |
| Request Validation | No | Someone requests access | Accept or reject, with a message |

A Provisioning or Deprovisioning reply Lumos can't parse is marked **Failed**, even if your work
finished. Lumos waits 15 seconds by default (Lumos Support can extend it for the whole
organization) and doesn't retry.

## Payload Structure

### SIEM webhook

One object, `event`, with `event_type` naming what happened. From Lumos's
[SIEM Webhooks](https://docs.lumos.com/integrations/webhooks-itsm-and-manual-tasks/siem-webhooks) page (actor details replaced):

```json
{
  "event": {
    "actor": {
      "actor_data": { "email": "user1@example.com", "family_name": "User", "given_name": "Example" },
      "actor_type": "ActivityActorType.LUMOS_USER"
    },
    "event_began_at": "2024-02-16T14:06:19.705603",
    "event_hash": "f9d5af2986701a4a9866b3bc4d5008eaae6602cf519664b28b4cc10ceef1763f99a915bf09468e114f2c893467d63806d62a5f5d7735ed381265654836101d8",
    "event_metadata": { "access_length": null, "error_message": null, "success_message": null },
    "event_type": "ADMIN_UPDATED_APP_ADMINS",
    "event_type_user_friendly": "Updated App Admins",
    "outcome": "SUCCEEDED",
    "targets": [
      {
        "target_data": { "app_id": "trains.com", "instance_id": "region/american-southwest", "user_friendly_label": "Train Ticket" },
        "target_type": "ActivityTargetType.APP_INSTANCE"
      }
    ]
  }
}
```

(`event_metadata` and `targets` are shortened here.) The 244 event types are on
[How Lumos Logs to Your SIEM](https://docs.lumos.com/integrations/webhooks-itsm-and-manual-tasks/how-lumos-logs-to-your-siem). Lumos's API reference says no two
activity-log entries share an `event_hash`, so deduplicate on it.

### Provisioning and Deprovisioning webhooks

No event name; each webhook is created as one type. From Lumos's
[Provisioning Webhooks](https://docs.lumos.com/integrations/webhooks-itsm-and-manual-tasks/provisioning-webhooks) page (user details replaced):

```json
{
  "application": { "app_id": "demo_app", "instance_id": "0ob3ggjlhx892dc4abcde", "user_friendly_label": "Demo App" },
  "permissions": [
    { "label": "Permission One Label", "value": "Permission One", "type": "PERMISSION", "source": "MANUAL" }
  ],
  "target_user": { "email": "user1@example.com", "given_name": "Example", "family_name": "User" },
  "access_length": 43189,
  "request_comment": "Give me access!",
  "request_task_url": "http://lumosidentity.com/tasks?requestId=12898293343",
  "custom_fields": { "username": "user1" }
}
```

Deprovisioning bodies have the same fields plus `user`, and no `access_length` or
`request_task_url`. `custom_fields` holds the app's custom intake fields, or `None` when it has
none. Lumos says payload fields can't be customised.

## Full Reference

- [Webhooks](https://docs.lumos.com/integrations/webhooks-itsm-and-manual-tasks/webhooks)
- [Creating Webhooks](https://docs.lumos.com/integrations/webhooks-itsm-and-manual-tasks/creating-webhooks) (expected replies)
- [Webhook FAQs](https://docs.lumos.com/integrations/webhooks-itsm-and-manual-tasks/webhook-faqs) (timeout, retries, custom headers)
- [Verifying Webhook Signatures](https://docs.lumos.com/integrations/webhooks-itsm-and-manual-tasks/verifying-webhook-signatures)
