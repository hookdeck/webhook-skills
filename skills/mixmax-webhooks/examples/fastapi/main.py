# Generated with: mixmax-webhooks skill
# https://github.com/hookdeck/webhook-skills
import base64
import binascii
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

# X-Mixmax-Signature is "v1," followed by the 44-character padded base64 of a 32-byte digest
SIG_RE = re.compile(r"v1,[A-Za-z0-9+/]{43}=")


def signing_key(secret: Optional[str]) -> Optional[bytes]:
    """The HMAC key: the secret with "whsec_" removed, base64-decoded.
    Returns None for a missing or malformed secret, so verification fails closed."""
    if not secret:
        return None
    encoded = secret.strip()
    if encoded.startswith("whsec_"):
        encoded = encoded[len("whsec_"):]
    try:
        key = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        return None
    return key or None


def verify_mixmax_signature(
    raw_body: bytes,
    webhook_id: Optional[str],
    timestamp: Optional[str],
    signature: Optional[str],
    secret: Optional[str],
) -> bool:
    """Verify a Mixmax webhook signature.

    X-Mixmax-Signature = "v1," + base64(HMAC-SHA256(key, "<webhook-id>.<timestamp>.<raw body>"))
    where key = base64-decode(secret without "whsec_").
    """
    if not webhook_id or not timestamp or not signature or not SIG_RE.fullmatch(signature):
        return False
    key = signing_key(secret)
    if key is None:
        return False

    # Header values exactly as received (not trimmed or parsed), then the raw body bytes
    try:
        message = b"".join([webhook_id.encode("latin-1"), b".", timestamp.encode("latin-1"), b".", raw_body])
    except UnicodeEncodeError:
        return False

    expected = base64.b64encode(hmac.new(key, message, hashlib.sha256).digest())
    # Compare bytes, never str. Both are 44 ASCII characters here.
    return hmac.compare_digest(expected, signature[3:].encode("ascii"))


def is_timestamp_fresh(
    timestamp: str, tolerance_seconds: Optional[float], now: Optional[float] = None
) -> bool:
    """Optional replay protection. Off unless a positive tolerance is configured,
    because Hookdeck retries and replays resend the original timestamp.
    X-Mixmax-Timestamp is Unix SECONDS."""
    if not tolerance_seconds or tolerance_seconds <= 0:
        return True
    if not re.fullmatch(r"[0-9]+", timestamp):
        return False
    if now is None:
        now = time.time()
    return abs(now - int(timestamp)) <= tolerance_seconds


def _tolerance() -> Optional[float]:
    try:
        return float(os.environ.get("MIXMAX_WEBHOOK_TOLERANCE_SECONDS", ""))
    except ValueError:
        return None


@app.post("/webhooks/mixmax")
async def mixmax_webhook(request: Request):
    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    webhook_id = request.headers.get("x-mixmax-webhook-id")
    timestamp = request.headers.get("x-mixmax-timestamp")
    signature = request.headers.get("x-mixmax-signature")

    # Verify the signature before trusting the payload
    if not verify_mixmax_signature(
        raw_body, webhook_id, timestamp, signature, os.environ.get("MIXMAX_WEBHOOK_SECRET")
    ):
        return JSONResponse({"error": "Invalid signature"}, status_code=401)

    if not is_timestamp_fresh(timestamp, _tolerance()):
        return JSONResponse({"error": "Timestamp outside tolerance"}, status_code=401)

    # Parse only after verification
    try:
        event = json.loads(raw_body)
    except ValueError:
        return JSONResponse({"error": "Invalid JSON"}, status_code=400)
    if not isinstance(event, dict):
        return JSONResponse({"error": "Invalid payload"}, status_code=400)

    # "Send test event" deliveries carry "test": true and placeholder ids
    if event.get("test") is True:
        print(f"Test event received: {event.get('eventName')}")
        return JSONResponse({"received": True})

    event_name = event.get("eventName")

    # Delivery is at least once and in no particular order: make handlers idempotent.
    # call:recording-available carries eventId; call:started/completed dedupe on callId + eventName.
    if event_name == "call:recording-available":
        # Download the audio from recordingUrl with an API token (X-API-Token)
        print(f"Recording ready for call {event.get('callId')} (event {event.get('eventId')}): {event.get('recordingUrl')}")
    elif event_name == "call:started":
        print(f"Call {event.get('callId')} started by user {event.get('userId')} to {event.get('phoneNumber')}")
    elif event_name == "call:completed":
        print(f"Call {event.get('callId')} completed at {event.get('completedAt')}")
    elif event_name == "message:received":
        print(f"Email received: {event.get('subject')} (thread {event.get('threadId')})")
    elif event_name == "opened":
        print(f"Message {event.get('messageId')} opened by {event.get('recipientEmail')}")
    elif event_name is None:
        # Actions with transforms or a custom payload send their own body without eventName
        print("Received a custom webhook payload")
    else:
        print(f"Unhandled event: {event_name}")

    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
