# Smartcar Webhooks - Next.js Example

Minimal example of receiving Smartcar webhooks in a Next.js App Router route
handler, with `SC-Signature` verification and VERIFY-challenge handling.

## Prerequisites

- Node.js 18+
- A Smartcar Dashboard account and an **Application Management Token** (AMT)

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env.local
   ```

3. Add your Application Management Token to `.env.local` as
   `SMARTCAR_MANAGEMENT_TOKEN`.

## Run

```bash
npm run dev
```

The webhook route is served at http://localhost:3000/webhooks/smartcar

## Test

```bash
npm test
```

## Receive real webhooks locally

Smartcar sends a `VERIFY` challenge when you save the webhook and waits for the
answer, so the URL you register has to return the hashed challenge itself.

- **Hookdeck:** create a source with the **Smartcar** source type in Hookdeck
  Event Gateway and enter your Application Management Token as its webhook
  signing secret. That source answers `VERIFY` for you. Register its URL in the
  Smartcar Dashboard, then forward its events to this server:

  ```bash
  hookdeck listen 3000 <your-smartcar-source-name> --path /webhooks/smartcar
  ```

- **Direct tunnel:** expose port 3000 with a tunnel that passes your server's
  response back (Smartcar's docs use ngrok), and this handler answers `VERIFY`.

## How it works

- `app/webhooks/smartcar/route.ts` handles `POST`:
  - every request, `VERIFY` included → checks the `SC-Signature` header (hex
    HMAC-SHA256 of the raw body, keyed with the AMT) and returns `401` if it fails
  - `VERIFY` → responds `200` with `{"challenge": <hex HMAC of data.challenge>}`
  - `VEHICLE_STATE` / `VEHICLE_ERROR` → processes the event and returns `200`

The route reads the raw body with `await request.text()` and checks the
signature over it with Node's `crypto`, because the official
[`smartcar`](https://www.npmjs.com/package/smartcar) SDK's `verifyPayload`
hashes a re-serialized object. The SDK's `hashChallenge` answers `VERIFY`.
