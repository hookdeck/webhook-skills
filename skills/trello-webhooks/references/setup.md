# Setting Up Trello Webhooks

Trello webhooks are created **through the REST API only** — there is no dashboard
switch. Each webhook watches a single model (`idModel`) and delivers to a `callbackURL`.

## Prerequisites

- A Trello account and a **Power-Up** (app) on the
  [apps administration page](https://trello.com/apps/admin).
- Your **API key** and **application secret** (the secret is on the Power-Up's
  **Trello Auth** tab and is also its OAuth 1.0 secret).
- An **API token** authorizing your key to act for a Trello user.
- A publicly reachable HTTPS `callbackURL` that:
  - returns **`200`** to an HTTP **`HEAD`** request, and
  - has a **valid SSL certificate** (an invalid cert blocks creation; a missing
    cert does not).

## Get Your Secret

1. Go to the [apps administration page](https://trello.com/apps/admin) and open (or
   create) your Power-Up.
2. Open the **Trello Auth** tab and copy the application secret. It signs every
   webhook the app creates; set it as `TRELLO_SECRET`.
3. Copy the app's **API key** as well, which you need to create the webhook.

If your app uses OAuth 2.0 instead, webhooks are signed with the **client secret** on the
app's **OAuth 2.0** tab. Use a confidential client, because a public client has no
client secret.

## Get an API Token

Authorize your API key for a user (this token identifies whose boards/cards you can
watch). Direct the user to:

```
https://trello.com/1/authorize?expiration=never&scope=read&response_type=token&key=YOUR_API_KEY
```

The returned token is used in the webhook creation URL below.

## Register Your Endpoint

Find the `idModel` — the ID of the board, card, or list you want to watch. For a board,
open it and append `.json` to the URL, or call
`GET https://api.trello.com/1/boards/{boardId}?key=...&token=...` and read `id`.

Create the webhook:

```bash
curl -X POST "https://api.trello.com/1/tokens/{token}/webhooks/" \
  -H "Content-Type: application/json" \
  -d '{
    "key": "YOUR_API_KEY",
    "callbackURL": "https://example.com/webhooks/trello",
    "idModel": "ID_OF_BOARD_CARD_OR_LIST",
    "description": "My Trello webhook"
  }'
```

Before it creates the webhook, Trello sends an HTTP `HEAD` request to `callbackURL`.
**If that request doesn't get a `200`, the webhook isn't created** and the call fails.
On success Trello returns the webhook object (with its `id`).

With an OAuth 2.0 access token, create the webhook with the top-level route instead. The
token needs read access to the model (`read:board:trello` for a board, list or card):

```bash
curl -X POST "https://api.trello.com/1/webhooks" \
  -H "Authorization: Bearer {access_token}" \
  -H "Content-Type: application/json" \
  -d '{
    "callbackURL": "https://example.com/webhooks/trello",
    "idModel": "ID_OF_BOARD_CARD_OR_LIST",
    "description": "My Trello webhook"
  }'
```

> **Keep the callback URL exact.** The URL you register here is concatenated to the
> request body when Trello signs each delivery. Verify against the *identical* string
> (`TRELLO_CALLBACK_URL`) — including scheme, host, path, and any query string.

## Manage Webhooks

```bash
# List webhooks for a token
curl "https://api.trello.com/1/tokens/{token}/webhooks/?key=YOUR_API_KEY"

# Delete a webhook
curl -X DELETE "https://api.trello.com/1/webhooks/{webhookId}?key=YOUR_API_KEY&token={token}"
```

## Testing Locally

Trello's `HEAD` check only passes on a Hookdeck source of the **Trello** type. Create a Trello source named `trello` in the Hookdeck dashboard (this needs a Hookdeck
account), then forward it to your machine with the Hookdeck CLI:

```bash
npx hookdeck-cli listen 3000 trello --path /webhooks/trello
```

Register that source's URL, exactly as shown, as your `callbackURL`, and set the same
value as `TRELLO_CALLBACK_URL` so signatures verify. The CLI forwards Trello's signed
deliveries to your local handler.

## Reference

- [Trello webhooks guide](https://developer.atlassian.com/cloud/trello/guides/rest-api/webhooks/)
- [Trello REST API: webhooks](https://developer.atlassian.com/cloud/trello/rest/api-group-webhooks/)
