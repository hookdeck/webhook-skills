# SAP Emarsys Webhooks Overview

## What Are SAP Emarsys Webhooks?

SAP Emarsys (now SAP Engagement Cloud) Automation programs have a **Webhook node**. When a contact
reaches it, Emarsys makes an HTTPS `POST` request with a JSON body to the URL defined in a **Webhook node preset**. The preset fixes the URL, the
authentication method and the body, so what arrives is defined by your own configuration, not by
a vendor event catalog.

Calls are not signed. Authentication is one of:

| Method (preset) | Covered here and by Hookdeck's `EMARSYS` source |
|-----------------|-----------------------------------------------|
| HTTP basic authentication (username and password) | Yes |
| JWT authentication (secret key) | No |
| OAuth2 | No |

## Are There Event Types?

No. There is no vendor event field and no list of event names to switch on. The examples use
two clearly labelled **illustrative** payloads:

| Illustrative payload | Shape |
|----------------------|-------|
| Webhook node contact payload | Contact field values and Additional data at the top level |
| Webhook node with event_data | The same, plus `event_data` with the triggering event's attributes |

## Payload Structure

| Key | Description |
|-----|-------------|
| Contact field values | Whichever fields the preset selects, at the top level |
| Additional data | Static key-value pairs, at the top level |
| `event_data` | Optional; attributes of the event that triggered the program |
| `deduplication_id` | Operational field for idempotency |
| `ems_program_id` | Operational field: the ID of the program where the node was triggered |
| `event_time` | Operational field: when the Webhook node was triggered |

The three operational fields can be renamed or removed in the preset; adjust your code if you
rename them. Contact and additional data are a single level; `event_data` is the only nested
object, and it is empty in programs without an event payload.

SAP's Webhook Node page prints this example (the page leaves out the comma after
`email_address`; it is restored here):

```json
{
  "event_time": "2021-04-01T17:08:44Z",
  "email_address": "example@example.com",
  "event_data": {
    "event_time": "2021-04-01T17:05:11Z",
    "order_id": 4534322,
    "Order_status": "shipped"
  },
  "scenario": "shipping_update"
}
```

`email_address` is a contact field and `scenario` an additional-data field chosen in that preset.

## Retries and Fail-safe Mode

- Each request times out after 20 seconds, and requests go one contact at a time.
- Only `20x` counts as received. A timeout, `30x` (not followed), `408`, `429`, other `4xx` and
  `5xx` are retried with intervals growing from 30 s to 10 min.
- After the 11th failed attempt the program goes to **Fail-safe mode**.
- Returning `406` makes the contact exit the program, which keeps running. Use it for a body you can
  never process, so the program isn't pushed toward Fail-safe mode by retries.

Retries re-send the same contact, so deduplicate with `deduplication_id` when present.

## Full Reference

See SAP's [Webhook Node](https://help.sap.com/docs/SAP_EMARSYS/f8e2fafeea804018a954a8857d9dfff3/fdef803874c11014bb3d84b02f215ff1.html), [Creating a Webhook Node Preset](https://help.sap.com/docs/SAP_EMARSYS/f8e2fafeea804018a954a8857d9dfff3/9146e550b3a74b258b2dc1643dd51e00.html) and [Webhook Node Response Codes](https://help.sap.com/docs/SAP_EMARSYS/f8e2fafeea804018a954a8857d9dfff3/0faaa5626c044a36b1352c52bb05506b.html).
