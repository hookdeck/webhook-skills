# Greenhouse Webhooks - Next.js Example

Minimal example of receiving Greenhouse Recruiting web hooks with `Signature` header verification, using the App Router.

## Prerequisites

- Node.js 20.9+
- A Greenhouse Recruiting user with access to **Configure > Dev Center > Web Hooks**

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Set `GREENHOUSE_WEBHOOK_SECRET` in `.env.local` to the Secret key you set on the web hook in Greenhouse.

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000 and receives `POST /webhooks/greenhouse`.

## Test

```bash
npm test
```

The tests generate real signatures (`Signature: sha256 <hex(HMAC-SHA256(secret, rawBody))>`).

### Receive real webhooks locally

```bash
npx hookdeck-cli listen 3000 greenhouse --path /webhooks/greenhouse
```

Use the printed HTTPS URL as the web hook's Endpoint URL in Greenhouse. Saving the web hook sends a ping, which should get `200`.

## Notes

- The route reads `await request.arrayBuffer()` so the signature is checked against the exact bytes; JSON is parsed afterwards.
- Missing, malformed or mismatched signatures get `401`. Every verified request gets `200`, including actions the example doesn't handle.
- Deduplicate on the `Greenhouse-Event-ID` header: Greenhouse retries any non-200 response.
