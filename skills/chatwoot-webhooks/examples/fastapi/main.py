# Generated with: chatwoot-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hashlib
import hmac
import json
import os
import re
import time
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

load_dotenv()

app = FastAPI()

# X-Chatwoot-Signature is "sha256=" followed by a 64-character lowercase hex digest
SIG_RE = re.compile(r"sha256=[0-9a-f]{64}")


def verify_chatwoot_signature(
    raw_body: bytes,
    signature: Optional[str],
    timestamp: Optional[str],
    secret: Optional[str],
) -> bool:
    """Verify a Chatwoot webhook signature.

    X-Chatwoot-Signature = "sha256=" + hex(HMAC-SHA256(secret, "<X-Chatwoot-Timestamp>.<raw body>"))
    """
    if not signature or not timestamp or not secret or not SIG_RE.fullmatch(signature):
        return False

    # Build the signed message as bytes: timestamp header as received, '.', raw body
    try:
        message = b"".join([timestamp.encode("latin-1"), b".", raw_body])
    except UnicodeEncodeError:
        return False

    expected = "sha256=" + hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
    # Compare bytes, never str. Both are 71 ASCII characters here.
    return hmac.compare_digest(expected.encode("ascii"), signature.encode("ascii"))


def is_timestamp_fresh(
    timestamp: str, tolerance_seconds: Optional[float], now: Optional[float] = None
) -> bool:
    """Optional replay protection. Off unless a positive tolerance is configured,
    because Hookdeck retries and replays resend the original timestamp.
    The timestamp is Unix SECONDS."""
    if not tolerance_seconds or tolerance_seconds <= 0:
        return True
    if not re.fullmatch(r"[0-9]+", timestamp):
        return False
    if now is None:
        now = time.time()
    return abs(now - int(timestamp)) <= tolerance_seconds


def _tolerance() -> Optional[float]:
    try:
        return float(os.environ.get("CHATWOOT_WEBHOOK_TOLERANCE_SECONDS", ""))
    except ValueError:
        return None


@app.post("/webhooks/chatwoot")
async def chatwoot_webhook(request: Request):
    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    signature = request.headers.get("x-chatwoot-signature")
    timestamp = request.headers.get("x-chatwoot-timestamp")
    delivery_id = request.headers.get("x-chatwoot-delivery")

    # Verify the signature before trusting the payload
    if not verify_chatwoot_signature(
        raw_body, signature, timestamp, os.environ.get("CHATWOOT_WEBHOOK_SECRET")
    ):
        return JSONResponse({"error": "Invalid signature"}, status_code=401)

    if not is_timestamp_fresh(timestamp, _tolerance()):
        return JSONResponse({"error": "Timestamp outside tolerance"}, status_code=401)

    # Parse only after verification
    try:
        payload = json.loads(raw_body)
    except ValueError:
        return JSONResponse({"error": "Invalid JSON"}, status_code=400)
    if not isinstance(payload, dict):
        return JSONResponse({"error": "Invalid payload"}, status_code=400)

    event = payload.get("event")
    # X-Chatwoot-Delivery (when present) is a unique delivery ID: use it for deduplication
    print(f"Received {event} (delivery {delivery_id or 'n/a'})")

    # Dispatch on the body's `event` field
    if event == "message_created":
        # Message payload: id, content, message_type (incoming/outgoing/...), private, conversation, sender
        conversation = payload.get("conversation") or {}
        conversation_id = conversation.get("display_id", conversation.get("id"))
        print(f"Message {payload.get('id')} ({payload.get('message_type')}) in conversation {conversation_id}")
    elif event == "conversation_created":
        # Conversation payload: id is the conversation number shown in the dashboard
        print(f"Conversation {payload.get('id')} created in inbox {payload.get('inbox_id')}")
    elif event == "conversation_status_changed":
        # status is open, resolved, pending or snoozed
        print(f"Conversation {payload.get('id')} is now {payload.get('status')}")
    else:
        # conversation_updated, message_updated, contact_created, webwidget_triggered, ...
        print(f"Unhandled event type: {event}")

    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
