# Appwrite Webhooks Overview

## What Are Appwrite Webhooks?

[Appwrite](https://appwrite.io) is a backend platform (auth, databases, storage, functions, messaging, sites). A project webhook subscribes to platform events; when one fires, Appwrite sends an HTTP `POST` with a JSON body to the webhook's URL. The body is the resource the event is about, in the same shape the REST API returns (a User, Row, File, Execution...). There is no envelope and no event field in the body: the event names are in the `X-Appwrite-Webhook-Events` header.

## Request Headers

| Header | Meaning |
|--------|---------|
| `X-Appwrite-Webhook-Signature-256` | `sha256=` + hex HMAC-SHA256 of `<delivery id>.<timestamp>.<raw body>` (Appwrite Cloud, self-hosted 2.8+) |
| `X-Appwrite-Webhook-Delivery-Id` | Identifies the event for this webhook; the same on every retry and redelivery; signed |
| `X-Appwrite-Webhook-Timestamp` | Unix seconds when this attempt was sent; fresh on each retry; signed |
| `X-Appwrite-Webhook-Signature` | **Deprecated**: base64 HMAC-SHA1 of the webhook URL + body. Older self-hosted versions send only this |
| `X-Appwrite-Webhook-Events` | Comma-separated event names the event matches, most specific first (not signed) |
| `X-Appwrite-Webhook-Id` / `-Name` / `-Project-Id` / `-User-Id` | Webhook and project details, and the user who triggered the event (empty for API keys). Not signed |
| `User-Agent` | `Appwrite-Server ...` |

## How Are Events Named?

Events are dot-separated paths with resource IDs, and you subscribe with `*` wildcards in place of IDs. A delivery's `X-Appwrite-Webhook-Events` header lists the concrete name and every wildcard form it matches, for example:

```
X-Appwrite-Webhook-Events: users.64f0c1.create,users.*.create,users.64f0c1,users.*
```

Check whether the list contains the wildcard pattern you care about (`users.*.create`) rather than parsing IDs out of it.

## Common Event Types

| Event | Triggered When | Body |
|-------|----------------|------|
| `users.*.create` | A user is created | User |
| `users.*.update` / `users.*.update.email` / `users.*.update.status` | A user changes | User |
| `users.*.delete` | A user is deleted | User |
| `users.*.sessions.*.create` | A session is created | Session |
| `teams.*.memberships.*.create` | A team membership is created | Membership |
| `tablesdb.*.tables.*.rows.*.create` | A row is created | Row |
| `tablesdb.*.tables.*.rows.*.update` / `.upsert` / `.delete` | A row changes | Row |
| `buckets.*.files.*.create` | A file (chunk) is uploaded: fires per 5MB chunk; complete when `chunksUploaded` equals `chunksTotal` | File |
| `functions.*.executions.*.update` | A function execution changes | Execution |
| `functions.*.deployments.*.update` | A deployment changes | Deployment |
| `messages.*.create` | A messaging message is created | Message |

Collections, documents and attributes are deprecated in favour of tables, rows and columns, and the `databases.*` event prefix has been replaced by `tablesdb.*`. Legacy databases and older versions use names such as `databases.*.collections.*.documents.*.create`; handle both if you have legacy data.

## Delivery and Retries

- Appwrite waits up to **15 seconds** for a response; a connection error or a status of 400 or more is a failure
- Each attempt gets a fresh `X-Appwrite-Webhook-Timestamp` and signature, but keeps the same `X-Appwrite-Webhook-Delivery-Id`
- After repeated failed attempts (10 by default on self-hosted, `_APP_WEBHOOK_MAX_FAILED_ATTEMPTS`) the webhook is paused and the project owners get an email; re-enable it in the Console
- Keep processed delivery IDs for as long as retries or redeliveries can happen, and record an ID only after processing succeeds

## Full Event Reference

See [Appwrite's webhooks documentation](https://appwrite.io/docs/advanced/platform/webhooks) and the [events list](https://appwrite.io/docs/advanced/platform/events).
