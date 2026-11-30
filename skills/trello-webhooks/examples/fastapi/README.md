# Trello Webhooks - FastAPI Example

Minimal example of receiving Trello webhooks with signature verification using FastAPI.

## Prerequisites

- Python 3.9+
- A Trello Power-Up and its application secret (the **Trello Auth** tab on the [apps administration page](https://trello.com/apps/admin))

## Setup

1. Create a virtual environment:
   ```bash
   python -m venv venv
   source venv/bin/activate  # On Windows: venv\Scripts\activate
   ```

2. Install dependencies:
   ```bash
   pip install -r requirements.txt
   ```

3. Copy environment variables:
   ```bash
   cp .env.example .env
   ```

4. Add your Trello application secret (`TRELLO_SECRET`) and the exact
   `TRELLO_CALLBACK_URL` you will register to `.env`.

## Run

```bash
uvicorn main:app --reload --port 8000
```

Server runs on http://localhost:8000

## Test

### Using Hookdeck CLI

Trello's `HEAD` check only passes on a Hookdeck source of the Trello type, so create
one named `trello` in the Hookdeck dashboard first (this needs a Hookdeck account), then
forward it to localhost:

```bash
npx hookdeck-cli listen 8000 trello --path /webhooks/trello
```

Register that source's URL as the `callbackURL` when you create the Trello webhook,
exactly as shown, and set the same value as `TRELLO_CALLBACK_URL` so signatures verify.

### Run the tests

```bash
pytest test_webhook.py -v
```

## Endpoints

- `POST /webhooks/trello` - Receives and verifies Trello webhook events
- `HEAD /webhooks/trello` - Answers the Trello creation validation check with `200`
- `GET /health` - Health check
