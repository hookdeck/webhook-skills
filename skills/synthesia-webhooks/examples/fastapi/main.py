# Generated with: synthesia-webhooks skill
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

# Synthesia-Signature is the 64-character lowercase hex of a 32-byte digest
SIG_RE = re.compile(r"[0-9a-f]{64}")


def verify_synthesia_signature(
    raw_body: bytes,
    signature: Optional[str],
    timestamp: Optional[str],
    secret: Optional[str],
) -> bool:
    """Verify a Synthesia webhook signature.

    hex(HMAC-SHA256(webhook_secret, Synthesia-Timestamp + "." + raw body))
    """
    if not signature or not timestamp or not secret or not SIG_RE.fullmatch(signature):
        return False

    try:
        message = b".".join([timestamp.encode("latin-1"), raw_body])
    except UnicodeEncodeError:
        return False

    expected = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
    # Compare bytes in constant time. Both are 64 ASCII characters here.
    return hmac.compare_digest(expected.encode("ascii"), signature.encode("ascii"))


def is_timestamp_fresh(
    timestamp: str, tolerance_seconds: Optional[float], now: Optional[float] = None
) -> bool:
    """Optional replay protection. Off unless a positive tolerance is configured,
    because Hookdeck retries and replays resend the original timestamp.
    The timestamp is Unix seconds."""
    if not tolerance_seconds or tolerance_seconds <= 0:
        return True
    if not re.fullmatch(r"[0-9]+", timestamp):
        return False
    if now is None:
        now = time.time()
    return abs(now - int(timestamp)) <= tolerance_seconds


def _tolerance() -> Optional[float]:
    try:
        return float(os.environ.get("SYNTHESIA_WEBHOOK_TOLERANCE_SECONDS", ""))
    except ValueError:
        return None


@app.post("/webhooks/synthesia")
async def synthesia_webhook(request: Request):
    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    signature = request.headers.get("synthesia-signature")
    timestamp = request.headers.get("synthesia-timestamp")

    # Verify the signature before trusting the payload
    if not verify_synthesia_signature(
        raw_body, signature, timestamp, os.environ.get("SYNTHESIA_WEBHOOK_SECRET")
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

    event_type = event.get("type")
    data = event.get("data") if isinstance(event.get("data"), dict) else {}
    print(f"Received {event_type} for video {data.get('id')}")

    # Synthesia expects a response within six seconds: queue slow work
    if event_type == "video.completed":
        # data.download, data.captions and data.thumbnail are time-limited URLs.
        # data.callbackId is the metadata you set when creating the video.
        print(
            f"Video {data.get('id')} completed "
            f"(callbackId {data.get('callbackId')}, duration {data.get('duration')})"
        )
    elif event_type == "video.failed":
        print(f"Video {data.get('id')} failed: {data.get('message')}")
    else:
        print(f"Unhandled event type: {event_type}")

    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
