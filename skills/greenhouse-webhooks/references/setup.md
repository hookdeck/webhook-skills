# Setting Up Greenhouse Webhooks

## Prerequisites

- A Greenhouse Recruiting user with access to **Configure > Dev Center > Web Hooks**
- A public **HTTPS** endpoint that accepts `POST` (Greenhouse rejects plain `http` URLs)

## Get Your Signing Secret

Paste the Secret key you set on the web hook in Greenhouse.

Greenhouse does not generate the secret for you: you type the **Secret key** yourself when creating the web hook. Use a long random value, for example:

```bash
openssl rand -hex 32
```

Store the same value as `GREENHOUSE_WEBHOOK_SECRET` in your app (and, if you use Hookdeck, in the Greenhouse source's secret field).

## Register Your Endpoint

1. In Greenhouse Recruiting, go to **Configure > Dev Center > Web Hooks**.
2. Create a web hook:
   - **Name**: any label for your reference.
   - **Event**: the event that triggers it, for example *Application created* (`new_candidate_application`), *Candidate stage change* (`candidate_stage_change`) or *Candidate hired* (`hire_candidate`), as the docs name them. A web hook fires for the event you pick, so create one per event you need; they can share the same URL and Secret key.
   - **Endpoint URL**: your HTTPS URL, for example `https://example.com/webhooks/greenhouse`.
   - **Secret key**: the value you stored as `GREENHOUSE_WEBHOOK_SECRET`.
3. Optional **Advanced settings**: Basic authentication username/password (sent in the `Authorization` header) and Additional Headers. Most setups don't need them; the `Signature` header already authenticates the request.
4. Save. Greenhouse pings the URL straight away. If the ping fails, the web hook is created **disabled**: fix the endpoint and re-enable it.

## Local Development

```bash
# Express and Next.js
npx hookdeck-cli listen 3000 greenhouse --path /webhooks/greenhouse

# FastAPI
npx hookdeck-cli listen 8000 greenhouse --path /webhooks/greenhouse
```

Use the printed HTTPS Hookdeck URL as the web hook's Endpoint URL. Saving the web hook sends the ping through the tunnel, which is a quick way to confirm the Secret key matches.

## Testing

Greenhouse has no separate test mode. Use a sandbox or test job and candidate: create an application, move it between stages, or mark it hired to trigger the matching web hooks. Hookdeck's web UI lets you inspect and replay each delivery.
