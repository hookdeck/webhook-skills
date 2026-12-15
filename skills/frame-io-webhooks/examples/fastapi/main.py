# Generated with: frame-io-webhooks skill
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

# X-Frameio-Signature is "v0=" followed by a 64-character hex HMAC-SHA256 digest
SIG_RE = re.compile(r"v0=[0-9a-fA-F]{64}")


def verify_frameio_signature(
    raw_body: bytes,
    signature: Optional[str],
    timestamp: Optional[str],
    secret: Optional[str],
) -> bool:
    """Verify a Frame.io webhook signature.

    X-Frameio-Signature = "v0=" + hex(HMAC-SHA256(secret, "v0:" + timestamp + ":" + raw body))
    """
    # Validate the format before decoding anything
    if not signature or not timestamp or not secret or not SIG_RE.fullmatch(signature):
        return False

    try:
        # Header value exactly as received (Starlette decodes headers as latin-1)
        message = b"".join([b"v0:", timestamp.encode("latin-1"), b":", raw_body])
    except UnicodeEncodeError:
        return False

    expected = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).digest()
    received = bytes.fromhex(signature[3:])
    # Compare bytes in constant time
    return hmac.compare_digest(received, expected)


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
        return float(os.environ.get("FRAME_IO_WEBHOOK_TOLERANCE_SECONDS", ""))
    except ValueError:
        return None


@app.post("/webhooks/frame-io")
async def frame_io_webhook(request: Request):
    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    signature = request.headers.get("x-frameio-signature")
    timestamp = request.headers.get("x-frameio-request-timestamp")

    # Verify the signature before trusting the payload
    if not verify_frameio_signature(
        raw_body, signature, timestamp, os.environ.get("FRAME_IO_WEBHOOK_SECRET")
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
    resource = event.get("resource") or {}
    resource_id = resource.get("id") if isinstance(resource, dict) else None
    print(
        f"Received {event_type} for resource {resource_id} "
        f"(workspace {(event.get('workspace') or {}).get('id')}, "
        f"project {(event.get('project') or {}).get('id')})"
    )

    # Payloads carry only IDs: fetch details from the Frame.io V4 API if you need them
    if event_type == "file.created":
        # Fires before the upload finishes; wait for file.upload.completed or file.ready
        print(f"File {resource_id} created")
    elif event_type == "file.upload.completed":
        print(f"File {resource_id} finished uploading")
    elif event_type == "file.ready":
        # All transcodes are done: safe to fetch media links
        print(f"File {resource_id} is ready")
    elif event_type == "comment.created":
        print(f"Comment {resource_id} created")
    else:
        # file.updated, folder.*, project.*, share.*, metadata.value.updated and anything new
        print(f"Unhandled event type: {event_type}")

    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
