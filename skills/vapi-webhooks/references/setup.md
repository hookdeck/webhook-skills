# Setting Up the Vapi Server URL

## Prerequisites

- A [Vapi account](https://dashboard.vapi.ai) with an assistant, phone number, or
  tool to receive events for.
- A publicly reachable **HTTPS** endpoint that accepts `POST`.

## Configure the Server URL

You can set a server URL at four levels. Only one receives a given message: the
highest-priority one set for it.

**Function tool > Assistant > Phone Number > Organization.**

- **Organization:** Dashboard > **Org Settings** (under **Manage**) > **Server URL**,
  with **Timeout** and **Authorization** > **Credential**.
- **Phone number / assistant / function tool:** in the Dashboard (an assistant's
  **Advanced** tab > **Webhook Server**), or the `server` object on that resource:

  ```json
  {
    "server": {
      "url": "https://api.example.com/webhooks/vapi",
      "timeoutSeconds": 20,
      "credentialId": "YOUR_CREDENTIAL_ID"
    }
  }
  ```

Choose which messages an assistant sends with `serverMessages`. Setting it
replaces the default list, so include every type you need.

## Attach an HMAC Credential

**By default a server URL has no authentication.** To have Vapi sign requests:

1. Dashboard > **Integrations** > **Server Configuration** > **Add Custom
   Credential**, with **HMAC** as the authentication type.
2. Enter a **Secret Key** and pick an **Algorithm** (SHA256 unless you need
   another). Keep the other defaults: signature header `x-signature`, timestamp
   header `x-timestamp`, **Include Timestamp** on, payload format
   `{timestamp}.{body}`, hex encoding.
3. Set the credential's ID as `server.credentialId` on the server URL that
   receives the messages. Always set it: without it, Vapi may sign with a
   different credential from your organization.
4. Store the secret; the dashboard won't show it again:

   ```bash
   VAPI_WEBHOOK_SECRET=your_hmac_secret
   ```

Bearer Token (`Authorization: Bearer <token>`, or `X-Vapi-Secret` for the legacy
inline `server.secret`) and OAuth 2.0 credentials are the alternatives; see
[verification.md](verification.md).

## Retries and Timeouts

- `timeoutSeconds` is 20 by default (1 to 300). `assistant-request` always has
  7.5 seconds.
- Vapi doesn't retry by default. Add a `backoffPlan` through the API (the
  Dashboard can't set it):

  ```json
  {
    "server": {
      "url": "https://api.example.com/webhooks/vapi",
      "backoffPlan": { "type": "exponential", "maxRetries": 3, "baseDelaySeconds": 1 }
    }
  }
  ```

  `maxRetries` is the total number of attempts including the first, so this makes
  up to three. `assistant-request` is never retried.

## Respond Correctly

- **Informational messages:** return a `2xx` promptly (no body needed).
- **Request/response messages** (`assistant-request`, `tool-calls`,
  `transfer-destination-request`, `knowledge-base-request`,
  `handoff-destination-request`): return `200` with the JSON body Vapi expects.
- **Failed verification:** return `401`.

## Testing

- Place a real test call (or trigger a chat/session) in your Vapi account and
  watch the messages arrive. **Logs** > **Webhooks** in the Dashboard shows each
  logged delivery with its response code (there's no API for it, and no resend).
- **Local development.** `vapi listen` is a *local forwarder only* — it does not
  create a public tunnel. Pair it with a tunnel, or just use the Hookdeck CLI
  (which gives you a public URL and an inspector):

  ```bash
  # Option A: Vapi CLI forwarder (default listen port 4242) + your own tunnel
  vapi listen --forward-to localhost:3000/webhooks/vapi

  # Option B: Hookdeck CLI — public HTTPS URL + replay UI, no account needed
  npx hookdeck-cli listen 3000 vapi --path /webhooks/vapi
  ```

  Register the resulting public HTTPS URL as your Server URL in the dashboard.

> The Vapi CLI forwarder adds debug headers (`X-Forwarded-For`,
> `X-Original-Host`, `X-Webhook-Event`, `X-Webhook-Timestamp`) when forwarding.
> These are **CLI debug headers, not part of Vapi's production wire format** —
> don't rely on them in your handler.

## Full Documentation

- [Server URL](https://docs.vapi.ai/server-url)
- [Server Authentication](https://docs.vapi.ai/server-url/server-authentication)
- [Server Events](https://docs.vapi.ai/server-url/events)
