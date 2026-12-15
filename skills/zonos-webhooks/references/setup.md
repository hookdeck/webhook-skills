# Setting Up Zonos Webhooks

## Prerequisites

- A Zonos account and API credentials for the GraphQL API
- A publicly reachable HTTPS endpoint (for local development: `npx hookdeck-cli listen 3000 zonos --path /webhooks/zonos`)

## Create a Webhook (and Save Its Secret)

Webhooks are created with the `webhookCreate` mutation, one per type:

```graphql
mutation WebhookCreate($input: WebhookCreateInput!) {
  webhookCreate(input: $input) {
    id
    url
    type
    status
    secret
    headers { key }
  }
}
```

Variables:

```json
{
  "input": {
    "type": "ORDER_CREATED",
    "url": "https://example.com/webhooks/zonos?type=ORDER_CREATED",
    "status": "ENABLED"
  }
}
```

**Save the `secret` from the response.** Zonos returns it only here. Store it as `ZONOS_WEBHOOK_SECRET`; it's used as UTF-8 text.

`headers` (optional) adds custom headers to every request; they are sent alongside `zonos-signature`, not instead of it.

## Name the Type in the URL

Order bodies carry no type field, so put the type in each order webhook's URL (`?type=ORDER_CREATED`, `?type=ORDER_STATUS_CHANGED`, ...) or use a route per type. Shipment, modification and return bodies carry `eventType`, so a shared URL works for them.

## Edit or Disable a Webhook

`webhookUpdate` edits an existing webhook (for example its `url` or `status`). The secret isn't returned again: if you lose it, create a new webhook.

## Check Deliveries

```graphql
query WebhookLogs($first: Int, $after: String, $filter: WebhookLogsFilterInput) {
  webhookLogs(first: $first, after: $after, filter: $filter) {
    edges { node { id type url createdAt responseStatus } }
  }
}
```
