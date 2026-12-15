# Generated with: outline-webhooks skill
# https://github.com/hookdeck/webhook-skills
import hashlib
import hmac
import json
import os
import re
import time
from typing import Optional, Tuple

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

load_dotenv()

app = FastAPI()

# Outline-Signature: t=<unix milliseconds>,s=<64-char hex HMAC-SHA256>
SIGNATURE_RE = re.compile(r"t=([0-9]+),s=([0-9a-fA-F]{64})")


def verify_outline_signature(
    raw_body: bytes,
    header: Optional[str],
    secret: Optional[str],
    tolerance_seconds: float = 0,
    now_ms: Optional[float] = None,
) -> Tuple[bool, Optional[str]]:
    """Verify an Outline webhook signature.

    s = hex(HMAC-SHA256(signing secret, f"{t}." + raw body)).
    The timestamp check is off unless tolerance_seconds > 0, because Hookdeck
    retries and replays resend the original timestamp. t is Unix MILLISECONDS.
    Returns (valid, error).
    """
    if not secret:
        return False, "Webhook secret not configured"
    if not header:
        return False, "Missing Outline-Signature header"

    # Validate the format before touching the signature
    match = SIGNATURE_RE.fullmatch(header)
    if not match:
        return False, "Malformed Outline-Signature header"
    timestamp, signature = match.group(1), match.group(2)

    # Signed message as bytes: the header's t value, a literal ".", then the raw body
    message = timestamp.encode("ascii") + b"." + raw_body
    expected = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()

    # Constant-time comparison on bytes
    if not hmac.compare_digest(signature.lower().encode("ascii"), expected.encode("ascii")):
        return False, "Invalid signature"

    # Optional replay protection
    if tolerance_seconds and tolerance_seconds > 0:
        if now_ms is None:
            now_ms = time.time() * 1000
        if abs(now_ms - int(timestamp)) > tolerance_seconds * 1000:
            return False, "Timestamp outside tolerance"

    return True, None


def _tolerance() -> float:
    try:
        value = float(os.environ.get("OUTLINE_WEBHOOK_TOLERANCE_SECONDS", "0") or 0)
    except ValueError:
        return 0
    return value if value > 0 else 0


@app.post("/webhooks/outline")
async def outline_webhook(request: Request):
    secret = os.environ.get("OUTLINE_WEBHOOK_SECRET")
    if not secret:
        print("OUTLINE_WEBHOOK_SECRET is not set")
        return JSONResponse({"error": "Webhook secret not configured"}, status_code=500)

    # Exact bytes: the signature covers the raw body
    raw_body = await request.body()
    valid, error = verify_outline_signature(
        raw_body, request.headers.get("outline-signature"), secret, _tolerance()
    )
    if not valid:
        print(f"Webhook verification failed: {error}")
        return JSONResponse({"error": error}, status_code=401)

    # Parse only after verification
    try:
        delivery = json.loads(raw_body)
    except ValueError:
        return JSONResponse({"error": "Invalid JSON"}, status_code=400)
    if not isinstance(delivery, dict):
        return JSONResponse({"error": "Invalid payload"}, status_code=400)

    # `id` is the delivery id: use it to deduplicate
    event = delivery.get("event")
    payload = delivery.get("payload") if isinstance(delivery.get("payload"), dict) else {}
    object_id = payload.get("id")
    model = payload.get("model") if isinstance(payload.get("model"), dict) else None  # None if the object is gone
    print(f"Received {event} (delivery {delivery.get('id')}, actor {delivery.get('actorId')}, object {object_id})")

    title = (model or {}).get("title") or object_id
    if event == "documents.create":
        print(f"Document created: {title}")
    elif event == "documents.publish":
        # e.g. announce the document or add it to a search index
        print(f"Document published: {title}")
    elif event == "documents.update":
        # e.g. re-index model["text"]
        print(f"Document updated: {title}")
    elif event == "documents.delete":
        print(f"Document moved to trash: {object_id}")
    elif event == "collections.create":
        print(f"Collection created: {(model or {}).get('name') or object_id}")
    elif event == "comments.create":
        print(f"Comment {object_id} added to document {(model or {}).get('documentId')}")
    else:
        print(f"Unhandled event type: {event}")

    # Respond within Outline's 5-second timeout; do heavy work asynchronously
    return JSONResponse({"received": True})


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
