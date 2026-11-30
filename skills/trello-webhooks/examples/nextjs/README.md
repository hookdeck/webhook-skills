# Trello Webhooks - Next.js Example

Minimal example of receiving Trello webhooks with signature verification using the
Next.js App Router.

## Prerequisites

- Node.js 18+
- A Trello Power-Up and its application secret (the **Trello Auth** tab on the [apps administration page](https://trello.com/apps/admin))

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

3. Add your Trello application secret (`TRELLO_SECRET`) and the exact
   `TRELLO_CALLBACK_URL` you will register to `.env`.

## Run

```bash
npm run dev
```

Server runs on http://localhost:3000

The webhook route lives at `app/webhooks/trello/route.ts` and handles:

- `HEAD` — answers Trello's creation validation check with `200`
- `POST` — receives and verifies webhook events

## Test

### Using Hookdeck CLI

Trello's `HEAD` check only passes on a Hookdeck source of the Trello type, so create
one named `trello` in the Hookdeck dashboard first (this needs a Hookdeck account), then
forward it to localhost:

```bash
npx hookdeck-cli listen 3000 trello --path /webhooks/trello
```

Register that source's URL as the `callbackURL` when you create the Trello webhook,
exactly as shown, and set the same value as `TRELLO_CALLBACK_URL` so signatures verify.

### Run the tests

```bash
npm test
```

## Endpoint

- `POST /webhooks/trello` - Receives and verifies Trello webhook events
- `HEAD /webhooks/trello` - Answers the Trello creation validation check with `200`
