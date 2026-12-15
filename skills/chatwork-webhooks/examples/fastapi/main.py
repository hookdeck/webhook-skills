# Generated with: chatwork-webhooks skill
# https://github.com/hookdeck/webhook-skills
import base64
import binascii
import hashlib
import hmac
import json
import os
import re
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

load_dotenv()

app = FastAPI()

# X-ChatWorkWebhookSignature is the 44-character padded base64 of a 32-byte digest
SIG_RE = re.compile(r"[A-Za-z0-9+/]{43}=")


def decode_chatwork_token(token: Optional[str]) -> Optional[bytes]:
    """Decode the webhook token into the HMAC key.

    Chatwork signs with the token's base64-DECODED bytes, not the token string.
    Returns None if the token is missing or not valid base64.
    """
    if not token:
        return None
    try:
        # Trim a pasted trailing newline from the env value (never trim the header)
        key = base64.b64decode(token.strip(), validate=True)
    except (binascii.Error, ValueError):
        return None
    return key or None


def verify_chatwork_signature(
    raw_body: bytes, signature: Optional[str], token: Optional[str]
) -> bool:
    """Verify a Chatwork webhook signature:
    base64(HMAC-SHA256(key = base64_decode(token), msg = raw body)).
    """
    if not signature or not SIG_RE.fullmatch(signature):
        return False
    key = decode_chatwork_token(token)
    if key is None:
        return False

    expected = base64.b64encode(hmac.new(key, raw_body, hashlib.sha256).digest())
    # Compare bytes, never str. Both are 44 ASCII characters here.
    return hmac.compare_digest(expected, signature.encode("ascii"))


@app.post("/webhooks/chatwork")
async def chatwork_webhook(request: Request):
    token = os.environ.get("CHATWORK_WEBHOOK_SECRET")
    if decode_chatwork_token(token) is None:
        print("CHATWORK_WEBHOOK_SECRET is missing or is not valid base64")
        return JSONResponse({"error": "Webhook token not configured"}, status_code=500)

    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()

    # Prefer the header; Chatwork also sends the same value as a query parameter
    signature = request.headers.get("x-chatworkwebhooksignature") or request.query_params.get(
        "chatwork_webhook_signature"
    )

    # Verify the signature before trusting the payload
    if not verify_chatwork_signature(raw_body, signature, token):
        print("Chatwork webhook signature verification failed")
        return JSONResponse({"error": "Invalid signature"}, status_code=401)

    # Parse only after verification
    try:
        payload = json.loads(raw_body)
    except ValueError:
        return JSONResponse({"error": "Invalid JSON"}, status_code=400)
    if not isinstance(payload, dict):
        return JSONResponse({"error": "Invalid payload"}, status_code=400)

    event_type = payload.get("webhook_event_type")
    event = payload.get("webhook_event") or {}
    print(
        f"Received {event_type} (setting {payload.get('webhook_setting_id')}, "
        f"time {payload.get('webhook_event_time')})"
    )

    # Chatwork never retries and expects a 200 within 10 seconds:
    # queue slow work instead of doing it here.
    if event_type == "message_created":
        # Skip your bot's own messages (account_id) to avoid reply loops
        print(f"Message {event.get('message_id')} posted in room {event.get('room_id')} by {event.get('account_id')}")
    elif event_type == "message_updated":
        print(f"Message {event.get('message_id')} edited in room {event.get('room_id')} (update_time {event.get('update_time')})")
    elif event_type == "mention_to_me":
        print(f"Account {event.get('from_account_id')} mentioned {event.get('to_account_id')} in room {event.get('room_id')}")
    else:
        print(f"Unhandled event type: {event_type}")

    # Keep the response small (Chatwork's limit is 2,048 bytes)
    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
