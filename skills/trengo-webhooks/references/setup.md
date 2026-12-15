# Setting Up Trengo Webhooks

## Prerequisites

- A Trengo account with permission to manage integrations
- A publicly reachable endpoint (use `npx hookdeck-cli listen 3000 trengo --path /webhooks/trengo` for local development)

## Create a Webhook

### In Trengo

Go to **Settings > Apps & Integrations > Webhooks** and add a webhook: give it a name, choose its **type** (e.g. `INBOUND`), and enter the URL. Repeat for each type you need.

Because most payloads don't name their type, give each webhook a distinct URL. The examples read a `type` query parameter:

```
https://example.com/webhooks/trengo?type=INBOUND
https://example.com/webhooks/trengo?type=TICKET_CLOSED
```

### Through the REST API

```bash
curl -X POST https://app.trengo.com/api/v2/webhooks \
  -H "Authorization: Bearer $TRENGO_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "Inbound messages", "type": "INBOUND", "url": "https://example.com/webhooks/trengo?type=INBOUND"}'
```

`name`, `type` and `url` are required. The API can also update and delete webhooks.

## Get Your Signing Secret

Every webhook is signed with a **signing secret** that Trengo shows for the webhook (Trengo's sample says the secret is "found in Trengo"; open the webhook under **Settings > Apps & Integrations > Webhooks**). Store it as `TRENGO_SIGNING_SECRET` and use it as UTF-8 text. If you create several webhooks, check whether they share a secret; if they don't, verify each URL with its own secret.

## Test Your Endpoint

Send a message to one of your Trengo channels (for `INBOUND`), reply from Trengo (`OUTBOUND`), or close a ticket (`TICKET_CLOSED`). With the Hookdeck CLI running you can inspect each form-encoded request and replay it while you develop.
